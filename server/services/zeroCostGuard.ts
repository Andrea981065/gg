import { db, getSetting, logOperation, setSetting } from '../db.ts';
import { getConfiguredPoolDailyCapacity, getConfiguredSmtpPool } from './smtpPool.ts';
import type { ZeroCostServiceQuota } from '../../src/types.ts';

interface ServiceSpec {
  service_id: string;
  name: string;
  provider: string;
  category: string;
  cost_eur: number;
  requires_credit_card: boolean;
  requires_api_key?: boolean;
  env_key?: string;
  prohibited: boolean;
  daily_limit: number;
  monthly_limit: number;
  terms_note: string;
}

export const SERVICE_REGISTRY: ServiceSpec[] = [
  {
    service_id: 'nominatim',
    name: 'OpenStreetMap Nominatim Geocoding',
    provider: 'OpenStreetMap Foundation',
    category: 'Mappe & Geocodifica',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 2000,
    monthly_limit: 40000,
    terms_note: 'Gratuito ODbL. Limite policy: max 1 richiesta/sec con User-Agent identificativo.',
  },
  {
    service_id: 'overpass',
    name: 'OpenStreetMap Overpass (Mirror Paralleli)',
    provider: 'OSM / Kumi / Mail.ru Mirrors',
    category: 'Database Aziende Open Data',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 400,
    monthly_limit: 8000,
    terms_note: 'Gratuito open data senza carta di credito. Race/fallback automatico su 3 mirror pubblici.',
  },
  {
    service_id: 'photon',
    name: 'Photon Geocoder & POI Search',
    provider: 'Komoot / OpenStreetMap',
    category: 'Ricerca Geografica Parallela',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 1000,
    monthly_limit: 25000,
    terms_note: 'Gratuito senza chiave né carta; indice veloce complementare con filtro bbox e osm_tag.',
  },
  {
    service_id: 'wikidata',
    name: 'Wikidata Open Entity Lookup',
    provider: 'Wikimedia Foundation',
    category: 'Arricchimento Dati Pubblici',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 1000,
    monthly_limit: 20000,
    terms_note: 'CC0 Public Domain, gratuito senza registrazione né chiavi.',
  },
  {
    service_id: 'wikidata_sparql',
    name: 'Wikidata SPARQL Geo-Query',
    provider: 'Wikimedia Foundation',
    category: 'Knowledge Graph Imprese',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 400,
    monthly_limit: 8000,
    terms_note: 'Endpoint SPARQL pubblico gratuito (CC0) per aziende con sito ufficiale, telefono e social.',
  },
  {
    service_id: 'wikipedia_geosearch',
    name: 'Wikipedia Geosearch & External Links',
    provider: 'Wikimedia Foundation',
    category: 'Entità Locali Verificate',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 800,
    monthly_limit: 15000,
    terms_note: 'MediaWiki API pubblica gratuita senza chiavi per hotel, attività storiche e istituzioni locali.',
  },
  {
    service_id: 'duckduckgo',
    name: 'DuckDuckGo Public Instant Discovery',
    provider: 'DuckDuckGo',
    category: 'Verifica Presenza Web',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 2000,
    monthly_limit: 40000,
    terms_note: 'Solo consultazione pubblica rispettosa dei limiti; sospensione automatica su rate-limit.',
  },
  {
    service_id: 'searxng_public',
    name: 'SearXNG Public JSON Metasearch Pool',
    provider: 'Istanze Pubbliche searx.space',
    category: 'Motori Web Paralleli',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 4000,
    monthly_limit: 80000,
    terms_note: 'Seleziona e ruota automaticamente fino a 20 istanze pubbliche sane con formato JSON abilitato, senza aggirare protezioni.',
  },
  {
    service_id: 'google_cse_free',
    name: 'Google Custom Search API (Stop Prudenziale 90/g)',
    provider: 'Google Programmable Search',
    category: 'Verifica Siti Web su Google (0 €)',
    cost_eur: 0,
    requires_credit_card: false,
    requires_api_key: true,
    env_key: 'GOOGLE_CSE_API_KEY',
    prohibited: false,
    daily_limit: 90,
    monthly_limit: 2700,
    terms_note: 'Richiede GOOGLE_CSE_API_KEY e GOOGLE_CSE_CX lato server. Stop rigido a 90/100 query al giorno prima del limite gratuito, con fallback automatico ai motori 0 €.',
  },
  {
    service_id: 'dns_mx_validator',
    name: 'Verifica Contatti DNS MX & Prefissi (0 €)',
    provider: 'Node DNS Resolver / RFC 5321',
    category: 'Validazione Email & Telefoni (0 €)',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 100000,
    monthly_limit: 3000000,
    terms_note: 'Controllo gratuito sintassi, filtro domini fittizi/temporanei, record DNS MX reali (cache TTL) e validazione formato/prefissi telefonici internazionali.',
  },
  {
    service_id: 'foursquare_pro',
    name: 'Foursquare Places API (Solo Pro Free Tier)',
    provider: 'Foursquare',
    category: 'Directory Free-Tier Opzionale',
    cost_eur: 0,
    requires_credit_card: false,
    requires_api_key: true,
    env_key: 'FOURSQUARE_API_KEY',
    prohibited: false,
    daily_limit: 20,
    monthly_limit: 400,
    terms_note: 'Richiede FOURSQUARE_API_KEY lato server. Bloccati endpoint Premium; tetto rigido 400/mese (<500 free Pro).',
  },
  {
    service_id: 'geoapify_free',
    name: 'Geoapify Places API (Piano Gratuito)',
    provider: 'Geoapify',
    category: 'Directory Free-Tier Opzionale',
    cost_eur: 0,
    requires_credit_card: false,
    requires_api_key: true,
    env_key: 'GEOAPIFY_API_KEY',
    prohibited: false,
    daily_limit: 1500,
    monthly_limit: 40000,
    terms_note: 'Richiede GEOAPIFY_API_KEY lato server. Tetto rigido 1.500/giorno sotto il limite gratuito (3.000/giorno, no carta).',
  },
  {
    service_id: 'bbb_directory',
    name: 'Better Business Bureau (BBB · USA/CA/MX)',
    provider: 'Better Business Bureau',
    category: 'Directory Aziende Nord America (0 €)',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 1200,
    monthly_limit: 30000,
    terms_note: 'Consultazione JSON pubblica gratuita per USA, Canada e Messico con telefoni, indirizzi e categorie verificate.',
  },
  {
    service_id: 'http_analyzer',
    name: 'Analizzatore HTTP & DOM Locale (Cheerio)',
    provider: 'Motore Interno Locale',
    category: 'Audit Siti & Contatti Pubblici',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 100000,
    monthly_limit: 2000000,
    terms_note: 'Esecuzione locale sul server senza API terze. Protetto da filtri IP privati.',
  },
  {
    service_id: 'smtp_free',
    name: 'Pool Multi-Mittente SMTP (0 € · Anti-Stop Gmail)',
    provider: 'Rotazione Gmail + Brevo/Mailjet Free + Custom SMTP',
    category: 'Outreach Scalabile a 0 €',
    cost_eur: 0,
    requires_credit_card: false,
    requires_api_key: true,
    env_key: 'SMTP_PASS',
    prohibited: false,
    daily_limit: 250,
    monthly_limit: 7500,
    terms_note: 'Supporta 1 o più mittenti SMTP (SMTP_HOST_1..20 o SMTP_POOL_JSON) con tetto sicuro per casella (140/g Gmail, 280/g Brevo) e failover automatico.',
  },
  {
    service_id: 'ollama_local',
    name: 'Ollama Local Open-Source LLM',
    provider: 'Ollama (Locale)',
    category: 'Intelligenza Artificiale Gratuita',
    cost_eur: 0,
    requires_credit_card: false,
    prohibited: false,
    daily_limit: 5000,
    monthly_limit: 100000,
    terms_note: 'Esecuzione 100% locale (€0). Se non attivo, fallback automatico su motore deterministico.',
  },
  {
    service_id: 'google_places_paid',
    name: 'Google Places API (Fatturazione Richiesta)',
    provider: 'Google Cloud',
    category: 'BLOCCATO — Rischio Addebiti',
    cost_eur: 0,
    requires_credit_card: true,
    prohibited: true,
    daily_limit: 0,
    monthly_limit: 0,
    terms_note: 'Bloccato preventivamente: richiede conto di fatturazione / carta di credito.',
  },
  {
    service_id: 'openai_paid',
    name: 'API LLM Commerciali a Consumo',
    provider: 'Provider a Pagamento',
    category: 'BLOCCATO — Costo per Token',
    cost_eur: 0,
    requires_credit_card: true,
    prohibited: true,
    daily_limit: 0,
    monthly_limit: 0,
    terms_note: 'Bloccato preventivamente: vietato dal vincolo assoluto 0 €.',
  },
];

function getDateKeys(): { dateKey: string; monthKey: string } {
  const now = new Date();
  const dateKey = now.toISOString().slice(0, 10);
  const monthKey = now.toISOString().slice(0, 7);
  return { dateKey, monthKey };
}

export function hasServerApiKey(serviceId: string): boolean {
  if (serviceId === 'smtp_free') {
    return getConfiguredSmtpPool().length > 0;
  }
  if (serviceId === 'google_cse_free') {
    const key = process.env.GOOGLE_CSE_API_KEY;
    const cx = process.env.GOOGLE_CSE_CX;
    return typeof key === 'string' && key.trim().length > 0 && typeof cx === 'string' && cx.trim().length > 0;
  }
  const spec = SERVICE_REGISTRY.find((s) => s.service_id === serviceId);
  if (!spec?.requires_api_key || !spec.env_key) return true;
  const val = process.env[spec.env_key];
  return typeof val === 'string' && val.trim().length > 0;
}

function getEffectiveLimits(spec: ServiceSpec): { dailyLimit: number; monthlyLimit: number } {
  if (spec.service_id === 'smtp_free') {
    const cap = getConfiguredPoolDailyCapacity();
    return { dailyLimit: cap, monthlyLimit: cap * 30 };
  }
  return { dailyLimit: spec.daily_limit, monthlyLimit: spec.monthly_limit };
}

export function isServiceEnabled(serviceId: string): boolean {
  const spec = SERVICE_REGISTRY.find((s) => s.service_id === serviceId);
  if (!spec || spec.prohibited || spec.cost_eur > 0 || spec.requires_credit_card) {
    return false;
  }
  const override = getSetting(`service_enabled_${serviceId}`, 'true');
  return override !== 'false';
}

export function setServiceEnabled(serviceId: string, enabled: boolean): boolean {
  const spec = SERVICE_REGISTRY.find((s) => s.service_id === serviceId);
  if (!spec || spec.prohibited) {
    return false;
  }
  setSetting(`service_enabled_${serviceId}`, enabled ? 'true' : 'false');
  logOperation('QUOTA_TOGGLE', `Servizio ${spec.name} ${enabled ? 'attivato' : 'sospeso'} manualmente`, serviceId);
  return true;
}

export function assertQuotaAvailable(serviceId: string): { allowed: boolean; reason?: string } {
  const spec = SERVICE_REGISTRY.find((s) => s.service_id === serviceId);
  if (!spec) {
    return { allowed: false, reason: `Servizio sconosciuto bloccato: ${serviceId}` };
  }
  if (spec.prohibited || spec.cost_eur > 0 || spec.requires_credit_card) {
    incrementBlocked(serviceId, 'Servizio a pagamento o con carta di credito bloccato dal Zero-Cost Guard');
    return { allowed: false, reason: 'Blocco preventivo: questo servizio può generare costi' };
  }
  if (spec.requires_api_key && !hasServerApiKey(serviceId)) {
    return { allowed: false, reason: `Chiave opzionale ${spec.env_key} non configurata sul server` };
  }
  if (!isServiceEnabled(serviceId)) {
    incrementBlocked(serviceId, 'Servizio disattivato dall\'utente o sospeso per limite');
    return { allowed: false, reason: `Servizio ${spec.name} attualmente sospeso` };
  }

  const { dateKey, monthKey } = getDateKeys();
  const todayRow = db
    .prepare('SELECT requests_today FROM api_quota_usage WHERE service_id = ? AND date_key = ?')
    .get(serviceId, dateKey) as { requests_today: number } | undefined;
  const monthRow = db
    .prepare('SELECT SUM(requests_today) as total FROM api_quota_usage WHERE service_id = ? AND month_key = ?')
    .get(serviceId, monthKey) as { total: number | null } | undefined;

  const todayCount = todayRow?.requests_today || 0;
  const monthCount = monthRow?.total || 0;
  const { dailyLimit, monthlyLimit } = getEffectiveLimits(spec);

  if (todayCount >= dailyLimit) {
    incrementBlocked(serviceId, `Quota giornaliera gratuita raggiunta (${todayCount}/${dailyLimit})`);
    return { allowed: false, reason: `Limite giornaliero gratuito raggiunto per ${spec.name} (${todayCount}/${dailyLimit})` };
  }
  if (monthCount >= monthlyLimit) {
    incrementBlocked(serviceId, `Quota mensile gratuita raggiunta (${monthCount}/${monthlyLimit})`);
    return { allowed: false, reason: `Limite mensile gratuito raggiunto per ${spec.name}` };
  }
  return { allowed: true };
}

export function recordQuotaUsage(serviceId: string, errorMsg = ''): void {
  const { dateKey, monthKey } = getDateKeys();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO api_quota_usage (service_id, date_key, month_key, requests_today, requests_month, blocked_count, last_request_at, last_error)
     VALUES (?, ?, ?, 1, 1, 0, ?, ?)
     ON CONFLICT(service_id, date_key) DO UPDATE SET
       requests_today = requests_today + 1,
       requests_month = requests_month + 1,
       last_request_at = excluded.last_request_at,
       last_error = excluded.last_error`
  ).run(serviceId, dateKey, monthKey, now, errorMsg);
}

export function incrementBlocked(serviceId: string, reason: string): void {
  const { dateKey, monthKey } = getDateKeys();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO api_quota_usage (service_id, date_key, month_key, requests_today, requests_month, blocked_count, last_request_at, last_error)
     VALUES (?, ?, ?, 0, 0, 1, ?, ?)
     ON CONFLICT(service_id, date_key) DO UPDATE SET
       blocked_count = blocked_count + 1,
       last_request_at = excluded.last_request_at,
       last_error = excluded.last_error`
  ).run(serviceId, dateKey, monthKey, now, reason);
  logOperation('ZERO_COST_BLOCK', `${serviceId}: ${reason}`, serviceId);
}

export function getZeroCostMonitorData(): ZeroCostServiceQuota[] {
  const { dateKey, monthKey } = getDateKeys();
  return SERVICE_REGISTRY.map((spec) => {
    const todayRow = db
      .prepare('SELECT requests_today, blocked_count, last_request_at, last_error FROM api_quota_usage WHERE service_id = ? AND date_key = ?')
      .get(spec.service_id, dateKey) as
      | { requests_today: number; blocked_count: number; last_request_at: string; last_error: string }
      | undefined;
    const monthRow = db
      .prepare('SELECT SUM(requests_today) as total, SUM(blocked_count) as blocked_total FROM api_quota_usage WHERE service_id = ? AND month_key = ?')
      .get(spec.service_id, monthKey) as { total: number | null; blocked_total: number | null } | undefined;

    const { dailyLimit, monthlyLimit } = getEffectiveLimits(spec);
    return {
      service_id: spec.service_id,
      name: spec.name,
      provider: spec.provider,
      category: spec.category,
      cost_eur: spec.cost_eur,
      requires_credit_card: spec.requires_credit_card,
      requires_api_key: Boolean(spec.requires_api_key),
      has_api_key: hasServerApiKey(spec.service_id),
      enabled: spec.prohibited ? false : isServiceEnabled(spec.service_id),
      prohibited: spec.prohibited,
      daily_limit: dailyLimit,
      monthly_limit: monthlyLimit,
      requests_today: todayRow?.requests_today || 0,
      requests_month: monthRow?.total || 0,
      blocked_count: monthRow?.blocked_total || todayRow?.blocked_count || 0,
      last_request_at: todayRow?.last_request_at || '',
      last_error: todayRow?.last_error || '',
      terms_note: spec.terms_note,
    };
  });
}

export function getServiceQuotaSnapshot(serviceId: string): {
  configured: boolean;
  enabled: boolean;
  requestsToday: number;
  dailyLimit: number;
  remainingToday: number;
} {
  const spec = SERVICE_REGISTRY.find((s) => s.service_id === serviceId);
  if (!spec) {
    return { configured: false, enabled: false, requestsToday: 0, dailyLimit: 0, remainingToday: 0 };
  }
  const { dateKey } = getDateKeys();
  const todayRow = db
    .prepare('SELECT requests_today FROM api_quota_usage WHERE service_id = ? AND date_key = ?')
    .get(serviceId, dateKey) as { requests_today: number } | undefined;
  const { dailyLimit } = getEffectiveLimits(spec);
  const requestsToday = Number(todayRow?.requests_today || 0);
  const configured = hasServerApiKey(serviceId);
  const enabled = isServiceEnabled(serviceId);
  return {
    configured,
    enabled,
    requestsToday,
    dailyLimit,
    remainingToday: Math.max(0, dailyLimit - requestsToday),
  };
}
