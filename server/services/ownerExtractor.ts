import { db } from '../db.ts';
import { sanitizeText, validatePublicHttpUrl } from './security.ts';
import type { BusinessRecord } from '../../src/types.ts';

const ROLE_EMAIL_PREFIXES = new Set([
  'info', 'contatti', 'contatto', 'contact', 'contacts', 'booking', 'prenotazioni',
  'reservation', 'reservations', 'amministrazione', 'admin', 'ufficio', 'segreteria',
  'sales', 'vendite', 'support', 'supporto', 'help', 'noreply', 'no-reply', 'ciao',
  'hello', 'hi', 'mail', 'email', 'office', 'pec', 'legalmail', 'arubapec',
  'servizi', 'service', 'services', 'marketing', 'staff', 'team', 'hotel',
  'ristorante', 'pizzeria', 'studio', 'officina', 'palestra', 'azienda',
  'commerciale', 'ordini', 'orders', 'fatture', 'billing', 'privacy', 'hr',
  'jobs', 'lavoro', 'web', 'webmaster', 'postmaster', 'newsletter', 'press',
  'media', 'direzione', 'reception', 'frontdesk', 'desk', 'general', 'enquiries',
  'enquiry', 'inquiry', 'ristorazione', 'bar', 'cafe', 'shop', 'store', 'ecommerce',
  'acquisti', 'assistenza', 'clienti', 'customers', 'b2b', 'gestione', 'direttore',
]);

const KNOWN_FIRST_NAMES = new Set([
  'marco', 'luca', 'matteo', 'andrea', 'alessandro', 'francesco', 'giuseppe', 'giovanni',
  'antonio', 'mario', 'luigi', 'roberto', 'stefano', 'paolo', 'davide', 'simone',
  'federico', 'lorenzo', 'riccardo', 'filippo', 'tommaso', 'gabriele', 'michele',
  'pietro', 'vincenzo', 'salvatore', 'enrico', 'claudio', 'alberto', 'fabio',
  'sergio', 'daniele', 'emanuele', 'giulio', 'giacomo', 'edoardo', 'nicola',
  'christian', 'cristian', 'massimo', 'mauro', 'franco', 'carlo', 'diego', 'ivan',
  'giorgio', 'maurizio', 'walter', 'bruno', 'cesare', 'angelo', 'flavio', 'guido',
  'giulia', 'chiara', 'elena', 'sara', 'martina', 'francesca', 'laura', 'anna',
  'maria', 'alessia', 'valentina', 'federica', 'silvia', 'alice', 'giorgia',
  'sofia', 'beatrice', 'paola', 'monica', 'claudia', 'simona', 'serena', 'marta',
  'veronica', 'elisa', 'roberta', 'barbara', 'cristina', 'lucia', 'daniela',
  'michela', 'eleonora', 'camilla', 'gloria', 'irene', 'sabrina', 'manuela',
  'stefania', 'patrizia', 'raffaella', 'rosa', 'teresa', 'angela', 'cinzia',
  'thomas', 'michael', 'stefan', 'markus', 'martin', 'peter', 'paul', 'john',
  'david', 'james', 'daniel', 'robert', 'mark', 'richard', 'charles', 'steven',
  'kevin', 'brian', 'patrick', 'lukas', 'felix', 'jan', 'tobias', 'sebastian',
  'alexander', 'florian', 'julian', 'max', 'leon', 'fabian', 'philipp', 'hans',
  'pierre', 'jean', 'marc', 'laurent', 'nicolas', 'olivier', 'franck', 'antoine',
  'julien', 'thomas', 'sophie', 'marie', 'julie', 'claire', 'celine', 'camille',
  'carlos', 'javier', 'manuel', 'jose', 'juan', 'pedro', 'miguel', 'pablo',
  'sergio', 'fernando', 'alberto', 'carmen', 'ana', 'marta', 'joao', 'tiago',
  'diogo', 'pedro', 'ricardo', 'bruno', 'ines', 'beatriz', 'sofia',
]);

const NON_PERSON_TOKENS = new Set([
  'srl', 'srls', 'spa', 'snc', 'sas', 'gmbh', 'ltd', 'limited', 'llc', 'inc', 'corp',
  'sarl', 'sasu', 'eurl', 'sl', 'sa', 'bv', 'nv', 'kft', 'zrt', 'unipersonale',
  'privacy', 'cookie', 'cookies', 'policy', 'terms', 'condizioni', 'legal', 'impressum',
  'wordpress', 'wix', 'squarespace', 'shopify', 'joomla', 'drupal', 'elementor',
  'admin', 'administrator', 'webmaster', 'staff', 'team', 'azienda', 'impresa',
  'ristorante', 'pizzeria', 'trattoria', 'osteria', 'hotel', 'albergo', 'bistro',
  'bar', 'caffe', 'cafe', 'officina', 'studio', 'associato', 'associati', 'gruppo',
  'group', 'italia', 'italy', 'milano', 'roma', 'torino', 'napoli', 'firenze',
  'bologna', 'venezia', 'verona', 'europa', 'europe', 'servizi', 'service', 'services',
  'contatti', 'contact', 'menu', 'home', 'page', 'blog', 'shop', 'store', 'news',
  'tavola', 'noi', 'voi', 'casa', 'mare', 'sera', 'pranzo', 'asporto', 'notte',
  'giorno', 'tutti', 'diritti', 'riservati', 'copyright', 'google', 'facebook',
  'instagram', 'linkedin', 'youtube', 'digitale', 'digital', 'solutions', 'centro',
  'palestra', 'fitness', 'estetica', 'bellezza', 'parrucchiere', 'immobiliare',
  'legale', 'dentistico', 'medico', 'tecnico', 'commerciale', 'internazionale',
]);

function capitalizeToken(tok: string): string {
  const clean = tok.trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export function isValidPersonName(candidate: string): boolean {
  const clean = candidate.replace(/\s+/g, ' ').trim();
  if (clean.length < 3 || clean.length > 42) return false;
  if (/\d/.test(clean)) return false;
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ'’.\-\s]+$/.test(clean)) return false;

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 3) return false;

  for (const w of words) {
    const bare = w.toLowerCase().replace(/[^a-zà-öø-ÿ]/g, '');
    if (bare.length < 2) return false;
    if (NON_PERSON_TOKENS.has(bare) || ROLE_EMAIL_PREFIXES.has(bare)) return false;
  }

  return true;
}

export function shortenBusinessName(rawName: string): string {
  let clean = sanitizeText(rawName || '', 160);
  if (!clean) return '';

  // Remove legal entity suffixes & parenthetical qualifiers
  clean = clean
    .replace(/\([^)]*\)/g, ' ')
    .replace(
      /\b(S\.?\s*r\.?\s*l\.?\s*s?\.?|S\.?\s*p\.?\s*A\.?|S\.?\s*n\.?\s*c\.?|S\.?\s*a\.?\s*s\.?|S\.?\s*c\.?\s*a\.?\s*r\.?\s*l\.?|Unipersonale|Societ[àa]\s+a\s+Responsabilit[àa]\s+Limitata|GmbH\s*&\s*Co\.?\s*KG|GmbH|AG|KG|OHG|Ltd\.?|Limited|LLC|LLP|Inc\.?|Incorporated|Corp\.?|SARL|SASU|SAS|EURL|S\.?L\.?|B\.?V\.?|N\.?V\.?|A\/S|ApS|Kft\.?|Zrt\.?|&\s*C\.?|e\s+C\.?)\b/gi,
      ' '
    )
    .replace(/\s*[-–—|•·]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,\s-]+|[,\s-]+$/g, '')
    .trim();

  if (clean.length > 44) {
    const words = clean.split(/\s+/);
    clean = words.slice(0, 4).join(' ');
  }
  return clean;
}

export function extractOwnerFromBusinessName(name: string): string {
  const clean = sanitizeText(name || '', 160);
  if (!clean) return '';

  // 1) Explicit professional title + name: "Avv. Marco Rossi", "Dott.ssa Elena Conti"
  const titleMatch = clean.match(
    /\b(?:Dott\.?(?:ssa)?|Dr\.?(?:ssa)?|Avv\.?|Ing\.?|Arch\.?|Geom\.?|Rag\.?|Chef|Sig\.?(?:ra)?|Prof\.?(?:ssa)?)\s+([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{1,18}(?:\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{1,18})?)/
  );
  if (titleMatch?.[1] && isValidPersonName(titleMatch[1])) {
    return titleMatch[1].trim();
  }

  // 2) "... di Nome Cognome" / "... by Nome Cognome"
  const diMatch = clean.match(
    /\b(?:di|by)\s+([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{2,18}\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{2,18})\b/
  );
  if (diMatch?.[1] && isValidPersonName(diMatch[1])) {
    return diMatch[1].trim();
  }

  // 3) "Da Mario" / "Da Giulia" (only if it's a known first name to avoid "Da Asporto" etc.)
  const daMatch = clean.match(/\b[Dd]a\s+([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{2,16})\b/);
  if (daMatch?.[1]) {
    const norm = daMatch[1].toLowerCase().replace(/[^a-zà-öø-ÿ]/g, '');
    if (KNOWN_FIRST_NAMES.has(norm) && isValidPersonName(daMatch[1])) {
      return capitalizeToken(daMatch[1]);
    }
  }

  // 4) "Studio ... Cognome" / "Studio ... Nome Cognome"
  const studioMatch = clean.match(
    /\bStudio(?:\s+(?:Legale|Dentistico|Medico|Tecnico|Commerciale))?\s+([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{2,18}\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{2,18})\b/
  );
  if (studioMatch?.[1] && isValidPersonName(studioMatch[1])) {
    return studioMatch[1].trim();
  }

  return '';
}

export function extractOwnerFromEmail(email: string): string {
  const cleanEmail = sanitizeText(email || '', 160).toLowerCase();
  const atIdx = cleanEmail.indexOf('@');
  if (atIdx <= 0) return '';
  const local = cleanEmail.slice(0, atIdx).trim();
  if (!local || ROLE_EMAIL_PREFIXES.has(local)) return '';

  // firstname.lastname / firstname_lastname / firstname-lastname
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length === 2) {
    const [p1, p2] = parts;
    if (
      /^[a-zà-öø-ÿ]{2,16}$/.test(p1) &&
      /^[a-zà-öø-ÿ]{2,18}$/.test(p2) &&
      !ROLE_EMAIL_PREFIXES.has(p1) &&
      !ROLE_EMAIL_PREFIXES.has(p2) &&
      !NON_PERSON_TOKENS.has(p1) &&
      !NON_PERSON_TOKENS.has(p2)
    ) {
      const candidate = `${capitalizeToken(p1)} ${capitalizeToken(p2)}`;
      if (isValidPersonName(candidate)) return candidate;
    }
  }

  // Single token only if clearly a real personal first name
  if (parts.length === 1 && /^[a-zà-öø-ÿ]{3,16}$/.test(parts[0]) && KNOWN_FIRST_NAMES.has(parts[0])) {
    return capitalizeToken(parts[0]);
  }

  return '';
}

export function extractOwnerFromHtml(html: string): string {
  if (!html) return '';

  // 1) JSON-LD founder / author / director
  const jsonLdMatches = html.matchAll(
    /"(?:founder|author|director|legalName)"\s*:\s*(?:\{[^}]*"name"\s*:\s*"([^"]{3,45})"|"([^"]{3,45})")/gi
  );
  for (const m of jsonLdMatches) {
    const cand = (m[1] || m[2] || '').trim();
    if (isValidPersonName(cand)) return cand;
  }

  // 2) Meta author
  const metaAuthor = html.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']{3,45})["']/i);
  if (metaAuthor?.[1] && isValidPersonName(metaAuthor[1])) {
    return metaAuthor[1].trim();
  }

  // 3) Strip tags and search explicit legal/owner labels
  const plain = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  const legalPattern =
    /(?:Titolare(?:\s+del\s+trattamento)?|Proprietario|Legale\s+Rappresentante|Amministratore(?:\s+Unico)?|Fondatore|Ditta\s+individuale(?:\s+di)?|Inhaber(?:in)?|Geschäftsführer(?:in)?|Gérant|Responsable|Owner|Founder|Proprietor)\s*[:\-–]\s*([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{1,18}\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'’-]{1,18})/g;

  for (const match of plain.matchAll(legalPattern)) {
    const cand = (match[1] || '').trim();
    if (isValidPersonName(cand)) return cand;
  }

  return '';
}

async function fetchWebsiteSnippet(rawUrl: string): Promise<string> {
  const urlCheck = await validatePublicHttpUrl(rawUrl);
  if (!urlCheck.ok || !urlCheck.url) return '';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2800);
  try {
    const res = await fetch(urlCheck.url.toString(), {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'CatoEnterprise-SiteCheck/1.0 (+ZeroCostPublicAudit)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) return '';
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('text/html') && !ct.includes('application/xhtml')) return '';
    const text = await res.text();
    return text.slice(0, 150000);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export function resolveLocalOwnerName(business: Pick<BusinessRecord, 'owner_name' | 'name' | 'email'>): string {
  const stored = sanitizeText(business.owner_name || '', 80);
  if (stored && isValidPersonName(stored)) return stored;

  const fromName = extractOwnerFromBusinessName(business.name);
  if (fromName) return fromName;

  const fromEmail = extractOwnerFromEmail(business.email);
  if (fromEmail) return fromEmail;

  return '';
}

export async function resolveAndPersistOwnerName(
  business: BusinessRecord,
  options?: { allowWebFetch?: boolean }
): Promise<string> {
  const local = resolveLocalOwnerName(business);
  if (local) {
    if (!business.owner_name) {
      db.prepare("UPDATE businesses SET owner_name = ? WHERE id = ? AND (owner_name IS NULL OR owner_name = '')").run(
        local,
        business.id
      );
      business.owner_name = local;
    }
    return local;
  }

  if (options?.allowWebFetch && business.website_url) {
    const html = await fetchWebsiteSnippet(business.website_url);
    const fromHtml = extractOwnerFromHtml(html);
    if (fromHtml) {
      db.prepare("UPDATE businesses SET owner_name = ? WHERE id = ? AND (owner_name IS NULL OR owner_name = '')").run(
        fromHtml,
        business.id
      );
      business.owner_name = fromHtml;
      return fromHtml;
    }
  }

  return '';
}
