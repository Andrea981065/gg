import crypto from 'node:crypto';
import { db, logOperation } from '../db.ts';
import { normalizeDomain, sanitizeText } from './security.ts';
import { computeLeadScore, evaluateOpportunityAndPricing } from './opportunityEngine.ts';
import {
  CRM_STATUSES,
  type BackupImportResult,
  type CRMStatus,
  type PresenceCategory,
} from '../../src/types.ts';

const VALID_PRESENCE = new Set<PresenceCategory>(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
const VALID_CRM = new Set<CRMStatus>(CRM_STATUSES);
const MAX_BUSINESS_ROWS = 25000;
const MAX_RELATED_ROWS = 50000;

interface NormalizedImportBusiness {
  id: string;
  dedup_key: string;
  name: string;
  category: string;
  sector: string;
  country: string;
  region: string;
  city: string;
  postal_code: string;
  address: string;
  lat: number | null;
  lon: number | null;
  estimated_size: string;
  source: string;
  source_ref: string;
  website_url: string;
  domain: string;
  presence_category: PresenceCategory;
  website_score: number | null;
  score_breakdown_json: string;
  issues_json: string;
  opportunities_json: string;
  issues: string[];
  opportunities: string[];
  recommended_service: string;
  recommended_category: string;
  price_min_eur: number;
  price_max_eur: number;
  estimated_timeline: string;
  lead_score: number;
  lead_score_breakdown_json: string;
  email: string;
  phone: string;
  contact_form_url: string;
  facebook_url: string;
  instagram_url: string;
  linkedin_url: string;
  contact_source: string;
  contact_verified_at: string;
  crm_status: CRMStatus;
  do_not_contact: number;
  notes: string;
  ai_summary: string;
  last_analyzed_at: string;
  created_at: string;
  updated_at: string;
}

interface ExistingIndexedRow {
  id: string;
  dedup_key: string;
  name: string;
  category: string;
  sector: string;
  country: string;
  region: string;
  city: string;
  postal_code: string;
  address: string;
  lat: number | null;
  lon: number | null;
  estimated_size: string;
  source: string;
  source_ref: string;
  website_url: string;
  domain: string;
  presence_category: PresenceCategory;
  website_score: number | null;
  score_breakdown_json: string;
  issues_json: string;
  opportunities_json: string;
  recommended_service: string;
  recommended_category: string;
  price_min_eur: number;
  price_max_eur: number;
  estimated_timeline: string;
  lead_score: number;
  lead_score_breakdown_json: string;
  email: string;
  phone: string;
  contact_form_url: string;
  facebook_url: string;
  instagram_url: string;
  linkedin_url: string;
  contact_source: string;
  contact_verified_at: string;
  crm_status: CRMStatus;
  do_not_contact: number;
  notes: string;
  ai_summary: string;
  last_analyzed_at: string;
  created_at: string;
}

function unescapeCsvFormulaPrefix(raw: unknown): string {
  if (typeof raw !== 'string') return String(raw ?? '');
  // Reverse escapeCsvCell formula neutralization when cell starts with ' + [=+\-@\t\r]
  if (/^'[=+\-@\t\r]/.test(raw)) {
    return raw.slice(1);
  }
  return raw;
}

function cleanField(raw: unknown, maxLen = 500): string {
  return sanitizeText(unescapeCsvFormulaPrefix(raw), maxLen);
}

function sanitizeHttpUrl(raw: unknown, maxLen = 500): string {
  let val = cleanField(raw, maxLen);
  if (!val) return '';
  if (/^(javascript|data|vbscript|file):/i.test(val)) return '';
  if (!/^https?:\/\//i.test(val)) {
    if (val.includes('.') && !val.includes(' ')) {
      val = `https://${val}`;
    } else {
      return '';
    }
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, maxLen);
  } catch {
    return '';
  }
}

function sanitizeEmail(raw: unknown): string {
  const val = cleanField(raw, 180).toLowerCase();
  if (!val) return '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val) ? val : '';
}

function normalizeNameForDedup(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(s\.?r\.?l\.?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?|llc|ltd|inc|gmbh|sarl|sl|bv)\b/gi, '')
    .replace(/[^a-z0-9]/g, '');
}

function normalizeCityForDedup(city: string): string {
  return city
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '').slice(-9);
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function safeJsonStringifyArray(input: unknown, itemLimit = 40, strLimit = 280): { list: string[]; json: string } {
  if (!Array.isArray(input)) {
    return { list: [], json: '[]' };
  }
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (clean.length >= itemLimit) break;
    const s = cleanField(item, strLimit);
    if (s && !seen.has(s)) {
      seen.add(s);
      clean.push(s);
    }
  }
  return { list: clean, json: JSON.stringify(clean) };
}

function safeParseJsonList(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function detectCsvDelimiter(text: string): ',' | ';' {
  let commas = 0;
  let semis = 0;
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === '\n' || ch === '\r') break;
      if (ch === ',') commas++;
      if (ch === ';') semis++;
    }
  }
  return semis > commas ? ';' : ',';
}

export function parseCsvRfc4180(rawInput: string): string[][] {
  const text = rawInput.replace(/^\uFEFF/, '');
  if (!text.trim()) return [];
  const delimiter = detectCsvDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function normalizeHeaderKey(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function mapCsvRowsToRawObjects(rows: string[][]): Array<Record<string, unknown>> {
  if (rows.length < 2) return [];
  const headers = rows[0].map(normalizeHeaderKey);
  const out: Array<Record<string, unknown>> = [];

  for (let r = 1; r < rows.length && out.length < MAX_BUSINESS_ROWS; r++) {
    const vals = rows[r];
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      obj[key] = unescapeCsvFormulaPrefix(vals[c] ?? '');
    }

    const mapped: Record<string, unknown> = {
      id: obj.id_azienda ?? obj.id ?? obj.business_id ?? '',
      name: obj.nome ?? obj.name ?? obj.azienda ?? obj.company ?? obj.ragione_sociale ?? '',
      category: obj.categoria ?? obj.category ?? '',
      sector: obj.settore ?? obj.sector ?? '',
      country: obj.paese ?? obj.country ?? obj.nazione ?? '',
      region: obj.regione ?? obj.region ?? '',
      city: obj.citta ?? obj.city ?? obj.comune ?? '',
      postal_code: obj.cap ?? obj.postal_code ?? obj.zip ?? '',
      address: obj.indirizzo ?? obj.address ?? '',
      website_url: obj.sito_web ?? obj.website_url ?? obj.website ?? obj.url ?? '',
      presence_category: obj.presenza_web ?? obj.presence_category ?? '',
      website_score: obj.punteggio_sito ?? obj.website_score ?? '',
      recommended_service: obj.servizio_consigliato ?? obj.recommended_service ?? '',
      recommended_category: obj.categoria_consigliata ?? obj.recommended_category ?? '',
      price_min_eur: obj.prezzo_min_eur ?? obj.price_min_eur ?? '',
      price_max_eur: obj.prezzo_max_eur ?? obj.price_max_eur ?? '',
      lead_score: obj.lead_score ?? '',
      email: obj.email ?? obj.mail ?? '',
      phone: obj.telefono ?? obj.phone ?? obj.tel ?? '',
      facebook_url: obj.facebook ?? obj.facebook_url ?? '',
      instagram_url: obj.instagram ?? obj.instagram_url ?? '',
      linkedin_url: obj.linkedin ?? obj.linkedin_url ?? '',
      crm_status: obj.stato_crm ?? obj.crm_status ?? '',
      do_not_contact: obj.da_non_ricontattare ?? obj.do_not_contact ?? '',
      source: obj.fonti ?? obj.source ?? obj.fonte ?? 'Import CSV',
      notes: obj.note ?? obj.notes ?? '',
      lat: obj.lat ?? obj.latitude ?? null,
      lon: obj.lon ?? obj.lng ?? obj.longitude ?? null,
      created_at: obj.data_creazione ?? obj.created_at ?? '',
    };
    out.push(mapped);
  }
  return out;
}

function parseBoolFlag(val: unknown): number {
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val ? 1 : 0;
  const s = cleanField(val, 20).toLowerCase();
  return s === '1' || s === 'true' || s === 'si' || s === 'sì' || s === 'yes' ? 1 : 0;
}

function parseNullableNumber(val: unknown, min: number, max: number): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

function parseIntClamped(val: unknown, min: number, max: number, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeBusinessCandidate(raw: unknown): NormalizedImportBusiness | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  const name = cleanField(r.name, 220);
  if (!name || name.length < 2) return null;

  const nowIso = new Date().toISOString();
  const city = cleanField(r.city, 140);
  const country = cleanField(r.country, 120);
  const region = cleanField(r.region, 140);
  const postalCode = cleanField(r.postal_code, 32);
  const address = cleanField(r.address, 280);
  const category = cleanField(r.category, 140) || 'Attività locale';
  const sector = cleanField(r.sector, 140) || category;

  const websiteUrl = sanitizeHttpUrl(r.website_url, 500);
  const domain = cleanField(r.domain, 200).toLowerCase() || (websiteUrl ? normalizeDomain(websiteUrl) : '');
  const facebookUrl = sanitizeHttpUrl(r.facebook_url, 400);
  const instagramUrl = sanitizeHttpUrl(r.instagram_url, 400);
  const linkedinUrl = sanitizeHttpUrl(r.linkedin_url, 400);
  const contactFormUrl = sanitizeHttpUrl(r.contact_form_url, 400);

  const email = sanitizeEmail(r.email);
  const phone = cleanField(r.phone, 60);

  const rawPresence = cleanField(r.presence_category, 4).toUpperCase() as PresenceCategory;
  let presenceCategory: PresenceCategory = VALID_PRESENCE.has(rawPresence) ? rawPresence : 'H';
  if (!VALID_PRESENCE.has(rawPresence)) {
    if (websiteUrl) presenceCategory = 'E';
    else if (facebookUrl || instagramUrl) presenceCategory = 'B';
    else presenceCategory = 'A';
  }

  const lat = parseNullableNumber(r.lat, -90, 90);
  const lon = parseNullableNumber(r.lon, -180, 180);

  const rawWebsiteScore = parseNullableNumber(r.website_score, 0, 100);
  const websiteScore = rawWebsiteScore !== null ? Math.round(rawWebsiteScore) : null;

  const issuesParsed = safeJsonStringifyArray(r.issues);
  const oppsParsed = safeJsonStringifyArray(r.opportunities);

  let recommendedService = cleanField(r.recommended_service, 220);
  let recommendedCategory = cleanField(r.recommended_category, 60);
  let priceMin = parseIntClamped(r.price_min_eur, 0, 500000, 0);
  let priceMax = parseIntClamped(r.price_max_eur, 0, 500000, 0);
  let estimatedTimeline = cleanField(r.estimated_timeline, 120);
  let leadScore = parseIntClamped(r.lead_score, 0, 100, 0);

  let scoreBreakdownJson = '';
  if (r.score_breakdown && typeof r.score_breakdown === 'object') {
    try {
      scoreBreakdownJson = JSON.stringify(r.score_breakdown).slice(0, 12000);
    } catch {
      scoreBreakdownJson = '';
    }
  } else if (typeof r.score_breakdown_json === 'string') {
    scoreBreakdownJson = r.score_breakdown_json.slice(0, 12000);
  }

  let leadBreakdownJson = '';
  if (r.lead_score_breakdown && typeof r.lead_score_breakdown === 'object') {
    try {
      leadBreakdownJson = JSON.stringify(r.lead_score_breakdown).slice(0, 6000);
    } catch {
      leadBreakdownJson = '';
    }
  } else if (typeof r.lead_score_breakdown_json === 'string') {
    leadBreakdownJson = r.lead_score_breakdown_json.slice(0, 6000);
  }

  let issuesList = issuesParsed.list;
  let oppsList = oppsParsed.list;

  // If imported from CSV or sparse JSON without precomputed opportunities/lead score, compute cleanly
  if (oppsList.length === 0 || leadScore === 0 || !recommendedCategory) {
    const oppEval = evaluateOpportunityAndPricing({
      name,
      category,
      sector,
      country,
      city,
      presenceCategory,
      websiteScore,
      breakdown: null,
      issues: issuesList,
    });
    if (!recommendedService) recommendedService = oppEval.recommendedService;
    if (!recommendedCategory) recommendedCategory = oppEval.recommendedCategory;
    if (priceMin === 0 && priceMax === 0) {
      priceMin = oppEval.priceMinEur;
      priceMax = oppEval.priceMaxEur;
    }
    if (!estimatedTimeline) estimatedTimeline = oppEval.timeline;
    if (oppsList.length === 0) {
      oppsList = [...oppEval.suggestedFeatures];
      if (oppEval.appOpportunity?.needed) {
        oppsList.unshift(`APP/Software: ${oppEval.appOpportunity.type}`);
      }
    }

    if (leadScore === 0) {
      const scored = computeLeadScore({
        presenceCategory,
        websiteScore,
        websiteUrl,
        issues: issuesList,
        sector,
        email,
        phone,
        ownerName: cleanField(r.owner_name, 140),
        facebookUrl,
        instagramUrl,
        contactFormUrl,
        priceMaxEur: priceMax,
        address,
        city,
        country,
        appNeeded: Boolean(oppEval.appOpportunity?.needed),
        costReductionOpportunity: recommendedCategory === 'cost_reduction',
      });
      leadScore = scored.total;
      if (!leadBreakdownJson) {
        leadBreakdownJson = JSON.stringify(scored);
      }
    }
  }

  if (priceMax < priceMin) {
    priceMax = priceMin;
  }

  const rawCrm = cleanField(r.crm_status, 60) as CRMStatus;
  const crmStatus: CRMStatus = VALID_CRM.has(rawCrm) ? rawCrm : 'Nuovo lead';

  const nameNorm = normalizeNameForDedup(name);
  const cityNorm = normalizeCityForDedup(city);
  const providedDedup = cleanField(r.dedup_key, 240);
  const dedupKey =
    providedDedup ||
    `${nameNorm || 'biz'}::${cityNorm || 'global'}::${postalCode || domain || crypto.randomBytes(4).toString('hex')}`;

  const rawId = cleanField(r.id, 64);
  const id = rawId && /^[a-zA-Z0-9_-]{6,64}$/.test(rawId) ? rawId : crypto.randomUUID();

  const createdAt = cleanField(r.created_at, 40) || nowIso;
  const updatedAt = cleanField(r.updated_at, 40) || nowIso;

  return {
    id,
    dedup_key: dedupKey,
    name,
    category,
    sector,
    country,
    region,
    city,
    postal_code: postalCode,
    address,
    lat,
    lon,
    estimated_size: cleanField(r.estimated_size, 100) || 'Micro / Locale (stima)',
    source: cleanField(r.source, 250) || 'Backup Importato',
    source_ref: cleanField(r.source_ref, 200),
    website_url: websiteUrl,
    domain,
    presence_category: presenceCategory,
    website_score: websiteScore,
    score_breakdown_json: scoreBreakdownJson,
    issues: issuesList,
    opportunities: oppsList,
    issues_json: JSON.stringify(issuesList),
    opportunities_json: JSON.stringify(oppsList),
    recommended_service: recommendedService,
    recommended_category: recommendedCategory,
    price_min_eur: priceMin,
    price_max_eur: priceMax,
    estimated_timeline: estimatedTimeline,
    lead_score: leadScore,
    lead_score_breakdown_json: leadBreakdownJson,
    email,
    phone,
    contact_form_url: contactFormUrl,
    facebook_url: facebookUrl,
    instagram_url: instagramUrl,
    linkedin_url: linkedinUrl,
    contact_source: cleanField(r.contact_source, 160),
    contact_verified_at: cleanField(r.contact_verified_at, 40),
    crm_status: crmStatus,
    do_not_contact: parseBoolFlag(r.do_not_contact),
    notes: cleanField(r.notes, 2000),
    ai_summary: cleanField(r.ai_summary, 2000),
    last_analyzed_at: cleanField(r.last_analyzed_at, 40),
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

function mergeCommaSources(a: string, b: string): string {
  const parts = new Set<string>();
  for (const s of [...a.split(','), ...b.split(',')]) {
    const trimmed = s.trim();
    if (trimmed) parts.add(trimmed);
  }
  return Array.from(parts).join(', ').slice(0, 300);
}

function unionStringArrays(aJson: string, bList: string[]): string[] {
  const combined = new Set<string>(safeParseJsonList(aJson));
  for (const item of bList) {
    if (item) combined.add(item);
  }
  return Array.from(combined).slice(0, 60);
}

export interface ImportRequestPayload {
  format?: 'json' | 'csv' | 'auto';
  rawText?: string;
  data?: unknown;
}

export function importBackupPayload(payload: ImportRequestPayload): BackupImportResult {
  const reqFormat = payload.format || 'auto';
  let formatDetected: BackupImportResult['formatDetected'] = 'json_list';
  let rawBusinesses: unknown[] = [];
  let rawMessages: unknown[] = [];
  let rawProposals: unknown[] = [];
  let rawSearchJobs: unknown[] = [];

  if (payload.data !== undefined) {
    if (Array.isArray(payload.data)) {
      formatDetected = 'json_list';
      rawBusinesses = payload.data;
    } else if (payload.data && typeof payload.data === 'object') {
      const obj = payload.data as Record<string, unknown>;
      if (Array.isArray(obj.businesses)) {
        formatDetected = 'json_backup';
        rawBusinesses = obj.businesses;
        if (Array.isArray(obj.outreach_messages)) rawMessages = obj.outreach_messages;
        if (Array.isArray(obj.proposals)) rawProposals = obj.proposals;
        if (Array.isArray(obj.search_jobs)) rawSearchJobs = obj.search_jobs;
      } else if (Array.isArray(obj.leads)) {
        formatDetected = 'json_list';
        rawBusinesses = obj.leads;
      } else if (Array.isArray(obj.rows)) {
        formatDetected = 'json_list';
        rawBusinesses = obj.rows;
      } else if (Array.isArray(obj.items)) {
        formatDetected = 'json_list';
        rawBusinesses = obj.items;
      } else {
        throw new Error('Struttura JSON non riconosciuta: atteso un backup LeadAtlas o una lista di aziende.');
      }
    } else {
      throw new Error('Dati JSON non validi.');
    }
  } else if (typeof payload.rawText === 'string') {
    const trimmed = payload.rawText.replace(/^\uFEFF/, '').trim();
    if (!trimmed) {
      throw new Error('Il file caricato è vuoto.');
    }

    const looksJson = reqFormat === 'json' || (reqFormat === 'auto' && (trimmed.startsWith('{') || trimmed.startsWith('[')));
    if (looksJson) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error('File JSON non valido o corrotto.');
      }
      if (Array.isArray(parsed)) {
        formatDetected = 'json_list';
        rawBusinesses = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.businesses)) {
          formatDetected = 'json_backup';
          rawBusinesses = obj.businesses;
          if (Array.isArray(obj.outreach_messages)) rawMessages = obj.outreach_messages;
          if (Array.isArray(obj.proposals)) rawProposals = obj.proposals;
          if (Array.isArray(obj.search_jobs)) rawSearchJobs = obj.search_jobs;
        } else if (Array.isArray(obj.leads)) {
          formatDetected = 'json_list';
          rawBusinesses = obj.leads;
        } else if (Array.isArray(obj.rows)) {
          formatDetected = 'json_list';
          rawBusinesses = obj.rows;
        } else if (Array.isArray(obj.items)) {
          formatDetected = 'json_list';
          rawBusinesses = obj.items;
        } else {
          throw new Error('Struttura JSON non riconosciuta: nessuna lista aziende trovata.');
        }
      } else {
        throw new Error('Formato JSON non valido.');
      }
    } else {
      formatDetected = 'csv';
      const rows = parseCsvRfc4180(trimmed);
      if (rows.length < 2) {
        throw new Error('Il file CSV non contiene righe di dati oltre l’intestazione.');
      }
      rawBusinesses = mapCsvRowsToRawObjects(rows);
    }
  } else {
    throw new Error('Nessun file o contenuto da importare.');
  }

  if (rawBusinesses.length > MAX_BUSINESS_ROWS) {
    throw new Error(`Limite massimo superato: puoi importare fino a ${MAX_BUSINESS_ROWS} aziende per file.`);
  }

  let insertedBusinesses = 0;
  let mergedBusinesses = 0;
  let skippedInvalid = 0;
  let restoredMessages = 0;
  let restoredProposals = 0;

  const insertBusinessStmt = db.prepare(`
    INSERT INTO businesses (
      id, dedup_key, name, category, sector, country, region, city, postal_code, address,
      lat, lon, estimated_size, source, source_ref, website_url, domain, presence_category,
      website_score, score_breakdown_json, issues_json, opportunities_json,
      recommended_service, recommended_category, price_min_eur, price_max_eur, estimated_timeline,
      lead_score, lead_score_breakdown_json, email, phone, contact_form_url,
      facebook_url, instagram_url, linkedin_url, contact_source, contact_verified_at,
      crm_status, do_not_contact, notes, ai_summary, last_analyzed_at, created_at, updated_at
    ) VALUES (
      @id, @dedup_key, @name, @category, @sector, @country, @region, @city, @postal_code, @address,
      @lat, @lon, @estimated_size, @source, @source_ref, @website_url, @domain, @presence_category,
      @website_score, @score_breakdown_json, @issues_json, @opportunities_json,
      @recommended_service, @recommended_category, @price_min_eur, @price_max_eur, @estimated_timeline,
      @lead_score, @lead_score_breakdown_json, @email, @phone, @contact_form_url,
      @facebook_url, @instagram_url, @linkedin_url, @contact_source, @contact_verified_at,
      @crm_status, @do_not_contact, @notes, @ai_summary, @last_analyzed_at, @created_at, @updated_at
    )
  `);

  const updateBusinessStmt = db.prepare(`
    UPDATE businesses SET
      category = @category,
      sector = @sector,
      country = @country,
      region = @region,
      city = @city,
      postal_code = @postal_code,
      address = @address,
      lat = @lat,
      lon = @lon,
      estimated_size = @estimated_size,
      source = @source,
      source_ref = @source_ref,
      website_url = @website_url,
      domain = @domain,
      presence_category = @presence_category,
      website_score = @website_score,
      score_breakdown_json = @score_breakdown_json,
      issues_json = @issues_json,
      opportunities_json = @opportunities_json,
      recommended_service = @recommended_service,
      recommended_category = @recommended_category,
      price_min_eur = @price_min_eur,
      price_max_eur = @price_max_eur,
      estimated_timeline = @estimated_timeline,
      lead_score = @lead_score,
      lead_score_breakdown_json = @lead_score_breakdown_json,
      email = @email,
      phone = @phone,
      contact_form_url = @contact_form_url,
      facebook_url = @facebook_url,
      instagram_url = @instagram_url,
      linkedin_url = @linkedin_url,
      contact_source = @contact_source,
      contact_verified_at = @contact_verified_at,
      crm_status = @crm_status,
      do_not_contact = @do_not_contact,
      notes = @notes,
      ai_summary = @ai_summary,
      last_analyzed_at = @last_analyzed_at,
      updated_at = @updated_at
    WHERE id = @id
  `);

  const insertMessageStmt = db.prepare(`
    INSERT OR IGNORE INTO outreach_messages (
      id, business_id, channel, subject, body, language, generation_mode,
      status, gdpr_checked, human_approved, follow_up_date, reply_notes,
      error_message, created_at, sent_at
    ) VALUES (
      @id, @business_id, @channel, @subject, @body, @language, @generation_mode,
      @status, @gdpr_checked, @human_approved, @follow_up_date, @reply_notes,
      @error_message, @created_at, @sent_at
    )
  `);

  const insertProposalStmt = db.prepare(`
    INSERT OR IGNORE INTO proposals (
      id, business_id, title, executive_summary, current_situation,
      verified_issues_json, opportunities_json, proposed_solution, features_json,
      price_min_eur, price_max_eur, timeline, benefits_json, next_steps_json, created_at
    ) VALUES (
      @id, @business_id, @title, @executive_summary, @current_situation,
      @verified_issues_json, @opportunities_json, @proposed_solution, @features_json,
      @price_min_eur, @price_max_eur, @timeline, @benefits_json, @next_steps_json, @created_at
    )
  `);

  const insertJobStmt = db.prepare(`
    INSERT OR IGNORE INTO search_jobs (
      id, country, region, city, postal_code, category, target_count,
      priority_mode, status, found_count, analyzed_count, deduped_count,
      sources_log_json, error_message, created_at, updated_at
    ) VALUES (
      @id, @country, @region, @city, @postal_code, @category, @target_count,
      @priority_mode, @status, @found_count, @analyzed_count, @deduped_count,
      @sources_log_json, @error_message, @created_at, @updated_at
    )
  `);

  const runTransaction = db.transaction(() => {
    const existingRows = db.prepare('SELECT * FROM businesses').all() as ExistingIndexedRow[];
    const byId = new Map<string, ExistingIndexedRow>();
    const byDedupKey = new Map<string, ExistingIndexedRow>();
    const byDomain = new Map<string, ExistingIndexedRow>();
    const byPhone = new Map<string, ExistingIndexedRow>();
    const byNameCity = new Map<string, ExistingIndexedRow>();
    const byNameBucket = new Map<string, ExistingIndexedRow[]>();
    const idRemap = new Map<string, string>();

    const indexRow = (row: ExistingIndexedRow) => {
      byId.set(row.id, row);
      byDedupKey.set(row.dedup_key, row);
      if (row.domain) byDomain.set(row.domain.toLowerCase(), row);
      const pn = normalizePhone(row.phone || '');
      if (pn.length >= 8) byPhone.set(pn, row);
      const normName = normalizeNameForDedup(row.name);
      if (normName) {
        const nKey = `${normName}::${normalizeCityForDedup(row.city || '')}`;
        byNameCity.set(nKey, row);
        const bucket = byNameBucket.get(normName);
        if (bucket) {
          if (!bucket.some((b) => b.id === row.id)) bucket.push(row);
        } else {
          byNameBucket.set(normName, [row]);
        }
      }
    };

    for (const r of existingRows) {
      indexRow(r);
    }

    const nowIso = new Date().toISOString();

    for (const rawItem of rawBusinesses) {
      const candidate = normalizeBusinessCandidate(rawItem);
      if (!candidate) {
        skippedInvalid++;
        continue;
      }

      const nameNorm = normalizeNameForDedup(candidate.name);
      const cityNorm = normalizeCityForDedup(candidate.city);
      const phoneNorm = normalizePhone(candidate.phone);
      const nameCityKey = `${nameNorm}::${cityNorm}`;

      let existing: ExistingIndexedRow | undefined =
        byId.get(candidate.id) ||
        byDedupKey.get(candidate.dedup_key) ||
        (nameNorm && cityNorm ? byNameCity.get(nameCityKey) : undefined) ||
        (candidate.domain ? byDomain.get(candidate.domain.toLowerCase()) : undefined) ||
        (phoneNorm.length >= 8 ? byPhone.get(phoneNorm) : undefined);

      // O(1) name-bucket proximity fallback when both coordinates exist
      if (!existing && candidate.lat !== null && candidate.lon !== null && nameNorm) {
        const candidates = byNameBucket.get(nameNorm);
        if (candidates) {
          for (const r of candidates) {
            if (r.lat !== null && r.lon !== null && haversineMeters(candidate.lat, candidate.lon, r.lat, r.lon) < 85) {
              existing = r;
              break;
            }
          }
        }
      }

      if (existing) {
        idRemap.set(candidate.id, existing.id);

        const preferImportedAnalysis =
          existing.website_score === null && candidate.website_score !== null;
        const mergedIssues = unionStringArrays(existing.issues_json, candidate.issues);
        const mergedOpps = unionStringArrays(existing.opportunities_json, candidate.opportunities);

        const mergedWebsiteUrl = existing.website_url || candidate.website_url;
        const mergedDomain = existing.domain || candidate.domain;
        const mergedEmail = existing.email || candidate.email;
        const mergedPhone = existing.phone || candidate.phone;
        const mergedNotes =
          !existing.notes
            ? candidate.notes
            : candidate.notes && !existing.notes.includes(candidate.notes)
              ? `${existing.notes}\n${candidate.notes}`.slice(0, 2000)
              : existing.notes;

        const mergedCrm: CRMStatus =
          existing.crm_status !== 'Nuovo lead'
            ? existing.crm_status
            : candidate.crm_status;

        const mergedRow: ExistingIndexedRow = {
          ...existing,
          category: existing.category || candidate.category,
          sector: existing.sector || candidate.sector,
          country: existing.country || candidate.country,
          region: existing.region || candidate.region,
          city: existing.city || candidate.city,
          postal_code: existing.postal_code || candidate.postal_code,
          address: existing.address || candidate.address,
          lat: existing.lat ?? candidate.lat,
          lon: existing.lon ?? candidate.lon,
          estimated_size: existing.estimated_size || candidate.estimated_size,
          source: mergeCommaSources(existing.source, candidate.source),
          source_ref: existing.source_ref || candidate.source_ref,
          website_url: mergedWebsiteUrl,
          domain: mergedDomain,
          presence_category:
            preferImportedAnalysis || existing.presence_category === 'H'
              ? candidate.presence_category
              : existing.presence_category,
          website_score: existing.website_score ?? candidate.website_score,
          score_breakdown_json: existing.score_breakdown_json || candidate.score_breakdown_json,
          issues_json: JSON.stringify(mergedIssues),
          opportunities_json: JSON.stringify(mergedOpps),
          recommended_service: existing.recommended_service || candidate.recommended_service,
          recommended_category: existing.recommended_category || candidate.recommended_category,
          price_min_eur: Math.max(existing.price_min_eur || 0, candidate.price_min_eur),
          price_max_eur: Math.max(existing.price_max_eur || 0, candidate.price_max_eur),
          estimated_timeline: existing.estimated_timeline || candidate.estimated_timeline,
          lead_score: Math.max(existing.lead_score || 0, candidate.lead_score),
          lead_score_breakdown_json:
            existing.lead_score_breakdown_json || candidate.lead_score_breakdown_json,
          email: mergedEmail,
          phone: mergedPhone,
          contact_form_url: existing.contact_form_url || candidate.contact_form_url,
          facebook_url: existing.facebook_url || candidate.facebook_url,
          instagram_url: existing.instagram_url || candidate.instagram_url,
          linkedin_url: existing.linkedin_url || candidate.linkedin_url,
          contact_source: existing.contact_source || candidate.contact_source,
          contact_verified_at: existing.contact_verified_at || candidate.contact_verified_at,
          crm_status: mergedCrm,
          do_not_contact: existing.do_not_contact || candidate.do_not_contact ? 1 : 0,
          notes: mergedNotes,
          ai_summary: existing.ai_summary || candidate.ai_summary,
          last_analyzed_at: existing.last_analyzed_at || candidate.last_analyzed_at,
        };

        updateBusinessStmt.run({
          ...mergedRow,
          updated_at: nowIso,
        });
        indexRow(mergedRow);
        mergedBusinesses++;
      } else {
        let finalDedupKey = candidate.dedup_key;
        if (byDedupKey.has(finalDedupKey)) {
          finalDedupKey = `${finalDedupKey}::${crypto.randomBytes(3).toString('hex')}`;
        }
        let finalId = candidate.id;
        if (byId.has(finalId)) {
          finalId = crypto.randomUUID();
        }
        idRemap.set(candidate.id, finalId);

        const rowToInsert: NormalizedImportBusiness = {
          ...candidate,
          id: finalId,
          dedup_key: finalDedupKey,
        };
        insertBusinessStmt.run(rowToInsert);
        indexRow({
          ...rowToInsert,
          created_at: rowToInsert.created_at,
        });
        insertedBusinesses++;
      }
    }

    // Restore outreach_messages if present in a full JSON backup
    for (let i = 0; i < Math.min(rawMessages.length, MAX_RELATED_ROWS); i++) {
      const m = rawMessages[i];
      if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
      const msg = m as Record<string, unknown>;
      const rawBizId = cleanField(msg.business_id, 64);
      const targetBizId = idRemap.get(rawBizId) || rawBizId;
      if (!targetBizId || !byId.has(targetBizId)) continue;

      const msgId = cleanField(msg.id, 64) || crypto.randomUUID();
      const subject = cleanField(msg.subject, 300);
      const body = cleanField(msg.body, 8000);
      if (!subject || !body) continue;

      const channel = ['email', 'contact_form', 'social', 'sales_call'].includes(String(msg.channel))
        ? String(msg.channel)
        : 'email';
      const status = ['draft', 'pending_approval', 'approved', 'queued', 'sent', 'replied', 'cancelled', 'error'].includes(String(msg.status))
        ? String(msg.status)
        : 'pending_approval';

      const info = insertMessageStmt.run({
        id: msgId,
        business_id: targetBizId,
        channel,
        subject,
        body,
        language: cleanField(msg.language, 10) || 'it',
        generation_mode: cleanField(msg.generation_mode, 30) || 'rule_engine',
        status,
        gdpr_checked: parseBoolFlag(msg.gdpr_checked),
        human_approved: parseBoolFlag(msg.human_approved),
        follow_up_date: cleanField(msg.follow_up_date, 40),
        reply_notes: cleanField(msg.reply_notes, 1000),
        error_message: cleanField(msg.error_message, 300),
        created_at: cleanField(msg.created_at, 40) || nowIso,
        sent_at: cleanField(msg.sent_at, 40),
      });
      if (info.changes > 0) restoredMessages++;
    }

    // Restore proposals if present in a full JSON backup
    for (let i = 0; i < Math.min(rawProposals.length, MAX_RELATED_ROWS); i++) {
      const p = rawProposals[i];
      if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
      const prop = p as Record<string, unknown>;
      const rawBizId = cleanField(prop.business_id, 64);
      const targetBizId = idRemap.get(rawBizId) || rawBizId;
      if (!targetBizId || !byId.has(targetBizId)) continue;

      const propId = cleanField(prop.id, 64) || crypto.randomUUID();
      const title = cleanField(prop.title, 260);
      const exec = cleanField(prop.executive_summary, 4000);
      if (!title || !exec) continue;

      const info = insertProposalStmt.run({
        id: propId,
        business_id: targetBizId,
        title,
        executive_summary: exec,
        current_situation: cleanField(prop.current_situation, 4000),
        verified_issues_json:
          typeof prop.verified_issues_json === 'string'
            ? prop.verified_issues_json.slice(0, 12000)
            : safeJsonStringifyArray(prop.verified_issues).json,
        opportunities_json:
          typeof prop.opportunities_json === 'string'
            ? prop.opportunities_json.slice(0, 12000)
            : safeJsonStringifyArray(prop.opportunities).json,
        proposed_solution: cleanField(prop.proposed_solution, 4000),
        features_json:
          typeof prop.features_json === 'string'
            ? prop.features_json.slice(0, 12000)
            : safeJsonStringifyArray(prop.features).json,
        price_min_eur: parseIntClamped(prop.price_min_eur, 0, 500000, 0),
        price_max_eur: parseIntClamped(prop.price_max_eur, 0, 500000, 0),
        timeline: cleanField(prop.timeline, 140),
        benefits_json:
          typeof prop.benefits_json === 'string'
            ? prop.benefits_json.slice(0, 12000)
            : safeJsonStringifyArray(prop.benefits).json,
        next_steps_json:
          typeof prop.next_steps_json === 'string'
            ? prop.next_steps_json.slice(0, 12000)
            : safeJsonStringifyArray(prop.next_steps).json,
        created_at: cleanField(prop.created_at, 40) || nowIso,
      });
      if (info.changes > 0) restoredProposals++;
    }

    // Restore historical search jobs safely
    for (let i = 0; i < Math.min(rawSearchJobs.length, 2000); i++) {
      const j = rawSearchJobs[i];
      if (!j || typeof j !== 'object' || Array.isArray(j)) continue;
      const job = j as Record<string, unknown>;
      const jobId = cleanField(job.id, 64);
      const city = cleanField(job.city, 140);
      const country = cleanField(job.country, 120);
      const category = cleanField(job.category, 140);
      if (!jobId || !city || !country || !category) continue;

      const rawStatus = String(job.status || 'completed');
      const safeStatus = rawStatus === 'running' ? 'completed' : ['paused', 'completed', 'stopped', 'error'].includes(rawStatus) ? rawStatus : 'completed';

      insertJobStmt.run({
        id: jobId,
        country,
        region: cleanField(job.region, 140),
        city,
        postal_code: cleanField(job.postal_code, 32),
        category,
        target_count: parseIntClamped(job.target_count, 1, 5000, 50),
        priority_mode: cleanField(job.priority_mode, 60) || 'no_website_or_outdated',
        status: safeStatus,
        found_count: parseIntClamped(job.found_count, 0, 100000, 0),
        analyzed_count: parseIntClamped(job.analyzed_count, 0, 100000, 0),
        deduped_count: parseIntClamped(job.deduped_count, 0, 100000, 0),
        sources_log_json: typeof job.sources_log_json === 'string' ? job.sources_log_json.slice(0, 15000) : '[]',
        error_message: cleanField(job.error_message, 300),
        created_at: cleanField(job.created_at, 40) || nowIso,
        updated_at: cleanField(job.updated_at, 40) || nowIso,
      });
    }
  });

  runTransaction();

  const totalRow = db.prepare('SELECT COUNT(*) as cnt FROM businesses').get() as { cnt: number };

  logOperation(
    'BACKUP_IMPORT',
    `Import (${formatDetected}): +${insertedBusinesses} nuove aziende, ${mergedBusinesses} unite senza duplicati, ${restoredMessages} messaggi, ${restoredProposals} preventivi`
  );

  return {
    ok: true,
    formatDetected,
    totalProcessed: rawBusinesses.length,
    insertedBusinesses,
    mergedBusinesses,
    skippedInvalid,
    restoredMessages,
    restoredProposals,
    totalInDatabase: totalRow.cnt,
  };
}
