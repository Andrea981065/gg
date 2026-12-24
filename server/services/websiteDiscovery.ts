import * as cheerio from 'cheerio';
import { logOperation } from '../db.ts';
import { assertQuotaAvailable, recordQuotaUsage } from './zeroCostGuard.ts';
import { normalizeDomain, sanitizeText, validatePublicHttpUrl } from './security.ts';

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'outlook.it',
  'outlook.de',
  'outlook.fr',
  'outlook.es',
  'hotmail.com',
  'hotmail.it',
  'hotmail.fr',
  'hotmail.de',
  'hotmail.es',
  'hotmail.ch',
  'hotmail.co.uk',
  'live.com',
  'live.it',
  'live.fr',
  'live.de',
  'live.ch',
  'live.at',
  'msn.com',
  'yahoo.com',
  'yahoo.it',
  'yahoo.fr',
  'yahoo.de',
  'yahoo.es',
  'yahoo.pt',
  'yahoo.ch',
  'yahoo.at',
  'yahoo.co.uk',
  'icloud.com',
  'me.com',
  'mac.com',
  'libero.it',
  'virgilio.it',
  'tiscali.it',
  'alice.it',
  'tin.it',
  'tim.it',
  'fastwebnet.it',
  'inwind.it',
  'iol.it',
  'email.it',
  'poste.it',
  'vodafone.it',
  'pec.it',
  'pec.libero.it',
  'legalmail.it',
  'arubapec.it',
  'gmx.de',
  'gmx.net',
  'gmx.ch',
  'gmx.at',
  'gmx.info',
  'gmx.com',
  'web.de',
  't-online.de',
  'posteo.de',
  'posteo.net',
  'freenet.de',
  'arcor.de',
  'mail.de',
  'mail.ch',
  'aon.at',
  'chello.at',
  'inode.at',
  'tele2.at',
  'orange.fr',
  'orange.ch',
  'wanadoo.fr',
  'free.fr',
  'sfr.fr',
  'laposte.net',
  'bluewin.ch',
  'hispeed.ch',
  'sunrise.ch',
  'swissonline.ch',
  'vtxmail.ch',
  'sapo.pt',
  'telefonica.net',
  'movistar.es',
  'proton.me',
  'protonmail.com',
  'tutanota.com',
  'tuta.io',
  'mail.com',
  'aol.com',
  'yandex.com',
]);

const FREEMAIL_PATTERN =
  /^(www\.)?(gmail|googlemail|outlook|hotmail|live|msn|yahoo|icloud|gmx|web|t-online|posteo|freenet|arcor|libero|virgilio|tiscali|alice|bluewin|hispeed|orange|wanadoo|laposte|proton|protonmail|tutanota|aon|chello|inode|sapo|pec|legalmail|arubapec)\./i;

export function isWebmailOrIspDomain(rawUrlOrDomain: string): boolean {
  let host = rawUrlOrDomain.toLowerCase().trim();
  try {
    if (host.includes('://')) {
      host = new URL(host).hostname.toLowerCase();
    }
  } catch {
    // keep fallback
  }
  const clean = host.replace(/^www\./, '');
  if (!clean) return true;
  if (FREE_WEBMAIL_DOMAINS.has(clean)) return true;
  if (FREEMAIL_PATTERN.test(clean)) return true;
  if (clean.endsWith('.pec.it') || clean.endsWith('.telekom.de')) return true;
  return false;
}

const DIRECTORY_OR_SOCIAL_SKIP =
  /tripadvisor|yelp|paginegialle|paginebianche|yellowpages|pagesjaunes|local\.ch|search\.ch|herold\.at|gelbeseiten|dasoertliche|11880\.com|cylex|infobel|misterimprese|prontoimprese|aziende\.it|informazione-aziende|ufficiocamerale|reportaziende|registroimprese|fatturatoitalia|icribis|tuttocitta|guidalocali|reteimprese|virgilio\.it\/aziende|bakeca\.|subito\.it|facebook\.com|fb\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|tiktok\.com|youtube\.com|youtu\.be|wikipedia\.org|wikidata\.org|thefork|booking\.com|expedia\.|hotels\.com|hotel-in-|hotelmix\.|hotels-[a-z]+\.|it-romehotels\.|it-toscana\.it|hotel-centro\.it|romehotels|firenze-hotels|milano-hotels|italia-hotels|hotelguide|alberghi-|ristoranti-|trivago\.|agoda\.|kayak\.|momondo\.|hrs\.(com|de)|bed-and-breakfast\.|bedandbreakfast\.|airbnb\.|google\.|goo\.gl|g\.page|scholar\.google|bing\.com|duckduckgo\.com|maps\.|foursquare\.com|trustpilot|kompass\.com|europages|justeat|deliveroo|glovo|uber\.com|ubereats|quandoo|treatwell|fresha\.com|doctolib|miodottore|web\.archive\.org|archive\.org|reddit\.com|quora\.com|pinterest\.|ebay\.|amazon\.|etsy\.|groupon\.|glassdoor|indeed\.|linktr\.ee|wheree\.com|restaurantguru|sluurpy|menu\.it|piatti\.menu|leggimenu\.|mymenu\.|ristorantiweb|pizzerieditalia|prontopro|starofservice|habitissimo|instapro|edilnet|fazland|cronoshare|houzz\.|openingtimes|orariapertura|cybo\.|tuugo\.|hotfrog\.|yalwa\.|nicelocal\.|atoka\.io|dnb\.com|zoominfo\.|creditsafe\.|piva\.|visura|trovaaziende|italiaonline|gmx\.(net|de|at|ch|com)/i;

const PARKED_HTML_RE =
  /sedoparking|hugedomains|domain is for sale|this domain may be for sale|buy this domain|questo dominio (?:e|è) in vendita|afternic\.com|dan\.com\/buy-domain|godaddy\.com\/domainsearch|parkingcrew\.net|bodis\.com/i;

export function isDirectoryOrSocialUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  return DIRECTORY_OR_SOCIAL_SKIP.test(rawUrl);
}

export function extractCustomDomainUrlFromEmail(email: string): string {
  const clean = sanitizeText(email, 180).toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 0) return '';
  const domain = clean.slice(at + 1).replace(/^www\./, '').trim();
  if (!domain || !domain.includes('.') || domain.length > 140) return '';
  if (isWebmailOrIspDomain(domain)) return '';
  return `https://${domain}`;
}

export interface ProbedSiteMeta {
  url: string;
  title: string;
  textSample: string;
}

export async function probeReachableWebsiteWithMeta(
  candidateUrl: string,
  timeoutMs = 5500,
  allowWafOrServerError = false
): Promise<ProbedSiteMeta | null> {
  if (!candidateUrl || DIRECTORY_OR_SOCIAL_SKIP.test(candidateUrl)) return null;
  const check = await validatePublicHttpUrl(candidateUrl);
  if (!check.ok || !check.url) return null;
  if (isWebmailOrIspDomain(check.url.hostname)) return null;

  const tryFetchWithHeaders = async (
    urlStr: string,
    headers: Record<string, string>
  ): Promise<{ meta: ProbedSiteMeta | null; shouldRetryAltUa: boolean }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(urlStr, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers,
      });
      clearTimeout(timer);

      const finalUrlStr = res.url || urlStr;
      if (DIRECTORY_OR_SOCIAL_SKIP.test(finalUrlStr)) return { meta: null, shouldRetryAltUa: false };
      const finalCheck = await validatePublicHttpUrl(finalUrlStr);
      if (!finalCheck.ok || !finalCheck.url) return { meta: null, shouldRetryAltUa: false };
      if (isWebmailOrIspDomain(finalCheck.url.hostname)) return { meta: null, shouldRetryAltUa: false };

      const isWafOrServerStatus = [401, 403, 405, 406, 429, 500, 502, 503, 520, 521, 522, 523, 524, 525, 526].includes(
        res.status
      );
      if (!res.ok && !(res.status >= 300 && res.status < 400)) {
        if (allowWafOrServerError && isWafOrServerStatus) {
          return {
            meta: {
              url: finalCheck.url.toString(),
              title: '',
              textSample: '',
            },
            shouldRetryAltUa: res.status === 520 || res.status === 403,
          };
        }
        return { meta: null, shouldRetryAltUa: isWafOrServerStatus };
      }

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      let title = '';
      let textSample = '';
      if (ct.includes('text/html') || ct.includes('application/xhtml') || !ct) {
        const html = (await res.text()).slice(0, 65000);
        if (PARKED_HTML_RE.test(html)) {
          return { meta: null, shouldRetryAltUa: false };
        }
        const $ = cheerio.load(html);
        title = sanitizeText($('title').first().text(), 180);
        const h1 = sanitizeText($('h1').first().text(), 160);
        const metaDesc = sanitizeText($('meta[name="description"]').attr('content') || '', 220);
        const bodySnippet = sanitizeText($('body').text().replace(/\s+/g, ' '), 700);
        textSample = `${title} ${h1} ${metaDesc} ${bodySnippet}`.trim();
      }

      return {
        meta: {
          url: finalCheck.url.toString(),
          title,
          textSample,
        },
        shouldRetryAltUa: false,
      };
    } catch {
      clearTimeout(timer);
      return { meta: null, shouldRetryAltUa: true };
    }
  };

  const tryFetch = async (urlStr: string): Promise<ProbedSiteMeta | null> => {
    const primary = await tryFetchWithHeaders(urlStr, {
      'User-Agent': 'LeadAtlasZero-WebsiteProbe/1.0 (+ZeroCostPublicAudit)',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
    });
    if (primary.meta && !primary.shouldRetryAltUa) return primary.meta;
    if (primary.shouldRetryAltUa) {
      const alt = await tryFetchWithHeaders(urlStr, {
        'User-Agent': 'Mozilla/5.0 (compatible; LeadAtlasZero/1.0)',
        Accept: '*/*',
      });
      if (alt.meta) return alt.meta;
    }
    return primary.meta;
  };

  const first = await tryFetch(check.url.toString());
  if (first) return first;

  if (!check.url.hostname.startsWith('www.')) {
    const withWww = `${check.url.protocol}//www.${check.url.hostname}${check.url.pathname}`;
    const second = await tryFetch(withWww);
    if (second) return second;
  }
  return null;
}

export async function probeReachableWebsite(candidateUrl: string, allowWafOrServerError = false): Promise<string | null> {
  const meta = await probeReachableWebsiteWithMeta(candidateUrl, 5500, allowWafOrServerError);
  return meta ? meta.url : null;
}

function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function tokenizeNameForMatch(name: string): string[] {
  return normalizeForMatch(name)
    .replace(
      /\b(s\.?r\.?l\.?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?|llc|ltd|inc|gmbh|sarl|sl|bv|ag|sa|hotel|ristorante|restaurant|trattoria|osteria|pizzeria|bar|cafe|bistro|parrucchiere|parrucchieri|salone|studio|clinica|officina|agenzia|di|da|la|il|lo|le|gli|i|e|del|della|dei|degli|the|and|by|von|zu|zur)\b/g,
      ' '
    )
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

function getAllSignificantTokens(name: string): string[] {
  const specific = tokenizeNameForMatch(name);
  if (specific.length > 0) return specific;
  return normalizeForMatch(name)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

let searxInstanceCache: { fetchedAt: number; urls: string[] } = { fetchedAt: 0, urls: [] };
let searxRotationCursor = 0;
let googleCseBlockedUntil = 0;
let ddgHtmlBlockedUntil = 0;
let ddgMutexChain: Promise<void> = Promise.resolve();
let ddgLastRequestAt = 0;

function scheduleDuckDuckGoCall<T>(minIntervalMs: number, fn: () => Promise<T>): Promise<T> {
  const run = ddgMutexChain.then(async () => {
    const elapsed = Date.now() - ddgLastRequestAt;
    if (elapsed < minIntervalMs) {
      await new Promise((resolve) => setTimeout(resolve, minIntervalMs - elapsed));
    }
    ddgLastRequestAt = Date.now();
    return fn();
  });
  ddgMutexChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function getDdgLocale(country: string): string {
  const c = normalizeForMatch(country);
  if (c.includes('ital')) return 'it-it';
  if (c.includes('svizz') || c.includes('switz') || c.includes('schweiz')) return 'ch-de';
  if (c.includes('german') || c.includes('deutsch')) return 'de-de';
  if (c.includes('austr')) return 'at-de';
  if (c.includes('fran')) return 'fr-fr';
  if (c.includes('spagn') || c.includes('spain') || c.includes('espan')) return 'es-es';
  if (c.includes('portog') || c.includes('portug')) return 'pt-pt';
  if (c.includes('regno unito') || c.includes('united kingdom') || c.includes('uk')) return 'uk-en';
  if (c.includes('paesi bassi') || c.includes('netherland')) return 'nl-nl';
  if (c.includes('belg')) return 'be-fr';
  return 'wt-wt';
}

const FALLBACK_SEARX_INSTANCES = ['https://kantan.cat', 'https://search.hbubli.cc'];

async function getSearxHealthyInstances(): Promise<string[]> {
  if (Date.now() - searxInstanceCache.fetchedAt < 10 * 60 * 1000 && searxInstanceCache.urls.length > 0) {
    return searxInstanceCache.urls;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://searx.space/data/instances.json', {
      signal: controller.signal,
      headers: { 'User-Agent': 'LeadAtlasZero/1.0' },
    });
    clearTimeout(timer);
    if (!res.ok) {
      return searxInstanceCache.urls.length > 0 ? searxInstanceCache.urls : FALLBACK_SEARX_INSTANCES;
    }
    const data = (await res.json()) as {
      instances?: Record<
        string,
        {
          http?: { status_code?: number };
          network_type?: string;
          timing?: { search?: { success_percentage?: number; working_engines?: number } };
        }
      >;
    };
    const candidates = Object.entries(data.instances || {})
      .filter(
        ([baseUrl, info]) =>
          baseUrl.startsWith('https://') &&
          info?.http?.status_code === 200 &&
          info?.network_type === 'normal' &&
          (info?.timing?.search?.working_engines || 0) >= 2 &&
          (info?.timing?.search?.success_percentage || 0) >= 50
      )
      .sort(
        (a, b) =>
          (b[1]?.timing?.search?.working_engines || 0) - (a[1]?.timing?.search?.working_engines || 0) ||
          (b[1]?.timing?.search?.success_percentage || 0) - (a[1]?.timing?.search?.success_percentage || 0)
      )
      .slice(0, 20)
      .map(([baseUrl]) => baseUrl.replace(/\/$/, ''));

    // Pre-verify live SERP capability (filter out Anubis PoW or bot-challenged instances)
    const verifiedPool: string[] = [];
    await Promise.allSettled(
      candidates.map(async (base) => {
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), 3200);
        try {
          const r = await fetch(`${base}/search?q=Barilla`, {
            signal: c.signal,
            headers: { 'User-Agent': 'LeadAtlasZero/1.0' },
          });
          clearTimeout(t);
          if (!r.ok) return;
          const txt = await r.text();
          if (txt.includes('result') && cheerio.load(txt)('article.result').length >= 2) {
            verifiedPool.push(base);
          }
        } catch {
          clearTimeout(t);
        }
      })
    );

    const finalPool = verifiedPool.length > 0 ? verifiedPool : FALLBACK_SEARX_INSTANCES;
    searxInstanceCache = { fetchedAt: Date.now(), urls: finalPool };
    return finalPool;
  } catch {
    clearTimeout(timer);
    return searxInstanceCache.urls.length > 0 ? searxInstanceCache.urls : FALLBACK_SEARX_INSTANCES;
  }
}

async function lookupWikidataOfficialWebsiteByName(name: string, city: string): Promise<string | null> {
  const wdQuota = assertQuotaAvailable('wikidata');
  if (!wdQuota.allowed) return null;
  recordQuotaUsage('wikidata');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const searchRes = await fetch(
      `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(`${name} ${city}`.trim())}&language=en&format=json&limit=2`,
      { signal: controller.signal, headers: { 'User-Agent': 'LeadAtlasZero/1.0' } }
    );
    clearTimeout(timer);
    if (!searchRes.ok) return null;
    const searchJson = (await searchRes.json()) as {
      search?: Array<{ id?: string; label?: string; description?: string }>;
    };
    const first = searchJson.search?.[0];
    if (!first?.id) return null;

    const entityRes = await fetch(
      `https://www.wikidata.org/wiki/Special:EntityData/${first.id}.json`,
      { headers: { 'User-Agent': 'LeadAtlasZero/1.0' } }
    );
    if (!entityRes.ok) return null;
    const entityJson = (await entityRes.json()) as {
      entities?: Record<string, { claims?: { P856?: Array<{ mainsnak?: { datavalue?: { value?: string } } }> } }>;
    };
    const url = entityJson.entities?.[first.id]?.claims?.P856?.[0]?.mainsnak?.datavalue?.value;
    if (typeof url === 'string' && !DIRECTORY_OR_SOCIAL_SKIP.test(url) && !isWebmailOrIspDomain(url)) {
      return probeReachableWebsite(url, true);
    }
    return null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

interface ParsedSearchResult {
  url: string;
  title: string;
  content: string;
}

function parseSearxHtmlResults(html: string): ParsedSearchResult[] {
  const $ = cheerio.load(html);
  const results: ParsedSearchResult[] = [];
  $('article.result').each((_, el) => {
    const anchor = $(el).find('h3 a, a.url_header').first();
    const href = anchor.attr('href') || '';
    if (!href.startsWith('http')) return;
    const title = $(el).find('h3').text().trim() || anchor.text().trim();
    const content = $(el).find('p.content').text().trim();
    results.push({ url: href, title, content });
  });
  return results;
}

function decodeDuckDuckGoHref(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const u = new URL(trimmed);
      if (u.hostname.endsWith('duckduckgo.com') && u.pathname.startsWith('/l/')) {
        const target = u.searchParams.get('uddg');
        if (target && /^https?:\/\//i.test(target)) return target;
      }
    } catch {
      return trimmed;
    }
    return trimmed;
  }
  if (trimmed.startsWith('//')) {
    return decodeDuckDuckGoHref(`https:${trimmed}`);
  }
  if (trimmed.startsWith('/l/?')) {
    try {
      const u = new URL(`https://html.duckduckgo.com${trimmed}`);
      const target = u.searchParams.get('uddg');
      if (target && /^https?:\/\//i.test(target)) return target;
    } catch {
      return '';
    }
  }
  return '';
}

function parseDuckDuckGoHtmlResults(html: string): ParsedSearchResult[] {
  const $ = cheerio.load(html);
  const results: ParsedSearchResult[] = [];
  $('.result, .web-result').each((_, el) => {
    const anchor = $(el).find('a.result__a, a.result__url').first();
    const href = decodeDuckDuckGoHref(anchor.attr('href') || '');
    if (!href) return;
    const title = $(el).find('a.result__a').text().trim() || anchor.text().trim();
    const content = $(el).find('.result__snippet').text().trim();
    results.push({ url: href, title, content });
  });
  return results;
}

function parseDuckDuckGoLiteResults(html: string): ParsedSearchResult[] {
  const $ = cheerio.load(html);
  const results: ParsedSearchResult[] = [];
  $('a.result-link').each((_, el) => {
    const href = decodeDuckDuckGoHref($(el).attr('href') || '');
    if (!href) return;
    const title = $(el).text().trim();
    const row = $(el).closest('tr');
    const snippet = row.next('tr').find('.result-snippet').text().trim();
    results.push({ url: href, title, content: snippet });
  });
  return results;
}

function extractPhoneTailDigits(phone?: string): string {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (digits.length < 6) return '';
  return digits.slice(-7);
}

function scoreSearchCandidate(
  item: ParsedSearchResult,
  nameTokens: string[],
  cityToken: string,
  strictMode = false,
  emailDomainHint = ''
): number {
  const rawUrl = sanitizeText(item.url || '', 320);
  if (!rawUrl || DIRECTORY_OR_SOCIAL_SKIP.test(rawUrl) || isWebmailOrIspDomain(rawUrl)) return -1;

  const domain = normalizeDomain(rawUrl);
  const lowerUrl = normalizeForMatch(rawUrl);
  const lowerTitle = normalizeForMatch(sanitizeText(item.title || '', 180));
  const lowerContent = normalizeForMatch(sanitizeText(item.content || '', 260));

  const domainTokenMatches = nameTokens.filter((tok) => domain.includes(tok) || lowerUrl.includes(tok)).length;
  const titleTokenMatches = nameTokens.filter((tok) => lowerTitle.includes(tok)).length;
  const contentTokenMatches = nameTokens.filter((tok) => lowerContent.includes(tok)).length;
  const cityMatched =
    cityToken.length >= 3 &&
    (lowerTitle.includes(cityToken) || lowerContent.includes(cityToken) || lowerUrl.includes(cityToken));

  const genericListicleTitle = /^(i\s+\d+\s+migliori|le\s+\d+\s+migliori|migliori\s+|top\s+\d+|elenco\s+)/i.test(
    lowerTitle
  );
  if (genericListicleTitle && domainTokenMatches === 0) return -1;

  try {
    const urlPath = new URL(rawUrl).pathname.toLowerCase();
    const isAggregatorListingPath =
      /^\/(restaurants?|ristoranti|pizzeri[ae]|alberghi|hotels?|bed-and-breakfast|aziend[ae]|impres[ae]|attivita|negozi|professionisti|schede?|listing|places?|directory|cerca|search|locale?|companies|business)\b/i.test(
        urlPath
      ) || /\/(menu|recensioni|reviews)\/?$/i.test(urlPath);
    if (isAggregatorListingPath && domainTokenMatches === 0) return -1;
  } catch {
    // ignore URL parse error
  }

  const passes = strictMode
    ? domainTokenMatches >= 1 ||
      titleTokenMatches >= Math.min(2, nameTokens.length) ||
      (titleTokenMatches >= 1 && cityMatched) ||
      (contentTokenMatches >= Math.min(2, nameTokens.length) && cityMatched)
    : domainTokenMatches >= 1 ||
      titleTokenMatches >= Math.min(2, nameTokens.length) ||
      (titleTokenMatches >= 1 && cityMatched) ||
      (domainTokenMatches >= 1 && cityMatched);

  if (!passes) return -1;

  let score = domainTokenMatches * 30 + titleTokenMatches * 14 + contentTokenMatches * 6;
  if (cityMatched) score += 18;
  if (emailDomainHint && domain === emailDomainHint) score += 60;
  try {
    const pathname = new URL(rawUrl).pathname;
    if (pathname === '/' || pathname.length <= 5) score += 8;
  } catch {
    // ignore
  }
  return score;
}

async function pickBestVerifiedResult(
  items: ParsedSearchResult[],
  nameTokens: string[],
  cityToken: string,
  methodLabel: string,
  strictMode = false,
  hints?: { phone?: string; email?: string }
): Promise<{ url: string; method: string } | null> {
  const emailDomainHint = hints?.email ? normalizeDomain(extractCustomDomainUrlFromEmail(hints.email)) : '';
  const phoneTail = extractPhoneTailDigits(hints?.phone);

  const ranked = items
    .slice(0, 12)
    .map((item) => ({
      item,
      rankScore: scoreSearchCandidate(item, nameTokens, cityToken, strictMode, emailDomainHint),
    }))
    .filter((entry) => entry.rankScore > 0)
    .sort((a, b) => b.rankScore - a.rankScore);

  for (const { item } of ranked.slice(0, 6)) {
    const probed = await probeReachableWebsiteWithMeta(item.url, 5500, true);
    if (!probed) continue;

    const probedDomain = normalizeDomain(probed.url);
    if (emailDomainHint && probedDomain === emailDomainHint) {
      return { url: probed.url, method: methodLabel };
    }

    const pageDigits = probed.textSample.replace(/\D+/g, '');
    if (phoneTail && pageDigits.includes(phoneTail)) {
      return { url: probed.url, method: `${methodLabel} + Telefono Verificato` };
    }

    const pageText = normalizeForMatch(`${probed.title} ${probed.textSample}`);
    const pageMatchesToken =
      nameTokens.some((t) => pageText.includes(t)) ||
      nameTokens.some((t) => probedDomain.includes(t));
    if (pageMatchesToken || !probed.textSample) {
      return { url: probed.url, method: methodLabel };
    }
  }
  return null;
}

function getCountryPreferredTlds(country: string): string[] {
  const c = normalizeForMatch(country);
  if (c.includes('ital')) return ['it', 'com'];
  if (c.includes('svizz') || c.includes('switz') || c.includes('schweiz')) return ['ch', 'com'];
  if (c.includes('german') || c.includes('deutsch')) return ['de', 'com'];
  if (c.includes('fran')) return ['fr', 'com'];
  if (c.includes('spagn') || c.includes('spain') || c.includes('espan')) return ['es', 'com'];
  if (c.includes('portog') || c.includes('portug')) return ['pt', 'com'];
  if (c.includes('austr')) return ['at', 'com'];
  if (c.includes('regno unito') || c.includes('united kingdom') || c.includes('uk')) return ['co.uk', 'uk', 'com'];
  if (c.includes('paesi bassi') || c.includes('netherland')) return ['nl', 'com'];
  if (c.includes('belg')) return ['be', 'com'];
  return ['com'];
}

function buildBrandSlugCandidates(name: string, country: string): string[] {
  const cleaned = normalizeForMatch(name)
    .replace(/\b(s\.?r\.?l\.?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?|llc|ltd|inc|gmbh|sarl|sl|bv|ag|sa)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const compact = words.join('');
  const hyphenated = words.join('-');
  const slugs = new Set<string>();
  if (compact.length >= 5 && compact.length <= 28) slugs.add(compact);
  if (words.length >= 2 && words.length <= 4 && hyphenated.length >= 6 && hyphenated.length <= 32) {
    slugs.add(hyphenated);
  }
  if (slugs.size === 0) return [];

  const tlds = getCountryPreferredTlds(country);
  const candidates: string[] = [];
  for (const slug of slugs) {
    for (const tld of tlds) {
      candidates.push(`https://${slug}.${tld}`);
    }
  }
  return candidates.slice(0, 4);
}

async function raceFirstNonNull<T>(promises: Array<Promise<T | null>>): Promise<T | null> {
  if (promises.length === 0) return null;
  return new Promise((resolve) => {
    let settledCount = 0;
    let resolved = false;
    for (const p of promises) {
      Promise.resolve(p)
        .then((val) => {
          if (!resolved && val !== null) {
            resolved = true;
            resolve(val);
            return;
          }
          settledCount += 1;
          if (!resolved && settledCount >= promises.length) {
            resolve(null);
          }
        })
        .catch(() => {
          settledCount += 1;
          if (!resolved && settledCount >= promises.length) {
            resolve(null);
          }
        });
    }
  });
}

function cleanNameForSearch(name: string): string {
  return name
    .replace(/\b(s\.?r\.?l\.?s?\.?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?|llc|ltd|inc|gmbh|sarl)\b/gi, ' ')
    .replace(/\s*-\s*(reception|ufficio|sede|office)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function verifyWebsiteViaPublicSearch(params: {
  name: string;
  city: string;
  country: string;
  phone?: string;
  email?: string;
  address?: string;
  preferDuckDuckGo?: boolean;
}): Promise<{ url: string; method: string } | null> {
  const nameTokens = getAllSignificantTokens(params.name);
  if (nameTokens.length === 0) return null;
  const cityToken = normalizeForMatch(params.city || '');
  const cleanName = cleanNameForSearch(params.name) || params.name;
  const query = `${cleanName} ${params.city}`.trim();
  const quotedQuery = `"${cleanName}" ${params.city}`.trim();
  const ddgLocale = getDdgLocale(params.country || '');
  const hints = { phone: params.phone, email: params.email };

  // Engine 1: Google Custom Search JSON API (hard stopped at 90/100 free daily quota in Zero-Cost Guard)
  const tryGoogleCustomSearch = async (): Promise<{ url: string; method: string } | null> => {
    if (Date.now() < googleCseBlockedUntil) return null;
    const cseQuota = assertQuotaAvailable('google_cse_free');
    if (!cseQuota.allowed) return null;

    const apiKey = (process.env.GOOGLE_CSE_API_KEY || '').trim();
    const cx = (process.env.GOOGLE_CSE_CX || '').trim();
    if (!apiKey || !cx) return null;

    recordQuotaUsage('google_cse_free');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    try {
      const endpoint = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(apiKey)}&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(query)}&num=6`;
      const res = await fetch(endpoint, {
        signal: controller.signal,
        headers: { 'User-Agent': 'LeadAtlasZero/1.0' },
      });
      if (res.status === 429 || res.status === 403) {
        googleCseBlockedUntil = Date.now() + 6 * 60 * 60 * 1000;
        logOperation(
          'GOOGLE_CSE_STOP',
          `Google Custom Search ha restituito HTTP ${res.status}: sospeso per sicurezza, prosecuzione automatica sui motori gratuiti a 0 €.`
        );
        return null;
      }
      if (!res.ok) return null;
      const json = (await res.json()) as {
        items?: Array<{ link?: string; title?: string; snippet?: string }>;
      };
      const items: ParsedSearchResult[] = (json.items || []).map((it) => ({
        url: it.link || '',
        title: it.title || '',
        content: it.snippet || '',
      }));
      return await pickBestVerifiedResult(items, nameTokens, cityToken, 'Google Custom Search (Gratuito)', false, hints);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Engine 2A: DuckDuckGo Instant Answer API (OfficialWebsite field)
  const tryDuckDuckGoInstant = async (): Promise<{ url: string; method: string } | null> => {
    const ddgQuota = assertQuotaAvailable('duckduckgo');
    if (!ddgQuota.allowed) return null;
    recordQuotaUsage('duckduckgo');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3800);
    try {
      const res = await fetch(
        `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
        { signal: controller.signal, headers: { 'User-Agent': 'LeadAtlasZero/1.0' } }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { OfficialWebsite?: string };
      if (json.OfficialWebsite && !DIRECTORY_OR_SOCIAL_SKIP.test(json.OfficialWebsite) && !isWebmailOrIspDomain(json.OfficialWebsite)) {
        const verified = await probeReachableWebsite(json.OfficialWebsite, true);
        if (verified) return { url: verified, method: 'DuckDuckGo Official' };
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Engine 2B: DuckDuckGo Free Web Search (HTML + Lite fallback, polite rate-limited queue so DDG stays 200 OK)
  const fetchDdgSerp = async (endpoint: 'html' | 'lite', searchQuery: string): Promise<ParsedSearchResult[] | 'blocked'> => {
    const ddgQuota = assertQuotaAvailable('duckduckgo');
    if (!ddgQuota.allowed) return [];
    recordQuotaUsage('duckduckgo');

    return scheduleDuckDuckGoCall(950, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      const url =
        endpoint === 'html'
          ? `https://html.duckduckgo.com/html/?q=${encodeURIComponent(searchQuery)}&kl=${encodeURIComponent(ddgLocale)}`
          : `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(searchQuery)}&kl=${encodeURIComponent(ddgLocale)}`;
      try {
        const res = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; LeadAtlasZero/1.0)',
            Accept: 'text/html',
            'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
          },
        });
        if (res.status === 403 || res.status === 429 || res.status === 202) {
          return 'blocked';
        }
        if (!res.ok) return [];
        const html = await res.text();
        return endpoint === 'html' ? parseDuckDuckGoHtmlResults(html) : parseDuckDuckGoLiteResults(html);
      } catch {
        return [];
      } finally {
        clearTimeout(timer);
      }
    });
  };

  const tryDuckDuckGoWebFree = async (): Promise<{ url: string; method: string } | null> => {
    if (Date.now() < ddgHtmlBlockedUntil) return null;

    // 1. Primary DuckDuckGo HTML query
    let items = await fetchDdgSerp('html', query);
    if (items === 'blocked' || (Array.isArray(items) && items.length === 0)) {
      // Fallback to DuckDuckGo Lite
      items = await fetchDdgSerp('lite', query);
    }
    if (items === 'blocked') {
      ddgHtmlBlockedUntil = Date.now() + 45 * 1000;
      return null;
    }

    if (items.length > 0) {
      const hit = await pickBestVerifiedResult(items, nameTokens, cityToken, 'DuckDuckGo Free Search', true, hints);
      if (hit) return hit;
    }

    // 2. Targeted second query excluding big directories/socials when initial results were only portals
    const excludeQuery = `${quotedQuery} -tripadvisor -facebook -booking -paginegialle -instagram`.trim();
    const retryItems = await fetchDdgSerp('lite', excludeQuery);
    if (retryItems === 'blocked') {
      ddgHtmlBlockedUntil = Date.now() + 45 * 1000;
      return null;
    }
    if (retryItems.length > 0) {
      const hit = await pickBestVerifiedResult(retryItems, nameTokens, cityToken, 'DuckDuckGo Lite Deep', true, hints);
      if (hit) return hit;
    }

    return null;
  };

  // Engine 2C: Bing Web Search HTML (with ck/a URL decoding)
  const tryBingWebSearch = async (): Promise<{ url: string; method: string } | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4800);
    try {
      const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
        },
      });
      if (!res.ok) return null;
      const html = await res.text();
      const $ = cheerio.load(html);
      const parsedItems: ParsedSearchResult[] = [];
      $('li.b_algo').each((_, el) => {
        const a = $(el).find('h2 a').first();
        const rawHref = a.attr('href') || '';
        const cite = $(el).find('cite').first().text().trim();
        let resolvedUrl = rawHref;
        try {
          const u = new URL(rawHref);
          if (u.hostname.endsWith('bing.com') && u.pathname.startsWith('/ck/a')) {
            const enc = u.searchParams.get('u') || '';
            if (enc.startsWith('a1')) {
              const b64 = enc.slice(2).replace(/-/g, '+').replace(/_/g, '/');
              const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
              const dec = Buffer.from(padded, 'base64').toString('utf8');
              if (dec.startsWith('http')) resolvedUrl = dec;
            }
          }
        } catch {
          // fallback below
        }
        if (resolvedUrl.includes('bing.com/ck/a') && cite) {
          const cleanCite = cite.split(/[›\s]/)[0].trim();
          if (/^https?:\/\//i.test(cleanCite)) resolvedUrl = cleanCite;
          else if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(cleanCite)) resolvedUrl = `https://${cleanCite}`;
        }
        if (!resolvedUrl.startsWith('http')) return;
        parsedItems.push({
          url: resolvedUrl,
          title: a.text().trim(),
          content: $(el).find('.b_caption p').text().trim(),
        });
      });
      if (parsedItems.length === 0) return null;
      return await pickBestVerifiedResult(parsedItems, nameTokens, cityToken, 'Bing Web Search (0 €)', true, hints);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Engine 3: SearXNG Public Metasearch Pool (Google/Bing/Brave/DuckDuckGo engines)
  const trySearxInstance = async (base: string, q: string): Promise<{ url: string; method: string } | null> => {
    const check = await validatePublicHttpUrl(base);
    if (!check.ok || !check.url) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4800);
    try {
      const searchUrl = `${check.url.origin}/search?q=${encodeURIComponent(q)}`;
      const res = await fetch(searchUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'LeadAtlasZero/1.0',
          Accept: 'text/html,application/json;q=0.9',
        },
      });
      if (!res.ok) return null;

      const ct = res.headers.get('content-type') || '';
      let parsedItems: ParsedSearchResult[] = [];
      if (ct.includes('application/json')) {
        const json = (await res.json()) as {
          results?: Array<{ url?: string; title?: string; content?: string }>;
        };
        parsedItems = (json.results || []).map((r) => ({
          url: r.url || '',
          title: r.title || '',
          content: r.content || '',
        }));
      } else if (ct.includes('text/html')) {
        const html = await res.text();
        parsedItems = parseSearxHtmlResults(html);
      }

      if (parsedItems.length === 0) return null;
      return await pickBestVerifiedResult(
        parsedItems,
        nameTokens,
        cityToken,
        `Ricerca Web Pubblica (${check.url.hostname})`,
        true,
        hints
      );
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Engine 4: Brand Slug Domain Probe with strict HTTP 200 + page-content verification (0 EUR)
  const tryBrandSlugProbe = async (): Promise<{ url: string; method: string } | null> => {
    const candidates = buildBrandSlugCandidates(params.name, params.country);
    if (candidates.length === 0) return null;
    const phoneTail = extractPhoneTailDigits(params.phone);
    for (const url of candidates) {
      const meta = await probeReachableWebsiteWithMeta(url, 3500, false);
      if (!meta) continue;
      const pageDigits = meta.textSample.replace(/\D+/g, '');
      if (phoneTail && pageDigits.includes(phoneTail)) {
        return { url: meta.url, method: 'Verifica Dominio Diretto + Telefono (0 €)' };
      }
      const normalizedPage = normalizeForMatch(`${meta.title} ${meta.textSample}`);
      const tokenHits = nameTokens.filter((t) => normalizedPage.includes(t)).length;
      const cityMatched = cityToken.length >= 3 && normalizedPage.includes(cityToken);
      if (tokenHits >= Math.min(2, nameTokens.length) || (tokenHits >= 1 && cityMatched)) {
        return { url: meta.url, method: 'Verifica Dominio Diretto (0 €)' };
      }
    }
    return null;
  };

  if (params.preferDuckDuckGo) {
    // Dedicated DuckDuckGo-first path: try DDG Instant + DDG Free Web (HTML + Lite) directly first,
    // and only fall back to Brand Slug / Bing / SearXNG if DDG finds nothing.
    const ddgDirect = await raceFirstNonNull([tryDuckDuckGoInstant(), tryDuckDuckGoWebFree()]);
    if (ddgDirect) return ddgDirect;
  }

  // Run Google CSE (if configured & below 90/day) in priority parallel race alongside 0 EUR web engines
  const racers: Array<Promise<{ url: string; method: string } | null>> = params.preferDuckDuckGo
    ? [tryBingWebSearch(), tryBrandSlugProbe()]
    : [tryGoogleCustomSearch(), tryDuckDuckGoInstant(), tryDuckDuckGoWebFree(), tryBingWebSearch(), tryBrandSlugProbe()];

  const searxQuota = assertQuotaAvailable('searxng_public');
  if (searxQuota.allowed) {
    const instances = await getSearxHealthyInstances();
    if (instances.length > 0) {
      recordQuotaUsage('searxng_public');
      const startIdx = searxRotationCursor % instances.length;
      searxRotationCursor = (searxRotationCursor + 1) % instances.length;
      for (let offset = 0; offset < Math.min(2, instances.length); offset++) {
        const base = instances[(startIdx + offset) % instances.length];
        racers.push(trySearxInstance(base, offset === 0 ? query : quotedQuery));
      }
    }
  }

  const found = await raceFirstNonNull(racers);
  if (found) return found;

  // Fallback: Wikidata entity P856 Official Website
  const wdUrl = await lookupWikidataOfficialWebsiteByName(params.name, params.city);
  if (wdUrl) {
    return { url: wdUrl, method: 'Wikidata Official Website' };
  }
  return null;
}

export async function discoverMissingWebsiteZeroCost(params: {
  name: string;
  city: string;
  country: string;
  email?: string;
  phone?: string;
  address?: string;
  tryPublicSearch?: boolean;
  preferDuckDuckGo?: boolean;
}): Promise<{ url: string; method: string } | null> {
  // Fast & highly accurate 0 EUR check: if company has a custom non-webmail email (@azienda.it), probe https://azienda.it
  if (params.email) {
    const candidateFromEmail = extractCustomDomainUrlFromEmail(params.email);
    if (candidateFromEmail) {
      const verified = await probeReachableWebsite(candidateFromEmail, true);
      if (verified) {
        return { url: verified, method: 'Dominio da email aziendale' };
      }
    }
  }

  if (params.tryPublicSearch) {
    return verifyWebsiteViaPublicSearch({
      name: params.name,
      city: params.city,
      country: params.country,
      phone: params.phone,
      email: params.email,
      address: params.address,
      preferDuckDuckGo: params.preferDuckDuckGo,
    });
  }

  return null;
}

export interface ComprehensiveWebsiteCheckResult {
  action: 'discovered' | 'confirmed_none' | 'verified_existing' | 'replaced_existing' | 'broken_existing';
  url?: string;
  method?: string;
}

export async function verifyBusinessWebsiteComprehensive(params: {
  name: string;
  city: string;
  country: string;
  email?: string;
  phone?: string;
  address?: string;
  existingWebsiteUrl?: string;
  preferDuckDuckGo?: boolean;
}): Promise<ComprehensiveWebsiteCheckResult> {
  const existing = (params.existingWebsiteUrl || '').trim();

  // Case 1: No website recorded, or saved URL is actually a directory/social portal
  if (!existing || isDirectoryOrSocialUrl(existing) || isWebmailOrIspDomain(existing)) {
    const discovered = await discoverMissingWebsiteZeroCost({
      name: params.name,
      city: params.city,
      country: params.country,
      email: params.email,
      phone: params.phone,
      address: params.address,
      tryPublicSearch: true,
      preferDuckDuckGo: params.preferDuckDuckGo,
    });
    if (discovered) {
      return {
        action: existing ? 'replaced_existing' : 'discovered',
        url: discovered.url,
        method: discovered.method,
      };
    }
    return { action: 'confirmed_none' };
  }

  // Case 2: Existing website URL saved -> check if reachable and not parked (allow WAF/Cloudflare)
  const existingProbe = await probeReachableWebsiteWithMeta(existing, 5500, true);
  if (existingProbe) {
    return {
      action: 'verified_existing',
      url: existingProbe.url,
      method: 'Verifica HTTP diretta',
    };
  }

  // Case 3: Existing URL failed/parked -> search DuckDuckGo & free public web to see if company has an updated real website
  const replacement = await discoverMissingWebsiteZeroCost({
    name: params.name,
    city: params.city,
    country: params.country,
    email: params.email,
    phone: params.phone,
    address: params.address,
    tryPublicSearch: true,
    preferDuckDuckGo: params.preferDuckDuckGo,
  });
  if (replacement && normalizeDomain(replacement.url) !== normalizeDomain(existing)) {
    return {
      action: 'replaced_existing',
      url: replacement.url,
      method: replacement.method,
    };
  }

  return { action: 'broken_existing', url: existing };
}
