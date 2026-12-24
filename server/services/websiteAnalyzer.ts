import * as cheerio from 'cheerio';
import { validatePublicHttpUrl, normalizeDomain } from './security.ts';
import { assertQuotaAvailable, recordQuotaUsage } from './zeroCostGuard.ts';
import { extractOwnerFromHtml } from './ownerExtractor.ts';
import type { PresenceCategory, SiteGdprStatus, WebsiteGdprCompliance, WebsiteScoreBreakdown } from '../../src/types.ts';

export interface WebsiteAuditResult {
  presenceCategory: PresenceCategory;
  websiteScore: number | null;
  breakdown: WebsiteScoreBreakdown | null;
  issues: string[];
  extractedContacts: {
    email: string;
    phone: string;
    contactFormUrl: string;
    facebookUrl: string;
    instagramUrl: string;
    linkedinUrl: string;
    source: string;
    ownerName?: string;
  };
  gdprCompliance?: WebsiteGdprCompliance;
  finalUrl: string;
}

const CMP_VENDORS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Iubenda', pattern: /iubenda\.com|_iub\.csConfiguration|iubenda-cs/i },
  { label: 'Cookiebot', pattern: /cookiebot\.com|consent\.cookiebot|cbid=/i },
  { label: 'Complianz', pattern: /complianz|cmplz-/i },
  { label: 'CookieYes', pattern: /cookieyes|cky-consent/i },
  { label: 'OneTrust', pattern: /onetrust|optanon/i },
  { label: 'Usercentrics', pattern: /usercentrics/i },
  { label: 'Didomi', pattern: /didomi/i },
  { label: 'Termly', pattern: /termly\.io/i },
  { label: 'Quantcast', pattern: /quantcast.*choice|__tcfapi/i },
  { label: 'Borlabs Cookie', pattern: /borlabs-cookie/i },
  { label: 'Cookie Notice / Law Info', pattern: /cookie-law-info|cookie-notice|cn-notice|wt-cli-cookie|cc-window|cookiebanner|cookie-banner|cookie_consent|cookie-consent/i },
];

export function evaluateItalianSiteGdprCompliance(
  $: cheerio.CheerioAPI,
  html: string,
  htmlLower: string,
  finalUrl: string,
  isHttps: boolean
): WebsiteGdprCompliance {
  const checkedAt = new Date().toISOString();
  const missingItems: string[] = [];

  // 1. Privacy Policy link or notice
  let hasPrivacyPolicy = false;
  let privacyPolicyUrl = '';
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    const text = $(el).text().trim();
    const combined = `${href} ${text}`.toLowerCase();
    if (
      /privacy|informativa[\s_-]*privacy|informativa[\s_-]*gdpr|trattamento[\s_-]*dati|iubenda\.com\/privacy-policy/i.test(
        combined
      )
    ) {
      hasPrivacyPolicy = true;
      if (!privacyPolicyUrl && href && !href.startsWith('#') && !/^javascript:/i.test(href)) {
        try {
          privacyPolicyUrl = new URL(href, finalUrl).toString();
        } catch {
          privacyPolicyUrl = href;
        }
      }
    }
  });
  const bodyTextLower = $('body').text().toLowerCase();
  if (
    !hasPrivacyPolicy &&
    /regolamento\s*(\(ue\)|ue)?\s*2016\/679|art\.\s*13\s*(del\s*)?(gdpr|regolamento)|informativa\s+sul\s+trattamento\s+dei\s+dati|privacy\s+policy/i.test(
      bodyTextLower
    )
  ) {
    hasPrivacyPolicy = true;
  }

  // 2. Cookie Banner / CMP & Cookie Policy
  let cmpVendor = '';
  for (const vendor of CMP_VENDORS) {
    if (vendor.pattern.test(html)) {
      cmpVendor = vendor.label;
      break;
    }
  }
  const hasCookieBanner = Boolean(cmpVendor);

  let hasCookiePolicy = hasCookieBanner;
  if (!hasCookiePolicy) {
    $('a[href]').each((_, el) => {
      const combined = `${$(el).attr('href') || ''} ${$(el).text()}`.toLowerCase();
      if (/cookie[\s_-]*policy|informativa[\s_-]*cookie|gestione[\s_-]*cookie|preferenze[\s_-]*cookie|rivedi\s*consenso/i.test(combined)) {
        hasCookiePolicy = true;
      }
    });
  }
  if (!hasCookiePolicy && /cookie\s*policy|informativa\s*(estesa\s*)?(sui\s*)?cookie/i.test(bodyTextLower)) {
    hasCookiePolicy = true;
  }

  // 3. Italian VAT / Titolare del trattamento notice
  const hasVatOrLegalNotice =
    /(p\.?\s*iva|partita\s*iva|c\.?\s*f\.?\s*e\s*p\.?\s*iva|codice\s*fiscale)\s*[:.]?\s*(it)?\s*[0-9]{8,16}/i.test(
      bodyTextLower
    ) ||
    /titolare\s+del\s+trattamento|rea\s+[a-z]{2}[-\s]*\d{4,}|pec\s*:\s*[^\s]+@/i.test(bodyTextLower);

  // 4. Interactive Forms GDPR Consent Check
  const interactiveForms = $('form').filter((_, formEl) => {
    const $f = $(formEl);
    const role = ($f.attr('role') || '').toLowerCase();
    if (role === 'search') return false;
    const inputs = $f.find('input, textarea, select');
    if (inputs.length === 0) return false;
    const hasSearchOnly =
      inputs.length === 1 &&
      /^(s|q|search|cerca)$/i.test(inputs.first().attr('name') || '');
    return !hasSearchOnly;
  });

  let hasFormPrivacyConsent: boolean | null = null;
  if (interactiveForms.length > 0) {
    let anyCompliantForm = false;
    interactiveForms.each((_, formEl) => {
      const $f = $(formEl);
      const formHtmlAndText = `${$f.text()} ${$f.html() || ''}`.toLowerCase();
      const hasCheckbox = $f.find('input[type="checkbox"]').length > 0;
      const hasConsentWords = /privacy|gdpr|consenso|acconsento|trattamento\s+dei\s+dati|informativa/i.test(
        formHtmlAndText
      );
      if ((hasCheckbox && hasConsentWords) || /accetto.*privacy|privacy.*consenso|art\.\s*13/i.test(formHtmlAndText)) {
        anyCompliantForm = true;
      }
    });
    hasFormPrivacyConsent = anyCompliantForm;
  }

  // 5. Third-party trackers without consent banner
  const hasTrackers =
    /googletagmanager\.com|gtag\(|google-analytics\.com|connect\.facebook\.net|fbq\(|static\.hotjar\.com|clarity\.ms/i.test(
      htmlLower
    );
  const hasUnconsentedTrackers = hasTrackers && !hasCookieBanner;

  // Score calculation (0 - 100)
  let score = 0;
  if (isHttps) {
    score += 20;
  } else {
    missingItems.push('Connessione HTTPS mancante (Art. 32 GDPR)');
  }

  if (hasPrivacyPolicy) {
    score += 30;
  } else {
    missingItems.push('Informativa Privacy Policy (Art. 13 GDPR) assente');
  }

  if (hasCookieBanner) {
    score += 25;
  } else if (hasCookiePolicy) {
    score += 12;
    missingItems.push('Banner consenso Cookie (CMP) non rilevato');
  } else {
    missingItems.push('Cookie Policy e banner consenso assenti');
  }

  if (hasVatOrLegalNotice) {
    score += 15;
  } else {
    missingItems.push('Partita IVA / dati Titolare non rilevati nel sito');
  }

  if (hasFormPrivacyConsent === null) {
    score += 10;
  } else if (hasFormPrivacyConsent) {
    score += 10;
  } else {
    missingItems.push('Modulo contatti privo di checkbox/consenso GDPR');
  }

  if (hasUnconsentedTrackers) {
    score = Math.max(0, score - 15);
    missingItems.push('Script tracciamento (Analytics/Pixel) senza banner cookie preventivo');
  }

  score = Math.min(100, Math.max(0, score));

  let status: SiteGdprStatus = 'partial';
  if (!hasPrivacyPolicy || score < 50 || (hasUnconsentedTrackers && !hasPrivacyPolicy)) {
    status = 'non_compliant';
  } else if (score >= 85 && hasPrivacyPolicy && (hasCookieBanner || hasCookiePolicy)) {
    status = 'compliant';
  }

  return {
    status,
    score,
    isHttps,
    hasPrivacyPolicy,
    privacyPolicyUrl: privacyPolicyUrl || undefined,
    hasCookiePolicy,
    hasCookieBanner,
    cmpVendor: cmpVendor || undefined,
    hasVatOrLegalNotice,
    hasFormPrivacyConsent,
    hasUnconsentedTrackers,
    missingItems,
    checkedAt,
  };
}

const SOCIAL_DOMAINS = [
  'facebook.com',
  'fb.com',
  'instagram.com',
  'linkedin.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'linktr.ee',
  'youtube.com',
];

function classifyScore(total: number): string {
  if (total <= 30) return 'Gravemente carente';
  if (total <= 50) return 'Molto datato';
  if (total <= 65) return 'Migliorabile';
  if (total <= 80) return 'Discreto';
  if (total <= 90) return 'Buono';
  return 'Eccellente';
}

function isSocialOnlyUrl(domain: string): boolean {
  return SOCIAL_DOMAINS.some((sd) => domain === sd || domain.endsWith(`.${sd}`));
}

const FAKE_EXTRACTED_EMAIL_RE =
  /(@(example|domain|yourdomain|company|website|mysite|tuodominio|miosito|azienda|placeholder|test|mailinator|yopmail|tempmail|10minutemail|guerrillamail|sentry|wixpress|wix|squarespace|googleusercontent|schema|w3|gravatar)\.|^(noreply|no-reply|donotreply|nom|name|nome|yourname|your\.name|user|utente|mario\.rossi|john\.doe|jane\.doe|sample|test|email)@(domain|example|test|company|email|azienda|tuodominio)\.)/i;

function extractEmailsFromText(html: string, $: cheerio.CheerioAPI): string {
  const mailtos: string[] = [];
  $('a[href^="mailto:"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const addr = href.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase();
    if (
      addr &&
      /^[^\s@]+@[^\s@]+\.[a-z]{2,12}$/i.test(addr) &&
      !/\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i.test(addr) &&
      !FAKE_EXTRACTED_EMAIL_RE.test(addr)
    ) {
      mailtos.push(addr);
    }
  });
  if (mailtos.length > 0) {
    const preferred = mailtos.find((e) => /^(info|contatti|contact|hello|booking|prenotazioni|studio|amministrazione)@/.test(e));
    return preferred || mailtos[0];
  }

  const text = $.text();
  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/g) || [];
  const valid = matches
    .map((m) => m.toLowerCase())
    .filter((m) => !/\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i.test(m))
    .filter((m) => !FAKE_EXTRACTED_EMAIL_RE.test(m));

  if (valid.length > 0) {
    const preferred = valid.find((e) => /^(info|contatti|contact|hello|booking|prenotazioni)@/.test(e));
    return preferred || valid[0];
  }
  return '';
}

function extractPhone($: cheerio.CheerioAPI): string {
  const telLinks: string[] = [];
  $('a[href^="tel:"]').each((_, el) => {
    const raw = ($(el).attr('href') || '').replace(/^tel:/i, '').trim();
    if (raw.replace(/\D/g, '').length >= 7) {
      telLinks.push(raw);
    }
  });
  return telLinks[0] || '';
}

function extractSocialLinks($: cheerio.CheerioAPI): {
  facebookUrl: string;
  instagramUrl: string;
  linkedinUrl: string;
} {
  let facebookUrl = '';
  let instagramUrl = '';
  let linkedinUrl = '';

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!/^https?:\/\//i.test(href)) return;
    const lower = href.toLowerCase();
    if (!facebookUrl && (lower.includes('facebook.com/') || lower.includes('fb.com/')) && !lower.includes('sharer')) {
      facebookUrl = href;
    } else if (!instagramUrl && lower.includes('instagram.com/')) {
      instagramUrl = href;
    } else if (!linkedinUrl && lower.includes('linkedin.com/')) {
      linkedinUrl = href;
    }
  });

  return { facebookUrl, instagramUrl, linkedinUrl };
}

async function fetchHtmlWithTimeout(targetUrl: string): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  html: string;
  elapsedMs: number;
  errorReason?: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const started = Date.now();

  try {
    let currentUrl = targetUrl;
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'LeadAtlasZero-WebsiteAudit/1.0 (+ZeroCostPublicAudit)',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl).toString();
        const hopCheck = await validatePublicHttpUrl(nextUrl);
        if (!hopCheck.ok || !hopCheck.url) {
          return {
            ok: false,
            status: res.status,
            finalUrl: currentUrl,
            html: '',
            elapsedMs: Date.now() - started,
            errorReason: `Redirect bloccato: ${hopCheck.reason || 'destinazione non consentita'}`,
          };
        }
        currentUrl = hopCheck.url.toString();
        continue;
      }
      break;
    }

    if (!res) {
      return {
        ok: false,
        status: 0,
        finalUrl: targetUrl,
        html: '',
        elapsedMs: Date.now() - started,
        errorReason: 'Nessuna risposta dal server',
      };
    }

    const elapsedMs = Date.now() - started;

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        finalUrl: currentUrl,
        html: '',
        elapsedMs,
        errorReason: `HTTP ${res.status}`,
      };
    }
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      return {
        ok: false,
        status: res.status,
        finalUrl: currentUrl,
        html: '',
        elapsedMs,
        errorReason: `Contenuto non HTML (${contentType || 'sconosciuto'})`,
      };
    }

    const buffer = await res.arrayBuffer();
    const sliced = buffer.byteLength > 2 * 1024 * 1024 ? buffer.slice(0, 2 * 1024 * 1024) : buffer;
    const html = new TextDecoder('utf-8', { fatal: false }).decode(sliced);
    return {
      ok: true,
      status: res.status,
      finalUrl: currentUrl,
      html,
      elapsedMs,
    };
  } catch (err) {
    const elapsedMs = Date.now() - started;
    const message = err instanceof Error ? err.message : 'Errore di rete';
    return {
      ok: false,
      status: 0,
      finalUrl: targetUrl,
      html: '',
      elapsedMs,
      errorReason: message.includes('abort') ? 'Timeout > 9s' : message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function analyzeWebsiteUrl(
  rawUrl: string,
  options?: { checkGdpr?: boolean }
): Promise<WebsiteAuditResult> {
  const shouldCheckGdpr = Boolean(options?.checkGdpr);
  if (!rawUrl || !rawUrl.trim()) {
    return {
      presenceCategory: 'A',
      websiteScore: null,
      breakdown: null,
      issues: ['Nessun sito web associato nei registri consultati'],
      extractedContacts: {
        email: '',
        phone: '',
        contactFormUrl: '',
        facebookUrl: '',
        instagramUrl: '',
        linkedinUrl: '',
        source: '',
      },
      finalUrl: '',
    };
  }

  const domain = normalizeDomain(rawUrl);
  if (domain && isSocialOnlyUrl(domain)) {
    const fb = domain.includes('facebook') || domain.includes('fb.com') ? rawUrl : '';
    const ig = domain.includes('instagram') ? rawUrl : '';
    const li = domain.includes('linkedin') ? rawUrl : '';
    return {
      presenceCategory: 'B',
      websiteScore: null,
      breakdown: null,
      issues: ['L\'attività rimanda esclusivamente a un profilo social anziché a un sito web proprietario'],
      extractedContacts: {
        email: '',
        phone: '',
        contactFormUrl: '',
        facebookUrl: fb,
        instagramUrl: ig,
        linkedinUrl: li,
        source: 'Profilo social collegato',
      },
      finalUrl: rawUrl,
    };
  }

  const quota = assertQuotaAvailable('http_analyzer');
  if (!quota.allowed) {
    return {
      presenceCategory: 'H',
      websiteScore: null,
      breakdown: null,
      issues: [quota.reason || 'Quota analizzatore HTTP esaurita: verifica manuale richiesta'],
      extractedContacts: {
        email: '',
        phone: '',
        contactFormUrl: '',
        facebookUrl: '',
        instagramUrl: '',
        linkedinUrl: '',
        source: '',
      },
      finalUrl: rawUrl,
    };
  }

  const urlCheck = await validatePublicHttpUrl(rawUrl);
  if (!urlCheck.ok || !urlCheck.url) {
    return {
      presenceCategory: 'E',
      websiteScore: 15,
      breakdown: {
        design: 2,
        ux: 2,
        mobile: 2,
        performance: 3,
        features: 3,
        seoSecurity: 3,
        total: 15,
        classification: 'Gravemente carente',
        checkedAt: new Date().toISOString(),
      },
      issues: [`URL non valido o dominio non raggiungibile (${urlCheck.reason || 'DNS fallito'})`],
      extractedContacts: {
        email: '',
        phone: '',
        contactFormUrl: '',
        facebookUrl: '',
        instagramUrl: '',
        linkedinUrl: '',
        source: '',
      },
      finalUrl: rawUrl,
    };
  }

  recordQuotaUsage('http_analyzer');
  const fetchRes = await fetchHtmlWithTimeout(urlCheck.url.toString());

  if (!fetchRes.ok) {
    if (fetchRes.status === 403 || fetchRes.status === 429) {
      return {
        presenceCategory: 'H',
        websiteScore: null,
        breakdown: null,
        issues: [`Il sito ha risposto con HTTP ${fetchRes.status} (accesso automatizzato limitato): necessaria verifica manuale`],
        extractedContacts: {
          email: '',
          phone: '',
          contactFormUrl: '',
          facebookUrl: '',
          instagramUrl: '',
          linkedinUrl: '',
          source: '',
        },
        finalUrl: fetchRes.finalUrl,
      };
    }

    return {
      presenceCategory: 'E',
      websiteScore: 18,
      breakdown: {
        design: 3,
        ux: 3,
        mobile: 3,
        performance: 3,
        features: 3,
        seoSecurity: 3,
        total: 18,
        classification: 'Gravemente carente',
        responseTimeMs: fetchRes.elapsedMs,
        checkedAt: new Date().toISOString(),
      },
      issues: [`Sito non caricabile correttamente (${fetchRes.errorReason || `HTTP ${fetchRes.status}`})`],
      extractedContacts: {
        email: '',
        phone: '',
        contactFormUrl: '',
        facebookUrl: '',
        instagramUrl: '',
        linkedinUrl: '',
        source: '',
      },
      finalUrl: fetchRes.finalUrl,
    };
  }

  // Verify redirect didn't land on a social-only page
  const finalDomain = normalizeDomain(fetchRes.finalUrl);
  if (finalDomain && isSocialOnlyUrl(finalDomain)) {
    return {
      presenceCategory: 'B',
      websiteScore: null,
      breakdown: null,
      issues: ['Il dominio reindirizza esclusivamente verso una pagina social'],
      extractedContacts: {
        email: '',
        phone: '',
        contactFormUrl: '',
        facebookUrl: finalDomain.includes('facebook') ? fetchRes.finalUrl : '',
        instagramUrl: finalDomain.includes('instagram') ? fetchRes.finalUrl : '',
        linkedinUrl: finalDomain.includes('linkedin') ? fetchRes.finalUrl : '',
        source: 'Redirect verso social',
      },
      finalUrl: fetchRes.finalUrl,
    };
  }

  const $ = cheerio.load(fetchRes.html);
  const issues: string[] = [];
  const htmlLower = fetchRes.html.toLowerCase();
  const isHttps = fetchRes.finalUrl.startsWith('https://');
  const htmlSizeKb = Math.round(Buffer.byteLength(fetchRes.html, 'utf8') / 1024);

  // Check CAPTCHA / park page
  if (/cloudflare|attention required|verify you are human|domain for sale|questo dominio è in vendita/i.test(htmlLower) && $('p').length < 3) {
    return {
      presenceCategory: 'H',
      websiteScore: null,
      breakdown: null,
      issues: ['Pagina protetta da verifica anti-bot o dominio parcheggiato: richiesta verifica manuale'],
      extractedContacts: {
        email: '',
        phone: '',
        contactFormUrl: '',
        facebookUrl: '',
        instagramUrl: '',
        linkedinUrl: '',
        source: '',
      },
      finalUrl: fetchRes.finalUrl,
    };
  }

  // 1. Design (0-20)
  let design = 8;
  const stylesheetCount = $('link[rel="stylesheet"]').length;
  const hasSemantic = $('header').length > 0 && ($('main').length > 0 || $('section').length > 0) && $('footer').length > 0;
  const hasFavicon = $('link[rel*="icon"]').length > 0;
  const hasWebFonts = /fonts\.googleapis|fonts\.gstatic|typekit|@font-face/i.test(fetchRes.html);
  const deprecatedTags = $('font, center, marquee, blink').length;
  const tableLayoutCount = $('table').length;

  if (stylesheetCount >= 1) design += 3;
  if (hasSemantic) design += 4;
  if (hasFavicon) design += 2;
  if (hasWebFonts) design += 3;
  if (deprecatedTags > 0) {
    design = Math.max(2, design - 6);
    issues.push(`Rilevati ${deprecatedTags} tag HTML obsoleti (<font>/<center>): struttura grafica molto datata`);
  }
  if (tableLayoutCount >= 4 && !hasSemantic) {
    design = Math.max(3, design - 5);
    issues.push('Struttura basata su tabelle senza elementi semantici HTML5 moderni');
  }
  if (stylesheetCount === 0 && $('style').length === 0) {
    design = Math.max(2, design - 6);
    issues.push('Assenza di fogli di stile CSS strutturati');
  }
  design = Math.min(20, Math.max(0, design));

  // 2. UX (0-20)
  let ux = 6;
  const navLinks = $('nav a, header a').length;
  const h1Count = $('h1').length;
  const telCount = $('a[href^="tel:"]').length;
  const mailCount = $('a[href^="mailto:"]').length;
  const ctaButtons = $('a, button').filter((_, el) => /prenota|contatt|preventiv|acquista|scopri|book|contact|order/i.test($(el).text())).length;

  if (navLinks >= 3) ux += 4;
  else issues.push('Menu di navigazione ridotto o assente nell\'intestazione');
  if (h1Count >= 1) ux += 3;
  else issues.push('Intestazione principale <h1> mancante nella home page');
  if (telCount > 0 || mailCount > 0) ux += 4;
  else issues.push('Mancano link cliccabili diretti (tel:/mailto:) per contatto rapido');
  if (ctaButtons >= 1) ux += 3;
  else issues.push('Nessuna call-to-action chiara rilevata per contatto o prenotazione');
  ux = Math.min(20, Math.max(0, ux));

  // 3. Mobile (0-20)
  const viewportContent = ($('meta[name="viewport"]').attr('content') || '').toLowerCase();
  const hasViewportMeta = viewportContent.includes('width=device-width');
  let mobile = hasViewportMeta ? 15 : 3;
  if (!hasViewportMeta) {
    issues.push('Assente meta tag viewport (width=device-width): visualizzazione non ottimizzata per smartphone');
  } else {
    if (/initial-scale=1/.test(viewportContent)) mobile += 3;
    if (!/user-scalable=no/.test(viewportContent)) mobile += 2;
  }
  mobile = Math.min(20, Math.max(0, mobile));

  // 4. Performance (0-15)
  let performance = 12;
  if (fetchRes.elapsedMs > 3000) {
    performance -= 7;
    issues.push(`Tempo di risposta server lento (${fetchRes.elapsedMs} ms)`);
  } else if (fetchRes.elapsedMs > 1500) {
    performance -= 3;
    issues.push(`Tempo di risposta migliorabile (${fetchRes.elapsedMs} ms)`);
  }
  if (htmlSizeKb > 500) {
    performance -= 3;
    issues.push(`Documento HTML molto pesante (${htmlSizeKb} KB)`);
  }
  const externalScripts = $('script[src]').length;
  if (externalScripts > 25) {
    performance -= 2;
    issues.push(`Numero elevato di script esterni (${externalScripts}) che possono rallentare il caricamento`);
  }
  performance = Math.min(15, Math.max(0, performance));

  // 5. Features (0-15)
  let features = 4;
  const hasContactForm = $('form').length > 0;
  const hasBookingSystem = /thefork|opentable|calendly|treatwell|fresha|booking\.com|bookeo|prenot|reservation/i.test(fetchRes.html);
  const hasEcommerce = /woocommerce|shopify|add-to-cart|carrello|checkout|prestashop|magento/i.test(fetchRes.html);
  const hasGallery = $('img').length >= 4;
  const socials = extractSocialLinks($);
  const hasSocials = Boolean(socials.facebookUrl || socials.instagramUrl || socials.linkedinUrl);
  const hasMultiLang = $('link[rel="alternate"][hreflang]').length > 0 || $('a[href*="/en"], a[href*="/it"], a[href*="/de"], a[href*="/fr"]').length > 0;

  if (hasContactForm) features += 3;
  else issues.push('Modulo di contatto diretto non rilevato in home page');
  if (hasBookingSystem || hasEcommerce) features += 3;
  if (hasGallery) features += 2;
  if (hasSocials) features += 2;
  if (hasMultiLang) features += 1;
  features = Math.min(15, Math.max(0, features));

  // 6. SEO & Security (0-10)
  let seoSecurity = 0;
  const title = $('title').text().trim();
  const metaDescription = ($('meta[name="description"]').attr('content') || '').trim();
  const hasCanonical = $('link[rel="canonical"]').length > 0;
  const hasOg = $('meta[property="og:title"]').length > 0;

  if (isHttps) seoSecurity += 3;
  else issues.push('Protocollo HTTPS non attivo: il browser può mostrare avvisi di sito non sicuro');
  if (title.length >= 10) seoSecurity += 2;
  else issues.push('Tag <title> assente o troppo breve per l\'indicizzazione');
  if (metaDescription.length >= 30) seoSecurity += 2;
  else issues.push('Meta description SEO assente o insufficiente');
  if (hasCanonical) seoSecurity += 1;
  if (hasOg) seoSecurity += 2;
  seoSecurity = Math.min(10, Math.max(0, seoSecurity));

  const total = design + ux + mobile + performance + features + seoSecurity;
  const classification = classifyScore(total);

  // Detect costly platform subscriptions, heavy CMS stacks, or intermediary commissions
  let detectedPlatform = '';
  let costReductionOpportunity = false;
  let costReductionNote = '';

  if (/wixstatic\.com|wix\.com/i.test(htmlLower)) {
    detectedPlatform = 'Wix';
    costReductionOpportunity = true;
    costReductionNote = 'Sito su piattaforma Wix con canoni mensili ricorrenti: possibile migrazione a sito leggero senza costi fissi di builder.';
  } else if (/squarespace\.com|static1\.squarespace/i.test(htmlLower)) {
    detectedPlatform = 'Squarespace';
    costReductionOpportunity = true;
    costReductionNote = 'Abbonamento ricorrente Squarespace rilevato: costi annuali riducibili con architettura statica proprietaria.';
  } else if (/cdn\.shopify\.com|myshopify\.com/i.test(htmlLower)) {
    detectedPlatform = 'Shopify';
    costReductionOpportunity = true;
    costReductionNote = 'Piattaforma Shopify con abbonamento mensile e fee transazione: valutabile ottimizzazione o alternativa a basso costo.';
  } else if (/website-files\.com|webflow\.com/i.test(htmlLower)) {
    detectedPlatform = 'Webflow';
    costReductionOpportunity = true;
    costReductionNote = 'Hosting/CMS Webflow a piano mensile: possibile riduzione spese ricorrenti mantenendo il design.';
  } else if (/jimdo\.com|jimdosite|weebly\.com|editmysite|godaddysites\.com|secureserver\.net|ionos/i.test(htmlLower)) {
    detectedPlatform = 'Site Builder a canone';
    costReductionOpportunity = true;
    costReductionNote = 'Site builder commerciale a rinnovo ricorrente: migrabile su hosting economico o gratuito ad alte prestazioni.';
  } else if (/wp-content\/|wp-includes\//i.test(htmlLower)) {
    const wpPlugins = new Set((htmlLower.match(/wp-content\/plugins\/([a-z0-9_-]+)/g) || []));
    const hasHeavyBuilder = /elementor|divi|wpbakery|vc_row/i.test(htmlLower);
    if (wpPlugins.size >= 4 || hasHeavyBuilder || externalScripts > 16 || htmlSizeKb > 320) {
      detectedPlatform = `WordPress (${wpPlugins.size} plugin${hasHeavyBuilder ? ' + builder' : ''})`;
      costReductionOpportunity = true;
      costReductionNote = 'Installazione WordPress appesantita da plugin/builder: alti costi di manutenzione, aggiornamenti e server riducibili con stack leggero.';
    } else {
      detectedPlatform = 'WordPress';
    }
  } else if (/joomla|prestashop|magento/i.test(htmlLower)) {
    detectedPlatform = /prestashop/i.test(htmlLower) ? 'PrestaShop' : /magento/i.test(htmlLower) ? 'Magento' : 'Joomla';
    costReductionOpportunity = true;
    costReductionNote = `CMS ${detectedPlatform} con manutenzione tecnica onerosa: possibile semplificazione e risparmio hosting.`;
  }

  if (!costReductionOpportunity && (/thefork|opentable|booking\.com|treatwell|fresha|deliveroo|just-eat|glovo/i.test(htmlLower) || fetchRes.elapsedMs > 2200 || externalScripts > 20)) {
    costReductionOpportunity = true;
    costReductionNote =
      /thefork|opentable|booking\.com|treatwell|fresha|deliveroo|just-eat|glovo/i.test(htmlLower)
        ? 'Rilevati widget o rimandi a portali terzi con commissioni: risparmiabile con prenotazione diretta proprietaria.'
        : 'Server lento o carico eccessivo di script esterni: ottimizzabile tagliando costi di hosting/infrastruttura.';
  }

  if (costReductionOpportunity && costReductionNote) {
    issues.push(costReductionNote);
  }

  // Determine Presence Category (C, D, E, F, G)
  let presenceCategory: PresenceCategory = 'C';
  if (!isHttps && total < 45) {
    presenceCategory = 'E';
  } else if (!hasViewportMeta) {
    presenceCategory = 'F';
  } else if (total <= 50) {
    presenceCategory = 'D';
  } else if (total <= 68 || (!hasContactForm && features <= 8)) {
    presenceCategory = 'G';
  } else if (total <= 80) {
    presenceCategory = 'C';
  }

  // Contact & Owner Extraction
  let email = extractEmailsFromText(fetchRes.html, $);
  let phone = extractPhone($);
  let ownerName = extractOwnerFromHtml(fetchRes.html);
  let contactFormUrl = '';

  const contactLinkHref = $('a[href]')
    .filter((_, el) => /contatt|contact|prenot|about/i.test($(el).text() + ' ' + ($(el).attr('href') || '')))
    .first()
    .attr('href');

  if (contactLinkHref) {
    try {
      const resolvedContactUrl = new URL(contactLinkHref, fetchRes.finalUrl).toString();
      contactFormUrl = resolvedContactUrl;
      // If email or owner not found on homepage, perform 1 polite check on contact page
      if ((!email || !ownerName) && resolvedContactUrl !== fetchRes.finalUrl) {
        const contactUrlCheck = await validatePublicHttpUrl(resolvedContactUrl);
        if (contactUrlCheck.ok && contactUrlCheck.url) {
          const contactFetch = await fetchHtmlWithTimeout(contactUrlCheck.url.toString());
          if (contactFetch.ok) {
            const $c = cheerio.load(contactFetch.html);
            if (!email) email = extractEmailsFromText(contactFetch.html, $c);
            if (!phone) phone = extractPhone($c);
            if (!ownerName) ownerName = extractOwnerFromHtml(contactFetch.html);
          }
        }
      }
    } catch {
      // ignore invalid relative link
    }
  } else if (hasContactForm) {
    contactFormUrl = fetchRes.finalUrl;
  }

  const gdprCompliance = shouldCheckGdpr
    ? evaluateItalianSiteGdprCompliance($, fetchRes.html, htmlLower, fetchRes.finalUrl, isHttps)
    : undefined;

  if (gdprCompliance && gdprCompliance.status !== 'compliant' && gdprCompliance.missingItems.length > 0) {
    issues.push(
      `GDPR Sito (${gdprCompliance.status === 'non_compliant' ? 'Non conforme' : 'Parziale'} · ${gdprCompliance.score}/100): ${gdprCompliance.missingItems.slice(0, 2).join('; ')}`
    );
  }

  if (issues.length === 0) {
    issues.push('Nessuna criticità grave rilevata dall\'audit automatico');
  }

  return {
    presenceCategory,
    websiteScore: total,
    breakdown: {
      design,
      ux,
      mobile,
      performance,
      features,
      seoSecurity,
      total,
      classification,
      responseTimeMs: fetchRes.elapsedMs,
      htmlSizeKb,
      isHttps,
      hasViewportMeta,
      hasContactForm,
      hasBookingSystem,
      hasEcommerce,
      title: title.slice(0, 120),
      metaDescription: metaDescription.slice(0, 200),
      checkedAt: new Date().toISOString(),
      detectedPlatform: detectedPlatform || undefined,
      costReductionOpportunity,
      costReductionNote: costReductionNote || undefined,
      gdprCompliance,
    },
    issues,
    extractedContacts: {
      email,
      phone,
      contactFormUrl,
      facebookUrl: socials.facebookUrl,
      instagramUrl: socials.instagramUrl,
      linkedinUrl: socials.linkedinUrl,
      source: email || phone || contactFormUrl ? `Sito ufficiale (${fetchRes.finalUrl})` : '',
      ownerName: ownerName || undefined,
    },
    gdprCompliance,
    finalUrl: fetchRes.finalUrl,
  };
}
