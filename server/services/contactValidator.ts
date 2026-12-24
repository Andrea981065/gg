import dns from 'node:dns/promises';
import * as cheerio from 'cheerio';
import { analyzeWebsiteUrl, type WebsiteAuditResult } from './websiteAnalyzer.ts';
import { sanitizeText, validatePublicHttpUrl } from './security.ts';
import { recordQuotaUsage } from './zeroCostGuard.ts';

export interface EmailValidationResult {
  valid: boolean;
  normalized: string;
  reason?: string;
  mxHost?: string;
  transientDnsError?: boolean;
}

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string;
  reason?: string;
}

export interface BusinessContactCheckResult {
  email: string;
  phone: string;
  emailValid: boolean;
  phoneValid: boolean;
  hasAnyValidContact: boolean;
  clearedEmail: boolean;
  clearedPhone: boolean;
  recoveredFromSite: boolean;
  transientDnsHold: boolean;
  reasons: string[];
  siteAudit?: WebsiteAuditResult;
}

const EMAIL_SYNTAX_RE = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const FAKE_OR_DISPOSABLE_DOMAINS = new Set([
  'domain.com',
  'domain.tld',
  'dominio.it',
  'tuodominio.it',
  'miosito.it',
  'yourdomain.com',
  'company.com',
  'website.com',
  'mysite.com',
  'example.com',
  'example.org',
  'example.net',
  'example.it',
  'test.com',
  'test.it',
  'email.com',
  'azienda.it',
  'placeholder.com',
  'sample.com',
  'localhost',
  'localhost.localdomain',
  'invalid',
  'mailinator.com',
  'yopmail.com',
  'yopmail.fr',
  'tempmail.com',
  'temp-mail.org',
  '10minutemail.com',
  'guerrillamail.com',
  'sharklasers.com',
  'trashmail.com',
  'getnada.com',
  'dispostable.com',
  'fakeinbox.com',
  'throwawaymail.com',
  'sentry.io',
  'wixpress.com',
  'wix.com',
  'squarespace.com',
  'googleusercontent.com',
  'schema.org',
  'w3.org',
  'gravatar.com',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'twitter.com',
]);

const FAKE_LOCAL_PARTS = new Set([
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'mailer-daemon',
  'postmaster',
  'bounce',
  'example',
  'test',
  'placeholder',
  'nom',
  'name',
  'nome',
  'yourname',
  'your.name',
  'mario.rossi',
  'john.doe',
  'jane.doe',
]);

const ASSET_EXTENSION_RE = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff|woff2|ttf|pdf|mp4|zip)$/i;

interface MxCacheEntry {
  valid: boolean;
  mxHost: string;
  reason?: string;
  transient?: boolean;
  checkedAt: number;
}

const MX_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const mxCache = new Map<string, MxCacheEntry>();

function pruneMxCacheIfNeeded(): void {
  if (mxCache.size <= 25000) return;
  const now = Date.now();
  for (const [k, v] of mxCache.entries()) {
    if (now - v.checkedAt > MX_CACHE_TTL_MS) {
      mxCache.delete(k);
    }
    if (mxCache.size <= 18000) break;
  }
}

async function resolveMxWithTimeout(domain: string, timeoutMs = 3500): Promise<MxCacheEntry> {
  const cached = mxCache.get(domain);
  if (cached && Date.now() - cached.checkedAt < MX_CACHE_TTL_MS) {
    return cached;
  }

  recordQuotaUsage('dns_mx_validator');

  const timerPromise = new Promise<never>((_, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('DNS_TIMEOUT'), { code: 'ETIMEOUT' })), timeoutMs);
    t.unref?.();
  });

  try {
    const records = await Promise.race([dns.resolveMx(domain), timerPromise]);
    const validRecords = (records || [])
      .filter((r) => r && typeof r.exchange === 'string' && r.exchange.trim() !== '' && r.exchange.trim() !== '.')
      .filter((r) => !/^(localhost|0\.0\.0\.0|127\.0\.0\.1)$/i.test(r.exchange.trim()))
      .sort((a, b) => (a.priority ?? 10) - (b.priority ?? 10));

    const entry: MxCacheEntry =
      validRecords.length > 0
        ? { valid: true, mxHost: validRecords[0].exchange.trim().toLowerCase(), checkedAt: Date.now() }
        : { valid: false, mxHost: '', reason: 'Nessun server di posta DNS MX attivo', checkedAt: Date.now() };

    pruneMxCacheIfNeeded();
    mxCache.set(domain, entry);
    return entry;
  } catch (err) {
    const code = String((err as NodeJS.ErrnoException)?.code || '');
    const transient = ['ETIMEOUT', 'EAI_AGAIN', 'EREFUSED', 'ESERVFAIL', 'ECONNREFUSED'].includes(code);
    const entry: MxCacheEntry = {
      valid: false,
      mxHost: '',
      reason: transient ? `Timeout DNS temporaneo (${code})` : `Dominio email inesistente o privo di MX (${code || 'NO_MX'})`,
      transient,
      checkedAt: Date.now() - (transient ? MX_CACHE_TTL_MS - 120_000 : 0),
    };
    pruneMxCacheIfNeeded();
    mxCache.set(domain, entry);
    return entry;
  }
}

export function cleanRawEmailCandidate(raw: string): string[] {
  const text = String(raw || '').trim();
  if (!text) return [];
  const parts = text
    .split(/[,;\n\r|]+/)
    .map((part) =>
      part
        .replace(/^mailto:/i, '')
        .replace(/^["'<(\s]+|["'>)\s.;:]+$/g, '')
        .split('?')[0]
        .trim()
        .toLowerCase()
    )
    .filter(Boolean);
  return Array.from(new Set(parts));
}

export async function validateEmailWithDnsMx(rawEmail: string): Promise<EmailValidationResult> {
  const candidates = cleanRawEmailCandidate(rawEmail);
  if (candidates.length === 0) {
    return { valid: false, normalized: '', reason: 'Email assente' };
  }

  let lastResult: EmailValidationResult = { valid: false, normalized: '', reason: 'Formato email non valido' };

  for (const email of candidates) {
    if (email.length > 160 || email.includes('..') || ASSET_EXTENSION_RE.test(email)) {
      lastResult = { valid: false, normalized: '', reason: 'Sintassi email o estensione non valida' };
      continue;
    }

    if (!EMAIL_SYNTAX_RE.test(email)) {
      lastResult = { valid: false, normalized: '', reason: 'Formato email non conforme RFC' };
      continue;
    }

    const atIdx = email.lastIndexOf('@');
    const localPart = email.slice(0, atIdx);
    const domain = email.slice(atIdx + 1);
    const tld = domain.split('.').pop() || '';

    if (tld.length < 2 || tld.length > 14 || /^\d+$/.test(tld)) {
      lastResult = { valid: false, normalized: '', reason: 'Estensione dominio email non valida' };
      continue;
    }

    if (FAKE_OR_DISPOSABLE_DOMAINS.has(domain) || domain.endsWith('.example') || domain.endsWith('.test') || domain.endsWith('.invalid')) {
      lastResult = { valid: false, normalized: '', reason: `Dominio segnaposto o temporaneo (${domain})` };
      continue;
    }

    if (FAKE_LOCAL_PARTS.has(localPart) || /^(your|esempio|sample|fake)[._-]/i.test(localPart)) {
      lastResult = { valid: false, normalized: '', reason: `Indirizzo automatico o segnaposto (${localPart}@)` };
      continue;
    }

    const mx = await resolveMxWithTimeout(domain);
    if (mx.valid) {
      return {
        valid: true,
        normalized: email,
        mxHost: mx.mxHost,
      };
    }

    if (mx.transient) {
      return {
        valid: true,
        normalized: email,
        transientDnsError: true,
        reason: mx.reason,
      };
    }

    lastResult = {
      valid: false,
      normalized: '',
      reason: mx.reason || 'Record DNS MX mancante',
    };
  }

  return lastResult;
}

const FAKE_PHONE_PATTERNS = [
  /^(\d)\1{6,}$/, // 0000000, 1111111, 9999999
  /(\d)\1{6,}/, // 7+ consecutive identical digits inside number
  /^(?:0123456|1234567|2345678|3456789|9876543|8765432)/,
  /^(?:39)?0{5,}/,
  /^1?55501\d{2}$/, // US fictional 555-01xx
];

function extractSinglePhoneTokens(rawPhone: string): string[] {
  const cleaned = String(rawPhone || '')
    .replace(/^tel:/i, '')
    .replace(/^fax:/i, '')
    .replace(/\b(?:ext|int|interno)\.?\s*\d{1,5}$/i, '')
    .trim();
  if (!cleaned) return [];

  // Split only on explicit separators when multiple phone numbers appear (e.g. ";" or "|" or " / " between two full numbers)
  const splitCandidates = cleaned.split(/[;|]+|\s{2,}|\s+\/\s+/).map((p) => p.trim()).filter(Boolean);
  if (splitCandidates.length > 1 && splitCandidates.every((p) => p.replace(/\D/g, '').length >= 7)) {
    return splitCandidates;
  }
  return [cleaned];
}

export function validateAndNormalizePhone(rawPhone: string, country = ''): PhoneValidationResult {
  const tokens = extractSinglePhoneTokens(rawPhone);
  if (tokens.length === 0) {
    return { valid: false, normalized: '', reason: 'Telefono assente' };
  }

  const normCountry = String(country || '').trim().toLowerCase();
  let lastReason = 'Formato numero non valido';

  for (const token of tokens) {
    // Reject dates or coordinates accidentally saved as phones (e.g. 2024-05-12 or 45.4642)
    if (/^\d{4}-\d{2}-\d{2}$/.test(token) || /^\d{1,3}\.\d{4,}$/.test(token)) {
      lastReason = 'Valore non telefonico (data o coordinata)';
      continue;
    }

    let compact = token.replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
    if (compact.startsWith('00') && compact.length > 9) {
      compact = `+${compact.slice(2)}`;
    } else if (compact.includes('+') && !compact.startsWith('+')) {
      compact = compact.replace(/\+/g, '');
    }

    const hasPlus = compact.startsWith('+');
    const digits = compact.replace(/\D/g, '');

    if (digits.length < 7 || digits.length > 15) {
      lastReason = `Lunghezza cifre non valida (${digits.length})`;
      continue;
    }
    if (hasPlus && digits.length < 8) {
      lastReason = 'Prefisso internazionale troppo corto';
      continue;
    }
    if (hasPlus && digits.startsWith('0')) {
      lastReason = 'Prefisso internazionale inizia con zero';
      continue;
    }

    if (FAKE_PHONE_PATTERNS.some((re) => re.test(digits))) {
      lastReason = 'Sequenza numerica fittizia';
      continue;
    }

    // Country-specific sanity verification (never rejecting valid international numbers from neighboring countries)
    if (!hasPlus) {
      if (normCountry === 'italia' || normCountry === 'italy') {
        const looksItalian =
          digits.startsWith('0') || // landline 02..., 06...
          (digits.startsWith('3') && (digits.length === 9 || digits.length === 10)) || // mobile 3xx
          digits.startsWith('800') ||
          digits.startsWith('848') ||
          (digits.startsWith('39') && digits.length >= 10 && digits.length <= 13);
        if (!looksItalian) {
          lastReason = 'Numero locale non conforme ai prefissi italiani';
          continue;
        }
        if (digits.startsWith('0') && (digits.length < 6 || digits.length > 11)) {
          lastReason = 'Lunghezza fisso italiano non valida';
          continue;
        }
      } else if (normCountry === 'francia' || normCountry === 'france') {
        const okFr = (digits.startsWith('0') && digits.length === 10) || (digits.startsWith('33') && digits.length === 11);
        if (!okFr) {
          lastReason = 'Numero francese non valido (attese 10 cifre)';
          continue;
        }
      } else if (normCountry === 'svizzera' || normCountry === 'switzerland') {
        const okCh = (digits.startsWith('0') && digits.length === 10) || (digits.startsWith('41') && digits.length === 11);
        if (!okCh) {
          lastReason = 'Numero svizzero non valido (attese 10 cifre)';
          continue;
        }
      } else if (normCountry === 'spagna' || normCountry === 'spain') {
        const okEs = (/^[6789]/.test(digits) && digits.length === 9) || (digits.startsWith('34') && digits.length === 11);
        if (!okEs) {
          lastReason = 'Numero spagnolo non valido';
          continue;
        }
      } else if (normCountry === 'usa' || normCountry === 'stati uniti' || normCountry === 'united states' || normCountry === 'canada') {
        const d10 = digits.startsWith('1') && digits.length === 11 ? digits.slice(1) : digits;
        const okUs = d10.length === 10 && /^[2-9]\d{2}[2-9]\d{6}$/.test(d10) && !/^\d{3}55501\d{2}$/.test(d10);
        if (!okUs) {
          lastReason = 'Numero nordamericano non valido';
          continue;
        }
      }
    } else {
      // International format checks for major prefixes
      if (digits.startsWith('39') && (digits.length < 9 || digits.length > 13)) {
        lastReason = 'Numero +39 con lunghezza errata';
        continue;
      }
      if (digits.startsWith('33') && digits.length !== 11) {
        lastReason = 'Numero +33 francese con lunghezza errata';
        continue;
      }
      if (digits.startsWith('41') && digits.length !== 11) {
        lastReason = 'Numero +41 svizzero con lunghezza errata';
        continue;
      }
      if (digits.startsWith('34') && digits.length !== 11) {
        lastReason = 'Numero +34 spagnolo con lunghezza errata';
        continue;
      }
      if (digits.startsWith('1') && (digits.length !== 11 || !/^1[2-9]\d{2}[2-9]\d{6}$/.test(digits))) {
        lastReason = 'Numero +1 non valido';
        continue;
      }
    }

    const formatted = sanitizeText(token.replace(/^tel:/i, '').replace(/^fax:/i, '').trim(), 60);
    return { valid: true, normalized: formatted || compact };
  }

  return { valid: false, normalized: '', reason: lastReason };
}

async function fetchContactSubpageExtras(baseWebsiteUrl: string): Promise<{ emails: string[]; phones: string[] }> {
  const urlCheck = await validatePublicHttpUrl(baseWebsiteUrl);
  if (!urlCheck.ok || !urlCheck.url) return { emails: [], phones: [] };

  const origin = urlCheck.url.origin;
  const subPaths = ['/contatti', '/contact', '/contacts', '/chi-siamo'];
  const emails: string[] = [];
  const phones: string[] = [];

  for (const subPath of subPaths) {
    const candidate = `${origin}${subPath}`;
    const check = await validatePublicHttpUrl(candidate);
    if (!check.ok || !check.url) continue;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(check.url.toString(), {
        signal: controller.signal,
        headers: {
          'User-Agent': 'LeadAtlasZero-ContactVerify/1.0',
          Accept: 'text/html,application/xhtml+xml;q=0.9',
        },
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('application/xhtml')) continue;

      const html = (await res.text()).slice(0, 120_000);
      const $ = cheerio.load(html);

      $('a[href^="mailto:"]').each((_, el) => {
        const raw = ($(el).attr('href') || '').replace(/^mailto:/i, '').split('?')[0].trim();
        if (raw) emails.push(raw);
      });
      $('a[href^="tel:"]').each((_, el) => {
        const raw = ($(el).attr('href') || '').replace(/^tel:/i, '').trim();
        if (raw) phones.push(raw);
      });

      const plainText = $.text();
      const textEmails = plainText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/g) || [];
      for (const em of textEmails) emails.push(em);

      if (emails.length > 0 || phones.length > 0) {
        break;
      }
    } catch {
      clearTimeout(timer);
    }
  }

  return {
    emails: Array.from(new Set(emails)),
    phones: Array.from(new Set(phones)),
  };
}

export async function validateAndRecoverBusinessContacts(params: {
  email: string;
  phone: string;
  country?: string;
  websiteUrl?: string;
  tryWebsiteRecovery?: boolean;
}): Promise<BusinessContactCheckResult> {
  const reasons: string[] = [];
  const country = params.country || '';

  const initialEmailCheck = await validateEmailWithDnsMx(params.email);
  const initialPhoneCheck = validateAndNormalizePhone(params.phone, country);

  let finalEmail = initialEmailCheck.valid ? initialEmailCheck.normalized : '';
  let finalPhone = initialPhoneCheck.valid ? initialPhoneCheck.normalized : '';
  let emailValid = initialEmailCheck.valid;
  let phoneValid = initialPhoneCheck.valid;
  let transientDnsHold = Boolean(initialEmailCheck.transientDnsError);

  const clearedEmail = Boolean(params.email.trim()) && !emailValid;
  const clearedPhone = Boolean(params.phone.trim()) && !phoneValid;

  if (clearedEmail && initialEmailCheck.reason) reasons.push(`Email scartata: ${initialEmailCheck.reason}`);
  if (clearedPhone && initialPhoneCheck.reason) reasons.push(`Telefono scartato: ${initialPhoneCheck.reason}`);

  let recoveredFromSite = false;
  let siteAudit: WebsiteAuditResult | undefined;

  // Attempt website recovery ONLY when neither email nor phone is valid and a website URL exists
  if (!emailValid && !phoneValid && params.tryWebsiteRecovery !== false && params.websiteUrl && params.websiteUrl.trim()) {
    const audit = await analyzeWebsiteUrl(params.websiteUrl);
    siteAudit = audit;

    const emailCandidates: string[] = [];
    const phoneCandidates: string[] = [];
    if (audit.extractedContacts.email) emailCandidates.push(audit.extractedContacts.email);
    if (audit.extractedContacts.phone) phoneCandidates.push(audit.extractedContacts.phone);

    if (emailCandidates.length === 0 && phoneCandidates.length === 0) {
      const subExtras = await fetchContactSubpageExtras(audit.finalUrl || params.websiteUrl);
      emailCandidates.push(...subExtras.emails);
      phoneCandidates.push(...subExtras.phones);
    }

    for (const candidateEmail of emailCandidates) {
      const check = await validateEmailWithDnsMx(candidateEmail);
      if (check.valid) {
        finalEmail = check.normalized;
        emailValid = true;
        if (check.transientDnsError) transientDnsHold = true;
        recoveredFromSite = true;
        break;
      }
    }

    for (const candidatePhone of phoneCandidates) {
      const check = validateAndNormalizePhone(candidatePhone, country);
      if (check.valid) {
        finalPhone = check.normalized;
        phoneValid = true;
        recoveredFromSite = true;
        break;
      }
    }
  }

  return {
    email: finalEmail,
    phone: finalPhone,
    emailValid,
    phoneValid,
    hasAnyValidContact: emailValid || phoneValid,
    clearedEmail,
    clearedPhone,
    recoveredFromSite,
    transientDnsHold,
    reasons,
    siteAudit,
  };
}
