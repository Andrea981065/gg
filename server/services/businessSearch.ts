import crypto from 'node:crypto';
import { archiveAndDeleteBusiness, db, logOperation } from '../db.ts';
import { assertQuotaAvailable, getServiceQuotaSnapshot, recordQuotaUsage } from './zeroCostGuard.ts';
import { normalizeDomain, sanitizeText } from './security.ts';
import { analyzeWebsiteUrl } from './websiteAnalyzer.ts';
import { computeLeadScore, evaluateOpportunityAndPricing } from './opportunityEngine.ts';
import { discoverMissingWebsiteZeroCost, verifyBusinessWebsiteComprehensive } from './websiteDiscovery.ts';
import { resolveLocalOwnerName } from './ownerExtractor.ts';
import { regenerateUnsentOutreachForBusiness } from './bulkOutreach.ts';
import {
  validateAndNormalizePhone,
  validateAndRecoverBusinessContacts,
  validateEmailWithDnsMx,
} from './contactValidator.ts';
import {
  queryBbbAdapter,
  queryFoursquareProAdapter,
  queryGeoapifyFreeAdapter,
  queryOverpassAdapter,
  queryPhotonAdapter,
  querySearxngAdapter,
  queryWikidataSparqlAdapter,
  queryWikipediaGeoAdapter,
  type DiscoveredCandidate,
  type DiscoveryContext,
  type ServerQueryOutcome,
} from './multiServerDiscovery.ts';
import type {
  AuditQueueStatus,
  ContactCleanupStatus,
  CRMStatus,
  MissingWebsiteSweepStatus,
  PresenceCategory,
  SearchSourceLog,
  SiteGdprStatus,
  WebsiteScoreBreakdown,
} from '../../src/types.ts';

export function isItalyCountry(country: string | null | undefined): boolean {
  const c = String(country || '').trim().toLowerCase();
  return c === 'italia' || c === 'italy';
}

interface CategoryMapping {
  label: string;
  osmFilters: Array<{ key: string; value: string }>;
}

export const CATEGORY_PRESETS: Record<string, CategoryMapping> = {
  ristoranti: { label: 'Ristoranti', osmFilters: [{ key: 'amenity', value: 'restaurant' }] },
  bar: { label: 'Bar & Caffetterie', osmFilters: [{ key: 'amenity', value: 'cafe' }, { key: 'amenity', value: 'bar' }] },
  pizzerie: { label: 'Pizzerie', osmFilters: [{ key: 'amenity', value: 'restaurant' }] },
  parrucchieri: { label: 'Parrucchieri', osmFilters: [{ key: 'shop', value: 'hairdresser' }] },
  centri_estetici: { label: 'Centri estetici', osmFilters: [{ key: 'shop', value: 'beauty' }] },
  palestre: { label: 'Palestre & Fitness', osmFilters: [{ key: 'leisure', value: 'fitness_centre' }] },
  studi_dentistici: { label: 'Studi dentistici', osmFilters: [{ key: 'amenity', value: 'dentist' }] },
  studi_medici: { label: 'Studi medici', osmFilters: [{ key: 'amenity', value: 'doctors' }, { key: 'amenity', value: 'clinic' }] },
  agenzie_immobiliari: { label: 'Agenzie immobiliari', osmFilters: [{ key: 'office', value: 'estate_agent' }] },
  hotel: { label: 'Hotel', osmFilters: [{ key: 'tourism', value: 'hotel' }] },
  bb: { label: 'B&B & Affittacamere', osmFilters: [{ key: 'tourism', value: 'guest_house' }] },
  officine: { label: 'Officine auto', osmFilters: [{ key: 'shop', value: 'car_repair' }] },
  idraulici: { label: 'Idraulici', osmFilters: [{ key: 'craft', value: 'plumber' }] },
  elettricisti: { label: 'Elettricisti', osmFilters: [{ key: 'craft', value: 'electrician' }] },
  imprese_edili: { label: 'Imprese edili', osmFilters: [{ key: 'craft', value: 'builder' }, { key: 'office', value: 'construction_company' }] },
  negozi: { label: 'Negozi indipendenti', osmFilters: [{ key: 'shop', value: 'clothes' }, { key: 'shop', value: 'boutique' }, { key: 'shop', value: 'convenience' }] },
  studi_legali: { label: 'Studi legali', osmFilters: [{ key: 'office', value: 'lawyer' }] },
  commercialisti: { label: 'Commercialisti', osmFilters: [{ key: 'office', value: 'accountant' }] },
  scuole_private: { label: 'Scuole private', osmFilters: [{ key: 'amenity', value: 'language_school' }, { key: 'amenity', value: 'music_school' }] },
  autoscuole: { label: 'Autoscuole', osmFilters: [{ key: 'amenity', value: 'driving_school' }] },
  artigiani: { label: 'Attività artigianali', osmFilters: [{ key: 'craft', value: '*' }] },
  aziende_industriali: { label: 'Aziende industriali', osmFilters: [{ key: 'office', value: 'company' }, { key: 'industrial', value: '*' }] },
  imprese_servizi: { label: 'Imprese di servizi', osmFilters: [{ key: 'office', value: 'company' }] },
};

let lastNominatimCall = 0;
let nominatimQueue: Promise<unknown> = Promise.resolve();

interface GeocodedArea {
  bbox: [number, number, number, number];
  centerLat: number;
  centerLon: number;
  resolvedCountry: string;
  resolvedCity: string;
}

const geoCache = new Map<string, GeocodedArea>();

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

async function politeDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeNameForDedup(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(s\.?r\.?l\.?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?|llc|ltd|inc|gmbh|sarl|sl|bv)\b/gi, '')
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

interface NominatimGeoResult {
  boundingbox: [string, string, string, string]; // south, north, west, east
  display_name: string;
  lat: string;
  lon: string;
  address?: {
    country?: string;
    state?: string;
    city?: string;
    town?: string;
    village?: string;
    postcode?: string;
  };
}

async function geocodeWithPhotonFallback(params: {
  country: string;
  region?: string;
  city: string;
  postalCode?: string;
}): Promise<GeocodedArea | null> {
  const quota = assertQuotaAvailable('photon');
  if (!quota.allowed) return null;
  recordQuotaUsage('photon');
  const q = [params.postalCode, params.city, params.region, params.country].filter(Boolean).join(', ');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`https://photon.komoot.io/api?q=${encodeURIComponent(q)}&limit=1`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'LeadAtlasZero/1.0' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: { city?: string; country?: string; extent?: [number, number, number, number] };
      }>;
    };
    const feat = json.features?.[0];
    const coords = feat?.geometry?.coordinates;
    if (!coords) return null;
    const centerLon = Number(coords[0]);
    const centerLat = Number(coords[1]);
    if (!Number.isFinite(centerLat) || !Number.isFinite(centerLon)) return null;
    const ext = feat?.properties?.extent;
    const bbox: [number, number, number, number] =
      ext && ext.length === 4
        ? [Math.min(ext[1], ext[3]), Math.min(ext[0], ext[2]), Math.max(ext[1], ext[3]), Math.max(ext[0], ext[2])]
        : [centerLat - 0.08, centerLon - 0.08, centerLat + 0.08, centerLon + 0.08];
    return {
      bbox,
      centerLat,
      centerLon,
      resolvedCountry: feat?.properties?.country || params.country,
      resolvedCity: feat?.properties?.city || params.city,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function geocodeLocation(params: {
  country: string;
  region?: string;
  city: string;
  postalCode?: string;
}): Promise<GeocodedArea | { error: string }> {
  const cacheKey = `${params.country.trim()}|${(params.region || '').trim()}|${params.city.trim()}|${(params.postalCode || '').trim()}`.toLowerCase();
  const cached = geoCache.get(cacheKey);
  if (cached) return cached;

  const task = nominatimQueue.then(async (): Promise<GeocodedArea | { error: string }> => {
    const again = geoCache.get(cacheKey);
    if (again) return again;

    const quota = assertQuotaAvailable('nominatim');
    if (!quota.allowed) {
      const fallback = await geocodeWithPhotonFallback(params);
      if (fallback) {
        geoCache.set(cacheKey, fallback);
        return fallback;
      }
      return { error: quota.reason || 'Quota Nominatim esaurita' };
    }

    const now = Date.now();
    const elapsed = now - lastNominatimCall;
    if (elapsed < 1100) {
      await politeDelay(1100 - elapsed);
    }
    lastNominatimCall = Date.now();

    const queryParts = [params.postalCode, params.city, params.region, params.country].filter(Boolean);
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&q=${encodeURIComponent(queryParts.join(', '))}`;

    recordQuotaUsage('nominatim');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'LeadAtlasZero/1.0 (ZeroCostBusinessDiscovery)',
          'Accept-Language': 'it,en',
        },
      });
      clearTimeout(timer);
      if (!res.ok) {
        const fallback = await geocodeWithPhotonFallback(params);
        if (fallback) {
          geoCache.set(cacheKey, fallback);
          return fallback;
        }
        return { error: `Nominatim HTTP ${res.status}` };
      }
      const data = (await res.json()) as NominatimGeoResult[];
      if (!data || data.length === 0) {
        const fallback = await geocodeWithPhotonFallback(params);
        if (fallback) {
          geoCache.set(cacheKey, fallback);
          return fallback;
        }
        return { error: `Località non trovata su OpenStreetMap: ${queryParts.join(', ')}` };
      }
      const item = data[0];
      const [south, north, west, east] = item.boundingbox.map(Number);

      const centerLat = Number(item.lat);
      const centerLon = Number(item.lon);
      const latSpan = Math.min(0.25, Math.max(0.04, Math.abs(north - south)));
      const lonSpan = Math.min(0.25, Math.max(0.04, Math.abs(east - west)));

      const clampedSouth = Math.abs(north - south) > 0.4 ? centerLat - latSpan / 2 : south;
      const clampedNorth = Math.abs(north - south) > 0.4 ? centerLat + latSpan / 2 : north;
      const clampedWest = Math.abs(east - west) > 0.4 ? centerLon - lonSpan / 2 : west;
      const clampedEast = Math.abs(east - west) > 0.4 ? centerLon + lonSpan / 2 : east;

      const resolved: GeocodedArea = {
        bbox: [clampedSouth, clampedWest, clampedNorth, clampedEast],
        centerLat,
        centerLon,
        resolvedCountry: item.address?.country || params.country,
        resolvedCity: item.address?.city || item.address?.town || item.address?.village || params.city,
      };
      if (geoCache.size > 1500) {
        const firstKey = geoCache.keys().next().value;
        if (firstKey) geoCache.delete(firstKey);
      }
      geoCache.set(cacheKey, resolved);
      return resolved;
    } catch (err) {
      const fallback = await geocodeWithPhotonFallback(params);
      if (fallback) {
        geoCache.set(cacheKey, fallback);
        return fallback;
      }
      return { error: err instanceof Error ? err.message : 'Errore connessione Nominatim' };
    }
  });

  nominatimQueue = task.catch(() => {});
  return task;
}

async function lookupWikidataWebsite(wikidataId: string): Promise<string> {
  if (!/^Q\d+$/.test(wikidataId)) return '';
  const quota = assertQuotaAvailable('wikidata');
  if (!quota.allowed) return '';

  recordQuotaUsage('wikidata');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://www.wikidata.org/wiki/Special:EntityData/${wikidataId}.json`,
      { signal: controller.signal, headers: { 'User-Agent': 'LeadAtlasZero/1.0' } }
    );
    clearTimeout(timer);
    if (!res.ok) return '';
    const data = (await res.json()) as {
      entities?: Record<string, { claims?: { P856?: Array<{ mainsnak?: { datavalue?: { value?: string } } }> } }>;
    };
    const url = data.entities?.[wikidataId]?.claims?.P856?.[0]?.mainsnak?.datavalue?.value;
    return typeof url === 'string' ? url : '';
  } catch {
    return '';
  }
}

async function checkDuckDuckGoOfficialSite(name: string, city: string): Promise<string> {
  const quota = assertQuotaAvailable('duckduckgo');
  if (!quota.allowed) return '';

  recordQuotaUsage('duckduckgo');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const q = `${name} ${city}`.trim();
    const res = await fetch(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`,
      { signal: controller.signal, headers: { 'User-Agent': 'LeadAtlasZero/1.0' } }
    );
    clearTimeout(timer);
    if (!res.ok) return '';
    const json = (await res.json()) as { OfficialWebsite?: string };
    const candidate = json.OfficialWebsite || '';
    return typeof candidate === 'string' && candidate.startsWith('http') ? candidate : '';
  } catch {
    return '';
  }
}

let phoneNormIndex: Map<string, string> | null = null;

function ensurePhoneIndex(): Map<string, string> {
  if (phoneNormIndex) return phoneNormIndex;
  const map = new Map<string, string>();
  const rows = db.prepare("SELECT id, phone FROM businesses WHERE phone != ''").all() as Array<{ id: string; phone: string }>;
  for (const r of rows) {
    const norm = normalizePhone(r.phone);
    if (norm.length >= 8 && !map.has(norm)) {
      map.set(norm, r.id);
    }
  }
  phoneNormIndex = map;
  return map;
}

function registerPhoneInIndex(phone: string, id: string): void {
  if (!phoneNormIndex) return;
  const norm = normalizePhone(phone);
  if (norm.length >= 8 && !phoneNormIndex.has(norm)) {
    phoneNormIndex.set(norm, id);
  }
}

function findDuplicateBusinessId(candidate: {
  dedupKey: string;
  nameNorm: string;
  cityNorm: string;
  domain: string;
  phoneNorm: string;
  lat: number | null;
  lon: number | null;
}): string | null {
  const exact = db.prepare('SELECT id FROM businesses WHERE dedup_key = ?').get(candidate.dedupKey) as { id: string } | undefined;
  if (exact) return exact.id;

  if (candidate.domain) {
    const byDom = db.prepare("SELECT id FROM businesses WHERE domain = ? AND domain != ''").get(candidate.domain) as { id: string } | undefined;
    if (byDom) return byDom.id;
  }

  if (candidate.phoneNorm && candidate.phoneNorm.length >= 8) {
    const pIndex = ensurePhoneIndex();
    const matchedId = pIndex.get(candidate.phoneNorm);
    if (matchedId) return matchedId;
  }

  if (candidate.lat !== null && candidate.lon !== null) {
    const nearby = db
      .prepare('SELECT id, name, lat, lon FROM businesses WHERE lat IS NOT NULL AND lon IS NOT NULL AND LOWER(city) = ?')
      .all(candidate.cityNorm) as Array<{ id: string; name: string; lat: number; lon: number }>;
    for (const row of nearby) {
      if (
        normalizeNameForDedup(row.name) === candidate.nameNorm &&
        haversineMeters(candidate.lat, candidate.lon, row.lat, row.lon) < 85
      ) {
        return row.id;
      }
    }
  }

  return null;
}

function mergeDuplicateIntoExisting(existingId: string, c: DiscoveredCandidate): boolean {
  const existing = db.prepare('SELECT * FROM businesses WHERE id = ?').get(existingId) as Record<string, unknown> | undefined;
  if (!existing) return false;

  const currentSources = String(existing.source || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!currentSources.includes(c.sourceLabel)) {
    currentSources.push(c.sourceLabel);
  }

  const updates: string[] = ['source = ?'];
  const params: unknown[] = [currentSources.join(', ')];

  let foundNewWebsite = false;
  if (!existing.website_url && c.websiteUrl) {
    updates.push('website_url = ?', 'domain = ?');
    params.push(c.websiteUrl, normalizeDomain(c.websiteUrl));
    foundNewWebsite = true;
  }
  if (!existing.email && c.email) {
    updates.push('email = ?');
    params.push(c.email);
  }
  if (!existing.phone && c.phone) {
    updates.push('phone = ?');
    params.push(c.phone);
    registerPhoneInIndex(c.phone, existingId);
  }
  if (!existing.address && c.address) {
    updates.push('address = ?');
    params.push(c.address);
  }
  if (!existing.facebook_url && c.facebookUrl) {
    updates.push('facebook_url = ?');
    params.push(c.facebookUrl);
  }
  if (!existing.instagram_url && c.instagramUrl) {
    updates.push('instagram_url = ?');
    params.push(c.instagramUrl);
  }

  updates.push('updated_at = ?');
  params.push(new Date().toISOString(), existingId);
  db.prepare(`UPDATE businesses SET ${updates.join(', ')} WHERE id = ?`).run(...params);

  return foundNewWebsite;
}

const activeJobControllers = new Map<string, { paused: boolean; stopped: boolean }>();

export function pauseSearchJob(jobId: string): boolean {
  const ctrl = activeJobControllers.get(jobId);
  if (ctrl) ctrl.paused = true;
  db.prepare('UPDATE search_jobs SET status = ?, updated_at = ? WHERE id = ? AND status = ?').run(
    'paused',
    new Date().toISOString(),
    jobId,
    'running'
  );
  logOperation('SEARCH_PAUSE', `Ricerca ${jobId} messa in pausa`, jobId);
  return true;
}

export function resumeSearchJob(jobId: string): boolean {
  const ctrl = activeJobControllers.get(jobId);
  if (ctrl) ctrl.paused = false;
  db.prepare('UPDATE search_jobs SET status = ?, updated_at = ? WHERE id = ? AND status = ?').run(
    'running',
    new Date().toISOString(),
    jobId,
    'paused'
  );
  logOperation('SEARCH_RESUME', `Ricerca ${jobId} ripresa`, jobId);
  return true;
}

export function stopSearchJob(jobId: string): boolean {
  const ctrl = activeJobControllers.get(jobId);
  if (ctrl) {
    ctrl.stopped = true;
    ctrl.paused = false;
  }
  db.prepare('UPDATE search_jobs SET status = ?, updated_at = ? WHERE id = ?').run(
    'stopped',
    new Date().toISOString(),
    jobId
  );
  logOperation('SEARCH_STOP', `Ricerca ${jobId} interrotta dall'utente`, jobId);
  return true;
}

function updateJobSourcesLog(jobId: string, logs: SearchSourceLog[]): void {
  db.prepare('UPDATE search_jobs SET sources_log_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(logs),
    new Date().toISOString(),
    jobId
  );
}

function splitBboxIntoGrid(
  bbox: [number, number, number, number],
  rows: number,
  cols: number
): Array<[number, number, number, number]> {
  const [south, west, north, east] = bbox;
  const latStep = (north - south) / rows;
  const lonStep = (east - west) / cols;
  const tiles: Array<[number, number, number, number]> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      tiles.push([
        south + r * latStep,
        west + c * lonStep,
        south + (r + 1) * latStep,
        west + (c + 1) * lonStep,
      ]);
    }
  }
  return tiles;
}

// Persistent Background Website Audit Queue Worker
let auditQueueRunning = false;
let auditQueuePaused = false;
let auditQueueStopped = false;
let auditQueueProcessed = 0;
let auditQueueTotalInRun = 0;

export function getAuditQueueStatus(): AuditQueueStatus {
  const row = db
    .prepare("SELECT COUNT(*) as pending FROM businesses WHERE website_url != '' AND last_analyzed_at = ''")
    .get() as { pending: number };
  return {
    pending: Number(row?.pending || 0),
    running: auditQueueRunning,
    paused: auditQueuePaused,
    processed: auditQueueProcessed,
    totalInRun: auditQueueTotalInRun,
  };
}

export function pauseBackgroundAuditQueue(): AuditQueueStatus {
  if (auditQueueRunning) {
    auditQueuePaused = true;
    logOperation('AUDIT_QUEUE_PAUSE', 'Coda analisi siti messa in pausa dall\'utente');
  }
  return getAuditQueueStatus();
}

export function resumeBackgroundAuditQueue(): AuditQueueStatus {
  if (auditQueueRunning) {
    auditQueuePaused = false;
    logOperation('AUDIT_QUEUE_RESUME', 'Coda analisi siti ripresa');
  } else {
    return startBackgroundAuditQueue();
  }
  return getAuditQueueStatus();
}

export function stopBackgroundAuditQueue(): AuditQueueStatus {
  if (auditQueueRunning) {
    auditQueueStopped = true;
    auditQueuePaused = false;
    logOperation('AUDIT_QUEUE_STOP', 'Coda analisi siti arrestata dall\'utente');
  }
  return getAuditQueueStatus();
}

export function startBackgroundAuditQueue(): AuditQueueStatus {
  const status = getAuditQueueStatus();
  if (auditQueueRunning) {
    auditQueuePaused = false;
    return status;
  }
  if (status.pending === 0) {
    return status;
  }

  auditQueueRunning = true;
  auditQueuePaused = false;
  auditQueueStopped = false;
  auditQueueProcessed = 0;
  auditQueueTotalInRun = status.pending;
  logOperation('AUDIT_QUEUE_START', `Avviata coda automatica di verifica siti per ${status.pending} aziende`);

  (async () => {
    try {
      while (!auditQueueStopped) {
        while (auditQueuePaused && !auditQueueStopped) {
          await politeDelay(400);
        }
        if (auditQueueStopped) break;

        const quota = assertQuotaAvailable('http_analyzer');
        if (!quota.allowed) {
          logOperation('AUDIT_QUEUE_QUOTA', quota.reason || 'Quota giornaliera analizzatore HTTP raggiunta');
          break;
        }

        const batch = db
          .prepare(
            "SELECT id FROM businesses WHERE website_url != '' AND last_analyzed_at = '' ORDER BY lead_score DESC, created_at ASC LIMIT 8"
          )
          .all() as Array<{ id: string }>;

        if (batch.length === 0) break;

        await Promise.allSettled(
          batch.map(async (item) => {
            if (auditQueueStopped) return;
            await runSingleBusinessAudit(item.id);
            auditQueueProcessed += 1;
          })
        );

        const remainingRow = db
          .prepare("SELECT COUNT(*) as pending FROM businesses WHERE website_url != '' AND last_analyzed_at = ''")
          .get() as { pending: number };
        auditQueueTotalInRun = auditQueueProcessed + Number(remainingRow?.pending || 0);

        await politeDelay(100);
      }
      logOperation(
        'AUDIT_QUEUE_DONE',
        `Coda analisi siti completata (${auditQueueProcessed} siti analizzati in questa sessione)`
      );
    } finally {
      auditQueueRunning = false;
      auditQueuePaused = false;
      auditQueueStopped = false;
    }
  })();

  return getAuditQueueStatus();
}

export async function runAutomatedSearchJob(params: {
  country: string;
  region?: string;
  city: string;
  postalCode?: string;
  categoryKey: string;
  customSector?: string;
  targetCount: number;
  priorityMode: string;
  autoAnalyze: boolean;
  auditMode?: 'queued' | 'immediate';
  verifyBeforeSave?: boolean;
  enabledServers?: string[];
  websiteFilter?: 'all' | 'with_website' | 'without_website';
}): Promise<{ jobId: string }> {
  const jobId = crypto.randomUUID();
  const now = new Date().toISOString();
  const preset = CATEGORY_PRESETS[params.categoryKey];
  const categoryLabel = preset?.label || params.customSector || params.categoryKey;
  const clampedTarget = Math.min(1000, Math.max(5, Number(params.targetCount) || 25));
  const verifyBeforeSave = params.verifyBeforeSave === true;
  const useImmediateAudit =
    verifyBeforeSave || (params.autoAnalyze && params.auditMode === 'immediate' && clampedTarget <= 50);
  const useBackgroundQueue = params.autoAnalyze && !useImmediateAudit;

  const requestedServers =
    Array.isArray(params.enabledServers) && params.enabledServers.length > 0
      ? params.enabledServers
      : ['overpass', 'photon', 'wikidata_sparql', 'wikipedia_geosearch', 'searxng_public', 'bbb_directory'];

  const initialLogs: SearchSourceLog[] = requestedServers.map((sid) => ({
    server_id: sid,
    label: sid,
    status: 'querying',
    raw_count: 0,
    inserted_count: 0,
    merged_count: 0,
    duration_ms: 0,
  }));

  db.prepare(
    `INSERT INTO search_jobs (id, country, region, city, postal_code, category, target_count, priority_mode, status, found_count, analyzed_count, deduped_count, sources_log_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', 0, 0, 0, ?, ?, ?)`
  ).run(
    jobId,
    sanitizeText(params.country, 80),
    sanitizeText(params.region || '', 80),
    sanitizeText(params.city, 80),
    sanitizeText(params.postalCode || '', 20),
    sanitizeText(categoryLabel, 80),
    clampedTarget,
    sanitizeText(params.priorityMode || 'no_website_or_outdated', 60),
    JSON.stringify(initialLogs),
    now,
    now
  );

  const controller = { paused: false, stopped: false };
  activeJobControllers.set(jobId, controller);
  logOperation(
    'SEARCH_START',
    `Avviata ricerca multi-server (${requestedServers.join(', ')}): ${categoryLabel} a ${params.city}, ${params.country}`,
    jobId
  );

  (async () => {
    try {
      const geo = await geocodeLocation({
        country: params.country,
        region: params.region,
        city: params.city,
        postalCode: params.postalCode,
      });

      if ('error' in geo) {
        db.prepare('UPDATE search_jobs SET status = ?, error_message = ?, updated_at = ? WHERE id = ?').run(
          'error',
          geo.error,
          new Date().toISOString(),
          jobId
        );
        activeJobControllers.delete(jobId);
        return;
      }

      const ctx: DiscoveryContext = {
        bbox: geo.bbox,
        centerLat: geo.centerLat,
        centerLon: geo.centerLon,
        country: sanitizeText(geo.resolvedCountry || params.country, 80),
        city: sanitizeText(geo.resolvedCity || params.city, 80),
        postalCode: sanitizeText(params.postalCode || '', 20),
        categoryKey: params.categoryKey,
        categoryLabel,
        customSector: sanitizeText(params.customSector || '', 80),
        osmFilters: preset?.osmFilters || [],
        limit: clampedTarget,
      };

      const adapterMap: Record<string, (c: DiscoveryContext) => Promise<ServerQueryOutcome>> = {
        overpass: queryOverpassAdapter,
        photon: queryPhotonAdapter,
        wikidata_sparql: queryWikidataSparqlAdapter,
        wikipedia_geosearch: queryWikipediaGeoAdapter,
        searxng_public: querySearxngAdapter,
        bbb_directory: queryBbbAdapter,
        foursquare_pro: queryFoursquareProAdapter,
        geoapify_free: queryGeoapifyFreeAdapter,
      };

      const logsMap = new Map<string, SearchSourceLog>();
      for (const l of initialLogs) logsMap.set(l.server_id, l);

      // Run all selected servers in parallel and ingest results immediately as each server resolves
      let foundCount = 0;
      let analyzedCount = 0;
      let dedupedCount = 0;

      // Serialize only ultra-fast synchronous SQLite dedup/inserts across parallel enrichment workers
      let ingestChain = Promise.resolve();

      const insertBizStmt = db.prepare(
        `INSERT OR IGNORE INTO businesses (
          id, dedup_key, name, category, sector, country, region, city, postal_code, address, lat, lon,
          estimated_size, source, source_ref, website_url, domain, presence_category, website_score,
          score_breakdown_json, issues_json, opportunities_json, recommended_service, recommended_category,
          price_min_eur, price_max_eur, estimated_timeline, lead_score, lead_score_breakdown_json,
          email, phone, contact_form_url, facebook_url, instagram_url, linkedin_url, contact_source,
          contact_verified_at, contact_checked_at, website_checked_at, site_gdpr_status, site_gdpr_checked_at,
          crm_status, do_not_contact, notes, ai_summary, last_analyzed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?, ?, ?)`
      );

      interface PreparedCandidate {
        cand: DiscoveredCandidate;
        name: string;
        cityVal: string;
        countryVal: string;
        rawWebsite: string;
        finalUrl: string;
        domain: string;
        nameNorm: string;
        cityNorm: string;
        dedupKey: string;
        presenceCategory: PresenceCategory;
        websiteScore: number | null;
        scoreBreakdown: WebsiteScoreBreakdown | null;
        issues: string[];
        email: string;
        phone: string;
        contactFormUrl: string;
        facebookUrl: string;
        instagramUrl: string;
        linkedinUrl: string;
        contactSource: string;
        analyzedTimestamp: string;
        websiteCheckedAt: string;
        siteGdprStatus: SiteGdprStatus | '';
        siteGdprCheckedAt: string;
        didImmediateAudit: boolean;
      }

      const processOutcome = async (outcome: ServerQueryOutcome): Promise<void> => {
        const logEntry: SearchSourceLog = {
          server_id: outcome.serverId,
          label: outcome.label,
          status: outcome.status,
          raw_count: outcome.candidates.length,
          inserted_count: 0,
          merged_count: 0,
          duration_ms: outcome.durationMs,
          note: outcome.note,
        };

        ingestChain = ingestChain.then(() => {
          logsMap.set(outcome.serverId, logEntry);
          updateJobSourcesLog(jobId, Array.from(logsMap.values()));
        });
        await ingestChain;

        if (outcome.candidates.length === 0 || controller.stopped || foundCount >= clampedTarget) {
          return;
        }

        // Phase 1: Parallel candidate enrichment & optional immediate website audit OUTSIDE the DB lock
        const validCandidates = outcome.candidates
          .filter((c) => Boolean(sanitizeText(c.name, 160)))
          .slice(0, Math.max(clampedTarget * 2, 120));

        const preparedList: Array<PreparedCandidate | null> = new Array(validCandidates.length).fill(null);

        const workerConcurrency = verifyBeforeSave ? 4 : 6;
        await runWithConcurrency(validCandidates, workerConcurrency, async (cand, idx) => {
          while (controller.paused && !controller.stopped) {
            await politeDelay(300);
          }
          if (controller.stopped || foundCount >= clampedTarget) return;

          const name = sanitizeText(cand.name, 160);
          if (!name) return;

          const cityVal = sanitizeText(cand.city || ctx.city, 80);
          const countryVal = sanitizeText(cand.country || ctx.country, 80);
          let rawWebsite = cand.websiteUrl;

          if (!rawWebsite && cand.wikidataId) {
            rawWebsite = await lookupWikidataWebsite(cand.wikidataId);
          }

          let websiteCheckedAt = '';
          if (verifyBeforeSave) {
            const siteCheck = await verifyBusinessWebsiteComprehensive({
              name,
              city: cityVal,
              country: countryVal,
              email: cand.email,
              existingWebsiteUrl: rawWebsite,
            });
            websiteCheckedAt = new Date().toISOString();
            if (
              (siteCheck.action === 'discovered' ||
                siteCheck.action === 'replaced_existing' ||
                siteCheck.action === 'verified_existing') &&
              siteCheck.url
            ) {
              rawWebsite = siteCheck.url;
            } else if (siteCheck.action === 'broken_existing' || siteCheck.action === 'confirmed_none') {
              rawWebsite = '';
            }
          } else {
            if (!rawWebsite && outcome.serverId === 'wikipedia_geosearch') {
              rawWebsite = await checkDuckDuckGoOfficialSite(name, cityVal);
            }
            if (!rawWebsite && cand.email) {
              const fromEmail = await discoverMissingWebsiteZeroCost({
                name,
                city: cityVal,
                country: countryVal,
                email: cand.email,
                tryPublicSearch: false,
              });
              if (fromEmail) {
                rawWebsite = fromEmail.url;
              }
            }
          }

          if (params.websiteFilter === 'with_website' && !rawWebsite) return;
          if (params.websiteFilter === 'without_website' && rawWebsite) return;

          let presenceCategory: PresenceCategory = rawWebsite ? 'H' : cand.facebookUrl || cand.instagramUrl ? 'B' : 'A';
          let websiteScore: number | null = null;
          let scoreBreakdown: WebsiteScoreBreakdown | null = null;
          let issues: string[] = [];
          let finalUrl = rawWebsite;
          let email = cand.email;
          let phone = cand.phone;
          let contactFormUrl = '';
          let facebookUrl = cand.facebookUrl;
          let instagramUrl = cand.instagramUrl;
          let linkedinUrl = '';
          let contactSource = email || phone ? cand.sourceLabel : '';
          let analyzedTimestamp = '';
          let didImmediateAudit = false;

          if (useImmediateAudit && rawWebsite) {
            const audit = await analyzeWebsiteUrl(rawWebsite, { checkGdpr: isItalyCountry(countryVal) });
            presenceCategory = audit.presenceCategory;
            websiteScore = audit.websiteScore;
            scoreBreakdown = audit.breakdown;
            issues = audit.issues;
            finalUrl = audit.finalUrl || rawWebsite;
            if (!email && audit.extractedContacts.email) email = audit.extractedContacts.email;
            if (!phone && audit.extractedContacts.phone) phone = audit.extractedContacts.phone;
            contactFormUrl = audit.extractedContacts.contactFormUrl;
            if (!facebookUrl && audit.extractedContacts.facebookUrl) facebookUrl = audit.extractedContacts.facebookUrl;
            if (!instagramUrl && audit.extractedContacts.instagramUrl) instagramUrl = audit.extractedContacts.instagramUrl;
            linkedinUrl = audit.extractedContacts.linkedinUrl;
            if (audit.extractedContacts.source) contactSource = audit.extractedContacts.source;
            analyzedTimestamp = new Date().toISOString();
            didImmediateAudit = true;
          } else if (!rawWebsite) {
            issues =
              cand.facebookUrl || cand.instagramUrl
                ? ['Presenza digitale rilevata solo tramite canali social senza dominio proprietario']
                : [`Nessun sito web rilevato sulle fonti interrogate (${cand.sourceLabel})`];
            analyzedTimestamp = new Date().toISOString();
          } else {
            issues = ['Audit sito web accodato automaticamente in background'];
          }

          // Mandatory 0 EUR contact validation (email DNS MX + phone prefix/format + site recovery if needed)
          const contactCheck = await validateAndRecoverBusinessContacts({
            email,
            phone,
            country: countryVal,
            websiteUrl: finalUrl,
            tryWebsiteRecovery: (!didImmediateAudit || verifyBeforeSave) && Boolean(finalUrl),
          });

          if (!contactCheck.hasAnyValidContact && !contactCheck.transientDnsHold) {
            // Uncontactable company (neither valid MX email nor valid phone even after site check) -> skip from list
            return;
          }

          email = contactCheck.email;
          phone = contactCheck.phone;
          if (contactCheck.siteAudit) {
            const siteAudit = contactCheck.siteAudit;
            presenceCategory = siteAudit.presenceCategory;
            websiteScore = siteAudit.websiteScore;
            scoreBreakdown = siteAudit.breakdown;
            issues = siteAudit.issues;
            finalUrl = siteAudit.finalUrl || finalUrl;
            contactFormUrl = siteAudit.extractedContacts.contactFormUrl || contactFormUrl;
            if (!facebookUrl && siteAudit.extractedContacts.facebookUrl) facebookUrl = siteAudit.extractedContacts.facebookUrl;
            if (!instagramUrl && siteAudit.extractedContacts.instagramUrl) instagramUrl = siteAudit.extractedContacts.instagramUrl;
            linkedinUrl = siteAudit.extractedContacts.linkedinUrl || linkedinUrl;
            if (siteAudit.extractedContacts.source) contactSource = siteAudit.extractedContacts.source;
            analyzedTimestamp = new Date().toISOString();
            didImmediateAudit = true;
          }

          const domain = normalizeDomain(finalUrl);
          const nameNorm = normalizeNameForDedup(name);
          const cityNorm = cityVal.toLowerCase();
          const dedupKey = `${nameNorm}::${cityNorm}`;

          const isItalyCandidate = isItalyCountry(countryVal);
          let siteGdprStatus: SiteGdprStatus | '' = '';
          let siteGdprCheckedAt = '';
          if (isItalyCandidate && finalUrl && presenceCategory !== 'B') {
            if (scoreBreakdown?.gdprCompliance) {
              siteGdprStatus = scoreBreakdown.gdprCompliance.status;
              siteGdprCheckedAt = scoreBreakdown.gdprCompliance.checkedAt || analyzedTimestamp || new Date().toISOString();
            } else if (didImmediateAudit) {
              siteGdprStatus = 'error';
              siteGdprCheckedAt = analyzedTimestamp || new Date().toISOString();
            }
          }

          preparedList[idx] = {
            cand,
            name,
            cityVal,
            countryVal,
            rawWebsite,
            finalUrl,
            domain,
            nameNorm,
            cityNorm,
            dedupKey,
            presenceCategory,
            websiteScore,
            scoreBreakdown,
            issues,
            email,
            phone,
            contactFormUrl,
            facebookUrl,
            instagramUrl,
            linkedinUrl,
            contactSource,
            analyzedTimestamp,
            websiteCheckedAt,
            siteGdprStatus,
            siteGdprCheckedAt,
            didImmediateAudit,
          };
        });

        // Phase 2: Ultra-fast synchronous SQLite transaction for dedup + batch insert
        const readyItems = preparedList.filter((item): item is PreparedCandidate => item !== null);
        if (readyItems.length === 0) return;

        const newlyMergedWebIds: Array<{ id: string; url: string }> = [];

        ingestChain = ingestChain.then(() => {
          const batchTx = db.transaction((items: PreparedCandidate[]) => {
            const ts = new Date().toISOString();
            for (const item of items) {
              if (controller.stopped || foundCount >= clampedTarget) break;

              const dupId = findDuplicateBusinessId({
                dedupKey: item.dedupKey,
                nameNorm: item.nameNorm,
                cityNorm: item.cityNorm,
                domain: item.domain,
                phoneNorm: normalizePhone(item.phone),
                lat: item.cand.lat,
                lon: item.cand.lon,
              });

              if (dupId) {
                dedupedCount += 1;
                logEntry.merged_count += 1;
                const enrichedNewSite = mergeDuplicateIntoExisting(dupId, {
                  ...item.cand,
                  websiteUrl: item.finalUrl || item.rawWebsite,
                  email: item.email,
                  phone: item.phone,
                  facebookUrl: item.facebookUrl,
                  instagramUrl: item.instagramUrl,
                });
                if (enrichedNewSite && useImmediateAudit) {
                  newlyMergedWebIds.push({ id: dupId, url: item.finalUrl || item.rawWebsite });
                }
                continue;
              }

              const opp = evaluateOpportunityAndPricing({
                name: item.name,
                category: categoryLabel,
                sector: item.cand.sector || categoryLabel,
                country: item.countryVal,
                city: item.cityVal,
                presenceCategory: item.presenceCategory,
                websiteScore: item.websiteScore,
                breakdown: item.scoreBreakdown,
                issues: item.issues,
              });

              const leadBreakdown = computeLeadScore({
                presenceCategory: item.presenceCategory,
                websiteScore: item.websiteScore,
                websiteUrl: item.finalUrl,
                isHttps: item.scoreBreakdown?.isHttps,
                hasViewportMeta: item.scoreBreakdown?.hasViewportMeta,
                issues: item.issues,
                sector: `${categoryLabel} ${item.cand.sector}`,
                email: item.email,
                phone: item.phone,
                facebookUrl: item.facebookUrl,
                instagramUrl: item.instagramUrl,
                contactFormUrl: item.contactFormUrl,
                priceMaxEur: opp.priceMaxEur,
                address: item.cand.address,
                city: item.cityVal,
                country: item.countryVal,
                appNeeded: opp.appOpportunity?.needed,
                costReductionOpportunity: item.scoreBreakdown?.costReductionOpportunity,
              });

              const opportunitiesList = [...opp.suggestedFeatures];
              if (opp.appOpportunity?.needed) {
                opportunitiesList.unshift(`APP/Software: ${opp.appOpportunity.type}`);
              }

              const id = crypto.randomUUID();
              const crmStatus = item.analyzedTimestamp ? 'Analizzato' : 'Da analizzare';

              const info = insertBizStmt.run(
                id,
                item.dedupKey,
                item.name,
                categoryLabel,
                sanitizeText(item.cand.sector || categoryLabel, 80),
                item.countryVal,
                sanitizeText(params.region || '', 80),
                item.cityVal,
                item.cand.postalCode,
                item.cand.address,
                item.cand.lat,
                item.cand.lon,
                'Piccola / Media impresa (PMI)',
                item.cand.sourceLabel,
                item.cand.sourceRef,
                item.finalUrl,
                item.domain,
                item.presenceCategory,
                item.websiteScore,
                item.scoreBreakdown ? JSON.stringify(item.scoreBreakdown) : '',
                JSON.stringify(item.issues),
                JSON.stringify(opportunitiesList),
                opp.recommendedService,
                opp.recommendedCategory,
                opp.priceMinEur,
                opp.priceMaxEur,
                opp.timeline,
                leadBreakdown.total,
                JSON.stringify(leadBreakdown),
                item.email,
                item.phone,
                item.contactFormUrl,
                item.facebookUrl,
                item.instagramUrl,
                item.linkedinUrl,
                item.contactSource,
                item.email || item.phone ? ts : '',
                ts,
                item.websiteCheckedAt || (verifyBeforeSave ? ts : ''),
                item.siteGdprStatus,
                item.siteGdprCheckedAt,
                crmStatus,
                opp.rationale,
                item.analyzedTimestamp,
                ts,
                ts
              );

              if (info.changes > 0) {
                registerPhoneInIndex(item.phone, id);
                foundCount += 1;
                if (item.didImmediateAudit || !item.rawWebsite) {
                  analyzedCount += 1;
                }
                logEntry.inserted_count += 1;
              } else {
                dedupedCount += 1;
                logEntry.merged_count += 1;
              }
            }

            logsMap.set(outcome.serverId, logEntry);
            db.prepare(
              'UPDATE search_jobs SET found_count = ?, analyzed_count = ?, deduped_count = ?, sources_log_json = ?, updated_at = ? WHERE id = ?'
            ).run(foundCount, analyzedCount, dedupedCount, JSON.stringify(Array.from(logsMap.values())), ts, jobId);
          });

          batchTx(readyItems);
        });

        await ingestChain;

        if (newlyMergedWebIds.length > 0 && !controller.stopped) {
          await runWithConcurrency(newlyMergedWebIds, 4, async (m) => {
            await runSingleBusinessAudit(m.id, m.url);
            analyzedCount += 1;
          });
        }
      };

      await Promise.allSettled(
        requestedServers.map(async (sid) => {
          const fn = adapterMap[sid];
          if (!fn) return;
          const outcome = await fn(ctx);
          await processOutcome(outcome);
        })
      );

      await ingestChain;

      // Parallel spatial quadrant tiling when requesting > 200 results and target not yet reached
      if (clampedTarget > 200 && foundCount < clampedTarget && !controller.stopped) {
        const gridSize = clampedTarget > 500 ? 3 : 2;
        const tiles = splitBboxIntoGrid(geo.bbox, gridSize, gridSize);
        const tileServers = requestedServers.filter((s) => s === 'overpass' || s === 'photon');
        await runWithConcurrency(tiles, 2, async (tileBbox) => {
          if (controller.stopped || foundCount >= clampedTarget) return;
          while (controller.paused && !controller.stopped) {
            await politeDelay(300);
          }
          const tileCtx: DiscoveryContext = {
            ...ctx,
            bbox: tileBbox,
            centerLat: (tileBbox[0] + tileBbox[2]) / 2,
            centerLon: (tileBbox[1] + tileBbox[3]) / 2,
            limit: Math.max(100, clampedTarget - foundCount),
          };
          await Promise.allSettled(
            tileServers.map(async (sid) => {
              const fn = adapterMap[sid];
              if (!fn) return;
              const outcome = await fn(tileCtx);
              await processOutcome(outcome);
            })
          );
          await ingestChain;
        });
      }

      if (useBackgroundQueue && !controller.stopped) {
        startBackgroundAuditQueue();
        startMissingWebsiteSweepQueue();
      }
      if (!controller.stopped) {
        startContactCleanupQueue();
      }

      const finalStatus = controller.stopped ? 'stopped' : 'completed';
      db.prepare(
        'UPDATE search_jobs SET status = ?, found_count = ?, analyzed_count = ?, deduped_count = ?, sources_log_json = ?, updated_at = ? WHERE id = ?'
      ).run(
        finalStatus,
        foundCount,
        analyzedCount,
        dedupedCount,
        JSON.stringify(Array.from(logsMap.values())),
        new Date().toISOString(),
        jobId
      );
      logOperation(
        'SEARCH_COMPLETE',
        `Ricerca multi-server ${categoryLabel} (${params.city}) terminata: ${foundCount} salvate, ${dedupedCount} unite/deduplicate`,
        jobId
      );
    } catch (err) {
      db.prepare('UPDATE search_jobs SET status = ?, error_message = ?, updated_at = ? WHERE id = ?').run(
        'error',
        err instanceof Error ? err.message : 'Errore imprevisto ricerca',
        new Date().toISOString(),
        jobId
      );
    } finally {
      activeJobControllers.delete(jobId);
    }
  })();

  return { jobId };
}

export async function runSingleBusinessAuditDetailed(
  businessId: string,
  overrideWebsiteUrl?: string
): Promise<{
  ok: boolean;
  websiteFound: boolean;
  websiteUpdated: boolean;
  regeneratedEmails: number;
}> {
  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as Record<string, unknown> | undefined;
  if (!row) {
    return { ok: false, websiteFound: false, websiteUpdated: false, regeneratedEmails: 0 };
  }

  const previousWebsite = String(row.website_url || '').trim();
  const previousPresence = String(row.presence_category || '');
  const previousScore = typeof row.website_score === 'number' ? row.website_score : null;

  let targetUrl = overrideWebsiteUrl !== undefined ? sanitizeText(overrideWebsiteUrl, 300) : previousWebsite;
  if (!targetUrl && overrideWebsiteUrl === undefined) {
    const discovered = await discoverMissingWebsiteZeroCost({
      name: String(row.name || ''),
      city: String(row.city || ''),
      country: String(row.country || ''),
      email: String(row.email || ''),
      phone: String(row.phone || ''),
      address: String(row.address || ''),
      tryPublicSearch: true,
      preferDuckDuckGo: true,
    });
    if (discovered) {
      targetUrl = discovered.url;
      logOperation('WEBSITE_DISCOVERED', `Rilevato sito web (${discovered.method}) per ${row.name}: ${targetUrl}`, businessId);
    }
  }
  const isItaly = isItalyCountry(String(row.country || ''));
  const audit = await analyzeWebsiteUrl(targetUrl, { checkGdpr: isItaly });
  const finalWebsite = audit.finalUrl || targetUrl;

  const rawCandidateEmail = String(row.email || '') || audit.extractedContacts.email;
  const rawCandidatePhone = String(row.phone || '') || audit.extractedContacts.phone;
  const checkedEmailRes = rawCandidateEmail ? await validateEmailWithDnsMx(rawCandidateEmail) : null;
  const checkedPhoneRes = rawCandidatePhone ? validateAndNormalizePhone(rawCandidatePhone, String(row.country || '')) : null;
  const email = checkedEmailRes?.valid ? checkedEmailRes.normalized : '';
  const phone = checkedPhoneRes?.valid ? checkedPhoneRes.normalized : '';
  const contactFormUrl = audit.extractedContacts.contactFormUrl || String(row.contact_form_url || '');
  const facebookUrl = String(row.facebook_url || '') || audit.extractedContacts.facebookUrl;
  const instagramUrl = String(row.instagram_url || '') || audit.extractedContacts.instagramUrl;
  const linkedinUrl = String(row.linkedin_url || '') || audit.extractedContacts.linkedinUrl;
  const contactSource = audit.extractedContacts.source || String(row.contact_source || '');

  const opp = evaluateOpportunityAndPricing({
    name: String(row.name),
    category: String(row.category || ''),
    sector: String(row.sector || ''),
    country: String(row.country || ''),
    city: String(row.city || ''),
    presenceCategory: audit.presenceCategory,
    websiteScore: audit.websiteScore,
    breakdown: audit.breakdown,
    issues: audit.issues,
  });

  const opportunitiesList = [...opp.suggestedFeatures];
  if (opp.appOpportunity?.needed) {
    opportunitiesList.unshift(`APP/Software: ${opp.appOpportunity.type}`);
  }

  const discoveredOwner =
    audit.extractedContacts.ownerName ||
    resolveLocalOwnerName({
      owner_name: String(row.owner_name || ''),
      name: String(row.name || ''),
      email,
    });

  const ts = new Date().toISOString();
  let siteGdprStatus = '';
  let siteGdprCheckedAt = '';
  if (isItaly && finalWebsite && audit.presenceCategory !== 'B') {
    if (audit.gdprCompliance) {
      siteGdprStatus = audit.gdprCompliance.status;
      siteGdprCheckedAt = audit.gdprCompliance.checkedAt || ts;
    } else {
      siteGdprStatus = 'error';
      siteGdprCheckedAt = ts;
    }
  }

  const leadBreakdown = computeLeadScore({
    presenceCategory: audit.presenceCategory,
    websiteScore: audit.websiteScore,
    websiteUrl: finalWebsite,
    isHttps: audit.breakdown?.isHttps,
    hasViewportMeta: audit.breakdown?.hasViewportMeta,
    issues: audit.issues,
    sector: `${row.category} ${row.sector}`,
    email,
    phone,
    ownerName: discoveredOwner || String(row.owner_name || ''),
    facebookUrl,
    instagramUrl,
    contactFormUrl,
    priceMaxEur: opp.priceMaxEur,
    address: String(row.address || ''),
    city: String(row.city || ''),
    country: String(row.country || ''),
    appNeeded: opp.appOpportunity?.needed,
    costReductionOpportunity: audit.breakdown?.costReductionOpportunity,
  });

  db.prepare(
    `UPDATE businesses SET
      website_url = ?, domain = ?, presence_category = ?, website_score = ?, score_breakdown_json = ?,
      issues_json = ?, opportunities_json = ?, recommended_service = ?, recommended_category = ?,
      price_min_eur = ?, price_max_eur = ?, estimated_timeline = ?, lead_score = ?, lead_score_breakdown_json = ?,
      email = ?, phone = ?, contact_form_url = ?, facebook_url = ?, instagram_url = ?, linkedin_url = ?,
      contact_source = ?, contact_verified_at = ?, owner_name = CASE WHEN TRIM(COALESCE(owner_name, '')) = '' THEN ? ELSE owner_name END,
      crm_status = CASE WHEN crm_status = 'Nuovo lead' OR crm_status = 'Da analizzare' THEN 'Analizzato' ELSE crm_status END,
      ai_summary = ?, last_analyzed_at = ?, website_checked_at = ?, site_gdpr_status = ?, site_gdpr_checked_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    finalWebsite,
    normalizeDomain(finalWebsite),
    audit.presenceCategory,
    audit.websiteScore,
    audit.breakdown ? JSON.stringify(audit.breakdown) : '',
    JSON.stringify(audit.issues),
    JSON.stringify(opportunitiesList),
    opp.recommendedService,
    opp.recommendedCategory,
    opp.priceMinEur,
    opp.priceMaxEur,
    opp.timeline,
    leadBreakdown.total,
    JSON.stringify(leadBreakdown),
    email,
    phone,
    contactFormUrl,
    facebookUrl,
    instagramUrl,
    linkedinUrl,
    contactSource,
    email || phone ? ts : String(row.contact_verified_at || ''),
    discoveredOwner,
    opp.rationale,
    ts,
    ts,
    siteGdprStatus,
    siteGdprCheckedAt,
    ts,
    businessId
  );

  const websiteFound = !previousWebsite && Boolean(finalWebsite);
  const domainChanged = normalizeDomain(previousWebsite) !== normalizeDomain(finalWebsite);
  const statusChanged = previousPresence !== audit.presenceCategory || previousScore !== audit.websiteScore;
  const websiteUpdated = websiteFound || domainChanged || statusChanged;

  let regeneratedEmails = 0;
  if (websiteUpdated) {
    regeneratedEmails = await regenerateUnsentOutreachForBusiness(businessId);
  }

  logOperation(
    'WEBSITE_AUDIT',
    `Audit completato per ${row.name}: Categoria ${audit.presenceCategory}${audit.websiteScore !== null ? `, Score ${audit.websiteScore}/100` : ''}${regeneratedEmails > 0 ? `, ${regeneratedEmails} bozze email aggiornate` : ''}`,
    businessId
  );
  return { ok: true, websiteFound, websiteUpdated, regeneratedEmails };
}

export async function runSingleBusinessAudit(businessId: string, overrideWebsiteUrl?: string): Promise<boolean> {
  const res = await runSingleBusinessAuditDetailed(businessId, overrideWebsiteUrl);
  return res.ok;
}

// Persistent Full-Database Google & Multi-Engine Website Verification Queue (checks ALL businesses: without AND with website)
let missingSweepRunning = false;
let missingSweepPaused = false;
let missingSweepStopped = false;
let missingSweepProcessed = 0;
let missingSweepFound = 0;
let missingSweepVerifiedExisting = 0;
let missingSweepRegeneratedEmails = 0;
let missingSweepTotalInRun = 0;
let missingSweepStopReason = '';

export function getMissingWebsiteSweepStatus(): MissingWebsiteSweepStatus {
  const counts = db
    .prepare(
      `SELECT
         COUNT(*) as totalBusinesses,
         SUM(CASE WHEN website_url IS NULL OR website_url = '' THEN 1 ELSE 0 END) as totalWithoutWebsite,
         SUM(CASE WHEN website_checked_at IS NULL OR website_checked_at = '' THEN 1 ELSE 0 END) as pendingAll,
         SUM(CASE WHEN (website_url IS NULL OR website_url = '') AND (website_checked_at IS NULL OR website_checked_at = '') THEN 1 ELSE 0 END) as pendingWithoutWebsite,
         SUM(CASE WHEN (website_url IS NOT NULL AND website_url != '') AND (website_checked_at IS NULL OR website_checked_at = '') THEN 1 ELSE 0 END) as pendingWithWebsite
       FROM businesses`
    )
    .get() as {
    totalBusinesses: number;
    totalWithoutWebsite: number | null;
    pendingAll: number | null;
    pendingWithoutWebsite: number | null;
    pendingWithWebsite: number | null;
  };

  const googleCse = getServiceQuotaSnapshot('google_cse_free');

  return {
    pending: Number(counts?.pendingAll || 0),
    pendingWithoutWebsite: Number(counts?.pendingWithoutWebsite || 0),
    pendingWithWebsite: Number(counts?.pendingWithWebsite || 0),
    totalWithoutWebsite: Number(counts?.totalWithoutWebsite || 0),
    totalBusinesses: Number(counts?.totalBusinesses || 0),
    running: missingSweepRunning,
    paused: missingSweepPaused,
    processed: missingSweepProcessed,
    foundCount: missingSweepFound,
    verifiedExistingCount: missingSweepVerifiedExisting,
    regeneratedEmailsCount: missingSweepRegeneratedEmails,
    totalInRun: missingSweepTotalInRun,
    lastStopReason: missingSweepStopReason || undefined,
    googleCseConfigured: googleCse.configured,
    googleCseUsedToday: googleCse.requestsToday,
    googleCseDailyLimit: googleCse.dailyLimit,
  };
}

export function pauseMissingWebsiteSweepQueue(): MissingWebsiteSweepStatus {
  if (missingSweepRunning) {
    missingSweepPaused = true;
    logOperation('MISSING_SWEEP_PAUSE', 'Verifica siti web su Google messa in pausa dall\'utente');
  }
  return getMissingWebsiteSweepStatus();
}

export function resumeMissingWebsiteSweepQueue(): MissingWebsiteSweepStatus {
  if (missingSweepRunning) {
    missingSweepPaused = false;
    logOperation('MISSING_SWEEP_RESUME', 'Verifica siti web su Google ripresa');
    return getMissingWebsiteSweepStatus();
  }
  return startMissingWebsiteSweepQueue();
}

export function stopMissingWebsiteSweepQueue(): MissingWebsiteSweepStatus {
  if (missingSweepRunning) {
    missingSweepStopped = true;
    missingSweepPaused = false;
    missingSweepStopReason = 'Arrestata manualmente dall\'utente';
    logOperation('MISSING_SWEEP_STOP', 'Verifica siti web su Google arrestata dall\'utente');
  }
  return getMissingWebsiteSweepStatus();
}

export function startMissingWebsiteSweepQueue(options?: {
  recheckAll?: boolean;
  scope?: 'all' | 'without_website';
}): MissingWebsiteSweepStatus {
  const scope = options?.scope === 'without_website' ? 'without_website' : 'all';
  if (options?.recheckAll && !missingSweepRunning) {
    if (scope === 'without_website') {
      db.prepare("UPDATE businesses SET website_checked_at = '' WHERE website_url IS NULL OR website_url = ''").run();
      logOperation('MISSING_SWEEP_RESET', 'Azzerato stato verifica per ricontrollare i lead senza sito');
    } else {
      db.prepare("UPDATE businesses SET website_checked_at = ''").run();
      logOperation('MISSING_SWEEP_RESET', 'Azzerato stato verifica su TUTTE le aziende del database per nuova scansione completa');
    }
  }

  const status = getMissingWebsiteSweepStatus();
  if (missingSweepRunning) {
    missingSweepPaused = false;
    return status;
  }
  const relevantPending = scope === 'without_website' ? Number(status.pendingWithoutWebsite || 0) : status.pending;
  if (relevantPending === 0) {
    return status;
  }

  missingSweepRunning = true;
  missingSweepPaused = false;
  missingSweepStopped = false;
  missingSweepProcessed = 0;
  missingSweepFound = 0;
  missingSweepVerifiedExisting = 0;
  missingSweepRegeneratedEmails = 0;
  missingSweepTotalInRun = relevantPending;
  missingSweepStopReason = '';
  logOperation(
    'MISSING_SWEEP_START',
    scope === 'without_website'
      ? `Avviata verifica DuckDuckGo & motori 0 € su ${relevantPending} aziende senza sito web`
      : `Avviata verifica automatica siti web (DuckDuckGo + Google CSE max 90/g + motori 0 €) su ${status.pending} aziende (${status.pendingWithoutWebsite || 0} senza sito, ${status.pendingWithWebsite || 0} con sito)`
  );

  (async () => {
    let googleCapNoticeLogged = false;
    try {
      while (!missingSweepStopped) {
        while (missingSweepPaused && !missingSweepStopped) {
          await politeDelay(400);
        }
        if (missingSweepStopped) break;

        const googleSnap = getServiceQuotaSnapshot('google_cse_free');
        if (googleSnap.configured && googleSnap.remainingToday <= 0 && !googleCapNoticeLogged) {
          googleCapNoticeLogged = true;
          missingSweepStopReason = `Buffer gratuito Google (${googleSnap.dailyLimit}/100 al giorno) raggiunto: Google CSE fermato in sicurezza, prosecuzione con i motori 0 €.`;
          logOperation('GOOGLE_CSE_SAFE_STOP', missingSweepStopReason);
        }

        const searxQuota = assertQuotaAvailable('searxng_public');
        const ddgQuota = assertQuotaAvailable('duckduckgo');
        const googleQuota = googleSnap.configured ? assertQuotaAvailable('google_cse_free') : { allowed: false };
        if (!searxQuota.allowed && !ddgQuota.allowed && !googleQuota.allowed) {
          missingSweepStopReason = 'Limite giornaliero gratuito ricerca web raggiunto: riprenderà automaticamente domani.';
          logOperation('MISSING_SWEEP_QUOTA', missingSweepStopReason);
          break;
        }

        const whereClause =
          scope === 'without_website'
            ? "(website_url IS NULL OR website_url = '') AND (website_checked_at IS NULL OR website_checked_at = '')"
            : "(website_checked_at IS NULL OR website_checked_at = '')";

        const batch = db
          .prepare(
            `SELECT id, name, city, country, email, phone, address, website_url, website_score, last_analyzed_at, site_gdpr_checked_at
             FROM businesses
             WHERE ${whereClause}
             ORDER BY
               CASE
                 WHEN (website_url IS NULL OR website_url = '') AND TRIM(COALESCE(email, '')) != '' THEN 0
                 WHEN (website_url IS NULL OR website_url = '') THEN 1
                 ELSE 2
               END ASC,
               lead_score DESC,
               created_at DESC
             LIMIT 3`
          )
          .all() as Array<{
          id: string;
          name: string;
          city: string;
          country: string;
          email: string;
          phone: string;
          address: string;
          website_url: string;
          website_score: number | null;
          last_analyzed_at: string;
          site_gdpr_checked_at: string;
        }>;

        if (batch.length === 0) break;

        await Promise.allSettled(
          batch.map(async (b) => {
            if (missingSweepStopped) return;
            const checkResult = await verifyBusinessWebsiteComprehensive({
              name: b.name,
              city: b.city,
              country: b.country,
              email: b.email,
              phone: b.phone,
              address: b.address,
              existingWebsiteUrl: b.website_url,
              preferDuckDuckGo: true,
            });
            const nowIso = new Date().toISOString();

            if (checkResult.action === 'discovered' && checkResult.url) {
              const auditRes = await runSingleBusinessAuditDetailed(b.id, checkResult.url);
              missingSweepFound += 1;
              missingSweepRegeneratedEmails += auditRes.regeneratedEmails;
              logOperation(
                'WEBSITE_DISCOVERED_GOOGLE',
                `Scoperto sito web reale per ${b.name} (${checkResult.method}): ${checkResult.url}`,
                b.id
              );
            } else if (checkResult.action === 'replaced_existing' && checkResult.url) {
              const auditRes = await runSingleBusinessAuditDetailed(b.id, checkResult.url);
              missingSweepVerifiedExisting += 1;
              missingSweepRegeneratedEmails += auditRes.regeneratedEmails;
              logOperation(
                'WEBSITE_UPDATED_GOOGLE',
                `Aggiornato sito web per ${b.name} (${checkResult.method}): ${checkResult.url}`,
                b.id
              );
            } else if (checkResult.action === 'verified_existing') {
              const needsAudit =
                b.website_score === null ||
                !b.last_analyzed_at ||
                (isItalyCountry(b.country) && !b.site_gdpr_checked_at);
              if (needsAudit) {
                const auditRes = await runSingleBusinessAuditDetailed(b.id, checkResult.url || b.website_url);
                missingSweepRegeneratedEmails += auditRes.regeneratedEmails;
              } else {
                const canonical = checkResult.url || b.website_url;
                db.prepare(
                  'UPDATE businesses SET website_url = ?, domain = ?, website_checked_at = ?, updated_at = ? WHERE id = ?'
                ).run(canonical, normalizeDomain(canonical), nowIso, nowIso, b.id);
              }
              missingSweepVerifiedExisting += 1;
            } else if (checkResult.action === 'broken_existing') {
              const auditRes = await runSingleBusinessAuditDetailed(b.id, b.website_url);
              missingSweepRegeneratedEmails += auditRes.regeneratedEmails;
              missingSweepVerifiedExisting += 1;
            } else {
              // confirmed_none
              if (b.website_url) {
                const auditRes = await runSingleBusinessAuditDetailed(b.id, '');
                missingSweepRegeneratedEmails += auditRes.regeneratedEmails;
              } else {
                db.prepare('UPDATE businesses SET website_checked_at = ?, updated_at = ? WHERE id = ?').run(
                  nowIso,
                  nowIso,
                  b.id
                );
              }
            }

            missingSweepProcessed += 1;
          })
        );

        const nextStatus = getMissingWebsiteSweepStatus();
        missingSweepTotalInRun = missingSweepProcessed + nextStatus.pending;
        await politeDelay(140);
      }

      logOperation(
        'MISSING_SWEEP_DONE',
        `Verifica completata su ${missingSweepProcessed} aziende: ${missingSweepFound} nuovi siti trovati, ${missingSweepVerifiedExisting} siti esistenti verificati, ${missingSweepRegeneratedEmails} bozze email rigenerate`
      );
      startItalySalesGdprSweepQueue();
    } finally {
      missingSweepRunning = false;
      missingSweepPaused = false;
      missingSweepStopped = false;
    }
  })();

  return getMissingWebsiteSweepStatus();
}

export async function verifyMissingWebsitesBatch(maxCount = 20): Promise<{
  checked: number;
  foundCount: number;
  updatedNames: string[];
}> {
  const limit = Math.max(1, Math.min(40, Math.round(maxCount)));
  const candidates = db
    .prepare(
      `SELECT id, name, city, country, email, phone, address, website_url
       FROM businesses
       WHERE (website_checked_at IS NULL OR website_checked_at = '')
       ORDER BY
         CASE WHEN (website_url IS NULL OR website_url = '') THEN 0 ELSE 1 END ASC,
         CASE WHEN email != '' THEN 0 ELSE 1 END ASC,
         lead_score DESC
       LIMIT ?`
    )
    .all(limit) as Array<{
    id: string;
    name: string;
    city: string;
    country: string;
    email: string;
    phone: string;
    address: string;
    website_url: string;
  }>;

  let foundCount = 0;
  const updatedNames: string[] = [];

  await runWithConcurrency(candidates, 3, async (b) => {
    const checkResult = await verifyBusinessWebsiteComprehensive({
      name: b.name,
      city: b.city,
      country: b.country,
      email: b.email,
      phone: b.phone,
      address: b.address,
      existingWebsiteUrl: b.website_url,
      preferDuckDuckGo: true,
    });
    const nowIso = new Date().toISOString();
    if ((checkResult.action === 'discovered' || checkResult.action === 'replaced_existing') && checkResult.url) {
      await runSingleBusinessAuditDetailed(b.id, checkResult.url);
      foundCount++;
      updatedNames.push(`${b.name} (${checkResult.url})`);
    } else if (checkResult.action === 'verified_existing') {
      const canonical = checkResult.url || b.website_url;
      if (isItalyCountry(b.country) && canonical) {
        await runSingleBusinessAuditDetailed(b.id, canonical);
      } else {
        db.prepare('UPDATE businesses SET website_url = ?, domain = ?, website_checked_at = ?, updated_at = ? WHERE id = ?').run(
          canonical,
          normalizeDomain(canonical),
          nowIso,
          nowIso,
          b.id
        );
      }
    } else {
      db.prepare('UPDATE businesses SET website_checked_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, b.id);
    }
  });

  logOperation(
    'MISSING_WEBSITE_SWEEP',
    `Verifica siti web completata su ${candidates.length} aziende: trovati/aggiornati ${foundCount} siti web reali`
  );
  startItalySalesGdprSweepQueue();

  return {
    checked: candidates.length,
    foundCount,
    updatedNames,
  };
}

export async function findWebsiteForSingleBusinessWithDdg(businessId: string): Promise<{
  ok: boolean;
  action?: 'discovered' | 'confirmed_none' | 'verified_existing' | 'replaced_existing' | 'broken_existing';
  url?: string;
  method?: string;
  regeneratedEmails?: number;
}> {
  const row = db
    .prepare('SELECT id, name, city, country, email, phone, address, website_url FROM businesses WHERE id = ?')
    .get(businessId) as
    | {
        id: string;
        name: string;
        city: string;
        country: string;
        email: string;
        phone: string;
        address: string;
        website_url: string;
      }
    | undefined;

  if (!row) {
    return { ok: false };
  }

  const checkResult = await verifyBusinessWebsiteComprehensive({
    name: row.name,
    city: row.city,
    country: row.country,
    email: row.email,
    phone: row.phone,
    address: row.address,
    existingWebsiteUrl: row.website_url,
    preferDuckDuckGo: true,
  });

  const nowIso = new Date().toISOString();
  let regeneratedEmails = 0;

  if ((checkResult.action === 'discovered' || checkResult.action === 'replaced_existing') && checkResult.url) {
    const auditRes = await runSingleBusinessAuditDetailed(row.id, checkResult.url);
    regeneratedEmails = auditRes.regeneratedEmails;
    logOperation(
      'WEBSITE_DISCOVERED_DDG',
      `DuckDuckGo & ricerca 0 €: trovato sito web per ${row.name} (${checkResult.method || 'DuckDuckGo'}): ${checkResult.url}`,
      row.id
    );
  } else if (checkResult.action === 'verified_existing') {
    const canonical = checkResult.url || row.website_url;
    const auditRes = await runSingleBusinessAuditDetailed(row.id, canonical);
    regeneratedEmails = auditRes.regeneratedEmails;
  } else if (checkResult.action === 'broken_existing') {
    const auditRes = await runSingleBusinessAuditDetailed(row.id, row.website_url);
    regeneratedEmails = auditRes.regeneratedEmails;
  } else {
    if (row.website_url) {
      const auditRes = await runSingleBusinessAuditDetailed(row.id, '');
      regeneratedEmails = auditRes.regeneratedEmails;
    } else {
      db.prepare('UPDATE businesses SET website_checked_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, row.id);
    }
  }

  return {
    ok: true,
    action: checkResult.action,
    url: checkResult.url || '',
    method: checkResult.method || '',
    regeneratedEmails,
  };
}

// Automatic GDPR Website Compliance Queue — Strictly ONLY for Italian Sales leads that have a website
let gdprSweepRunning = false;
let gdprSweepProcessed = 0;
let gdprSweepCompliant = 0;
let gdprSweepIssues = 0;
let gdprSweepErrors = 0;
let gdprSweepTotalInRun = 0;

export interface ItalySalesGdprStatus {
  running: boolean;
  processed: number;
  compliantCount: number;
  nonCompliantCount: number;
  errorCount: number;
  pending: number;
  totalWithWebsite: number;
  totalInRun: number;
}

export function getItalySalesGdprStatus(): ItalySalesGdprStatus {
  const row = db
    .prepare(
      `SELECT
         COUNT(*) as totalWithWebsite,
         SUM(CASE WHEN site_gdpr_checked_at IS NULL OR site_gdpr_checked_at = '' THEN 1 ELSE 0 END) as pending,
         SUM(CASE WHEN site_gdpr_status = 'compliant' THEN 1 ELSE 0 END) as compliantCount,
         SUM(CASE WHEN site_gdpr_status IN ('non_compliant', 'partial') THEN 1 ELSE 0 END) as nonCompliantCount,
         SUM(CASE WHEN site_gdpr_status = 'error' THEN 1 ELSE 0 END) as errorCount
       FROM businesses
       WHERE LOWER(TRIM(country)) IN ('italia', 'italy')
         AND TRIM(COALESCE(website_url, '')) != ''
         AND (presence_category = 'A' OR lead_score > 95)
         AND do_not_contact = 0
         AND crm_status != 'Da non ricontattare'`
    )
    .get() as {
    totalWithWebsite: number;
    pending: number | null;
    compliantCount: number | null;
    nonCompliantCount: number | null;
    errorCount: number | null;
  };

  return {
    running: gdprSweepRunning,
    processed: gdprSweepProcessed,
    compliantCount: Number(row?.compliantCount || 0),
    nonCompliantCount: Number(row?.nonCompliantCount || 0),
    errorCount: Number(row?.errorCount || 0),
    pending: Number(row?.pending || 0),
    totalWithWebsite: Number(row?.totalWithWebsite || 0),
    totalInRun: gdprSweepTotalInRun,
  };
}

export function startItalySalesGdprSweepQueue(options?: { recheckAll?: boolean }): ItalySalesGdprStatus {
  if (options?.recheckAll && !gdprSweepRunning) {
    db.prepare(
      `UPDATE businesses
       SET site_gdpr_checked_at = ''
       WHERE LOWER(TRIM(country)) IN ('italia', 'italy')
         AND TRIM(COALESCE(website_url, '')) != ''
         AND (presence_category = 'A' OR lead_score > 95)`
    ).run();
    logOperation('ITALY_SALES_GDPR_RESET', 'Azzerata coda verifica GDPR siti web per Sales Italia');
  }

  const status = getItalySalesGdprStatus();
  if (gdprSweepRunning || status.pending === 0) {
    return status;
  }

  gdprSweepRunning = true;
  gdprSweepProcessed = 0;
  gdprSweepCompliant = 0;
  gdprSweepIssues = 0;
  gdprSweepErrors = 0;
  gdprSweepTotalInRun = status.pending;

  logOperation(
    'ITALY_SALES_GDPR_START',
    `Avviata verifica automatica conformità GDPR siti web su ${status.pending} aziende Sales Italia con sito`
  );

  (async () => {
    try {
      while (true) {
        const httpQuota = assertQuotaAvailable('http_analyzer');
        if (!httpQuota.allowed) {
          logOperation('ITALY_SALES_GDPR_QUOTA', 'Limite giornaliero gratuito analisi HTTP raggiunto durante verifica GDPR Sales Italia.');
          break;
        }

        const batch = db
          .prepare(
            `SELECT id, website_url
             FROM businesses
             WHERE LOWER(TRIM(country)) IN ('italia', 'italy')
               AND TRIM(COALESCE(website_url, '')) != ''
               AND (presence_category = 'A' OR lead_score > 95)
               AND do_not_contact = 0
               AND crm_status != 'Da non ricontattare'
               AND (site_gdpr_checked_at IS NULL OR site_gdpr_checked_at = '')
             ORDER BY lead_score DESC, updated_at DESC
             LIMIT 9`
          )
          .all() as Array<{ id: string; website_url: string }>;

        if (batch.length === 0) break;

        await runWithConcurrency(batch, 3, async (item) => {
          const ts = new Date().toISOString();
          try {
            await runSingleBusinessAuditDetailed(item.id, item.website_url);
            const updated = db
              .prepare('SELECT site_gdpr_status FROM businesses WHERE id = ?')
              .get(item.id) as { site_gdpr_status?: string } | undefined;
            const st = updated?.site_gdpr_status || '';
            if (st === 'compliant') {
              gdprSweepCompliant += 1;
            } else if (st === 'non_compliant' || st === 'partial') {
              gdprSweepIssues += 1;
            } else {
              gdprSweepErrors += 1;
            }
          } catch {
            db.prepare(
              'UPDATE businesses SET site_gdpr_status = ?, site_gdpr_checked_at = ?, updated_at = ? WHERE id = ?'
            ).run('error', ts, ts, item.id);
            gdprSweepErrors += 1;
          } finally {
            gdprSweepProcessed += 1;
          }
        });

        const nextStatus = getItalySalesGdprStatus();
        gdprSweepTotalInRun = gdprSweepProcessed + nextStatus.pending;
        await politeDelay(60);
      }

      logOperation(
        'ITALY_SALES_GDPR_DONE',
        `Verifica GDPR Sales Italia completata (${gdprSweepProcessed} siti): ${gdprSweepCompliant} conformi, ${gdprSweepIssues} con criticità GDPR, ${gdprSweepErrors} errori`
      );
    } finally {
      gdprSweepRunning = false;
    }
  })();

  return getItalySalesGdprStatus();
}

export async function runSingleItalySalesGdprCheck(businessId: string): Promise<{
  ok: boolean;
  error?: string;
  site_gdpr_status?: SiteGdprStatus;
  site_gdpr_checked_at?: string;
}> {
  const row = db
    .prepare('SELECT id, country, website_url FROM businesses WHERE id = ?')
    .get(businessId) as { id: string; country: string; website_url: string } | undefined;
  if (!row) {
    return { ok: false, error: 'Azienda non trovata' };
  }
  if (!isItalyCountry(row.country)) {
    return { ok: false, error: 'Il controllo GDPR sito è riservato alle aziende Sales in Italia' };
  }
  const websiteUrl = String(row.website_url || '').trim();
  if (!websiteUrl) {
    return { ok: false, error: 'Nessun sito web presente da verificare' };
  }

  await runSingleBusinessAuditDetailed(businessId, websiteUrl);
  const updated = db
    .prepare('SELECT site_gdpr_status, site_gdpr_checked_at FROM businesses WHERE id = ?')
    .get(businessId) as { site_gdpr_status?: string; site_gdpr_checked_at?: string } | undefined;

  return {
    ok: true,
    site_gdpr_status: (updated?.site_gdpr_status || 'error') as SiteGdprStatus,
    site_gdpr_checked_at: updated?.site_gdpr_checked_at || new Date().toISOString(),
  };
}

// Persistent Contact Verification (Email DNS MX + Phone Prefix/Format) & Cleanup Queue
const PROTECTED_CONTACT_CRM_STATUSES = new Set<CRMStatus>(['Cliente', 'Interessato', 'Ha risposto']);

let contactCleanupRunning = false;
let contactCleanupPaused = false;
let contactCleanupStopped = false;
let contactCleanupProcessed = 0;
let contactCleanupKeptValid = 0;
let contactCleanupRecoveredFromSite = 0;
let contactCleanupClearedInvalidField = 0;
let contactCleanupDeletedCount = 0;
let contactCleanupTotalInRun = 0;
let contactCleanupLastDeletedNames: string[] = [];
let contactCleanupStopReason = '';

export async function verifyAndCleanSingleBusinessContacts(businessId: string): Promise<{
  ok: boolean;
  action: 'kept_valid' | 'recovered' | 'cleared_field' | 'deleted' | 'not_found';
  businessName?: string;
  email?: string;
  phone?: string;
  reasons?: string[];
}> {
  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as Record<string, unknown> | undefined;
  if (!row) {
    return { ok: false, action: 'not_found' };
  }

  const businessName = String(row.name || '');
  const prevEmail = String(row.email || '').trim();
  const prevPhone = String(row.phone || '').trim();
  const crmStatus = String(row.crm_status || 'Nuovo lead') as CRMStatus;
  const websiteUrl = String(row.website_url || '').trim();
  const country = String(row.country || '').trim();

  const check = await validateAndRecoverBusinessContacts({
    email: prevEmail,
    phone: prevPhone,
    country,
    websiteUrl,
    tryWebsiteRecovery: true,
  });

  const nowIso = new Date().toISOString();

  // If transient DNS glitch occurred, do not falsely delete; wait for recheck later
  if (!check.hasAnyValidContact && check.transientDnsHold) {
    db.prepare('UPDATE businesses SET contact_checked_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, businessId);
    return { ok: true, action: 'kept_valid', businessName, email: prevEmail, phone: prevPhone, reasons: check.reasons };
  }

  // Delete business if BOTH email and phone are invalid/absent (protect active Clients/Interested/Replied leads)
  if (!check.hasAnyValidContact) {
    if (PROTECTED_CONTACT_CRM_STATUSES.has(crmStatus)) {
      db.prepare('UPDATE businesses SET contact_checked_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, businessId);
      return { ok: true, action: 'kept_valid', businessName, email: prevEmail, phone: prevPhone, reasons: check.reasons };
    }
    const deleteReason =
      check.reasons.length > 0
        ? check.reasons.join(' · ')
        : 'Nessuna email DNS MX né telefono valido (anche dopo controllo sito web)';
    archiveAndDeleteBusiness(businessId, {
      source: 'contact_cleanup',
      reason: deleteReason,
    });
    logOperation(
      'CONTACT_CLEANUP_DELETE',
      `Spostata nella Lista Eliminate "${businessName}" (${String(row.city || '')}): ${deleteReason}`,
      businessId
    );
    return {
      ok: true,
      action: 'deleted',
      businessName,
      reasons: check.reasons,
    };
  }

  // At least one valid contact exists -> clean invalid field / apply recovered contacts & recalculate score
  const emailChanged = check.email !== prevEmail;
  const phoneChanged = check.phone !== prevPhone;

  let presenceCategory = (String(row.presence_category || 'H') as PresenceCategory);
  let websiteScore = typeof row.website_score === 'number' ? row.website_score : null;
  let scoreBreakdownJson = String(row.score_breakdown_json || '');
  let issuesJson = String(row.issues_json || '[]');
  let contactFormUrl = String(row.contact_form_url || '');
  let facebookUrl = String(row.facebook_url || '');
  let instagramUrl = String(row.instagram_url || '');
  let linkedinUrl = String(row.linkedin_url || '');
  let contactSource = String(row.contact_source || '');
  let lastAnalyzedAt = String(row.last_analyzed_at || '');
  let finalWebsiteUrl = websiteUrl;
  let discoveredOwner = String(row.owner_name || '');

  let parsedBreakdown = null;
  try {
    parsedBreakdown = scoreBreakdownJson ? JSON.parse(scoreBreakdownJson) : null;
  } catch {
    parsedBreakdown = null;
  }
  let parsedIssues: string[] = [];
  try {
    parsedIssues = JSON.parse(issuesJson);
  } catch {
    parsedIssues = [];
  }

  if (check.siteAudit) {
    presenceCategory = check.siteAudit.presenceCategory;
    websiteScore = check.siteAudit.websiteScore;
    parsedBreakdown = check.siteAudit.breakdown;
    scoreBreakdownJson = parsedBreakdown ? JSON.stringify(parsedBreakdown) : scoreBreakdownJson;
    parsedIssues = check.siteAudit.issues;
    issuesJson = JSON.stringify(parsedIssues);
    finalWebsiteUrl = check.siteAudit.finalUrl || finalWebsiteUrl;
    contactFormUrl = check.siteAudit.extractedContacts.contactFormUrl || contactFormUrl;
    facebookUrl = facebookUrl || check.siteAudit.extractedContacts.facebookUrl;
    instagramUrl = instagramUrl || check.siteAudit.extractedContacts.instagramUrl;
    linkedinUrl = linkedinUrl || check.siteAudit.extractedContacts.linkedinUrl;
    if (check.siteAudit.extractedContacts.source) contactSource = check.siteAudit.extractedContacts.source;
    lastAnalyzedAt = nowIso;
    if (!discoveredOwner && check.siteAudit.extractedContacts.ownerName) {
      discoveredOwner = check.siteAudit.extractedContacts.ownerName;
    }
  }

  if (!discoveredOwner) {
    discoveredOwner = resolveLocalOwnerName({
      owner_name: discoveredOwner,
      name: businessName,
      email: check.email,
    });
  }

  const opp = evaluateOpportunityAndPricing({
    name: businessName,
    category: String(row.category || ''),
    sector: String(row.sector || ''),
    country,
    city: String(row.city || ''),
    presenceCategory,
    websiteScore,
    breakdown: parsedBreakdown,
    issues: parsedIssues,
  });

  const leadBd = computeLeadScore({
    presenceCategory,
    websiteScore,
    websiteUrl: finalWebsiteUrl,
    isHttps: parsedBreakdown?.isHttps,
    hasViewportMeta: parsedBreakdown?.hasViewportMeta,
    issues: parsedIssues,
    sector: `${row.category || ''} ${row.sector || ''}`,
    email: check.email,
    phone: check.phone,
    ownerName: discoveredOwner,
    facebookUrl,
    instagramUrl,
    contactFormUrl,
    priceMaxEur: opp.priceMaxEur,
    address: String(row.address || ''),
    city: String(row.city || ''),
    country,
    appNeeded: opp.appOpportunity?.needed,
    costReductionOpportunity: parsedBreakdown?.costReductionOpportunity,
  });

  db.prepare(
    `UPDATE businesses SET
       website_url = ?, domain = ?, presence_category = ?, website_score = ?, score_breakdown_json = ?, issues_json = ?,
       email = ?, phone = ?, contact_form_url = ?, facebook_url = ?, instagram_url = ?, linkedin_url = ?,
       contact_source = ?, contact_verified_at = ?, contact_checked_at = ?, owner_name = ?,
       lead_score = ?, lead_score_breakdown_json = ?, last_analyzed_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    finalWebsiteUrl,
    normalizeDomain(finalWebsiteUrl),
    presenceCategory,
    websiteScore,
    scoreBreakdownJson,
    issuesJson,
    check.email,
    check.phone,
    contactFormUrl,
    facebookUrl,
    instagramUrl,
    linkedinUrl,
    check.recoveredFromSite ? (contactSource || 'Recupero automatico dal sito web') : contactSource,
    nowIso,
    nowIso,
    discoveredOwner,
    leadBd.total,
    JSON.stringify(leadBd),
    lastAnalyzedAt,
    nowIso,
    businessId
  );

  if (emailChanged) {
    if (!check.email) {
      db.prepare(
        "DELETE FROM outreach_messages WHERE business_id = ? AND channel = 'email' AND status IN ('draft', 'pending_approval', 'approved')"
      ).run(businessId);
    } else {
      await regenerateUnsentOutreachForBusiness(businessId);
    }
  }

  const action: 'kept_valid' | 'recovered' | 'cleared_field' = check.recoveredFromSite
    ? 'recovered'
    : (check.clearedEmail || check.clearedPhone || emailChanged || phoneChanged)
      ? 'cleared_field'
      : 'kept_valid';

  return {
    ok: true,
    action,
    businessName,
    email: check.email,
    phone: check.phone,
    reasons: check.reasons,
  };
}

export function getContactCleanupStatus(): ContactCleanupStatus {
  const counts = db
    .prepare(
      `SELECT
         COUNT(*) as totalBusinesses,
         SUM(CASE WHEN contact_checked_at IS NULL OR contact_checked_at = '' THEN 1 ELSE 0 END) as pending,
         SUM(CASE WHEN TRIM(COALESCE(email, '')) != '' AND email LIKE '%@%.%' THEN 1 ELSE 0 END) as withValidEmail,
         SUM(CASE WHEN TRIM(COALESCE(phone, '')) != '' THEN 1 ELSE 0 END) as withValidPhone,
         SUM(CASE WHEN TRIM(COALESCE(email, '')) = '' AND TRIM(COALESCE(phone, '')) = '' THEN 1 ELSE 0 END) as uncontactableCount
       FROM businesses`
    )
    .get() as {
    totalBusinesses: number;
    pending: number | null;
    withValidEmail: number | null;
    withValidPhone: number | null;
    uncontactableCount: number | null;
  };

  const archiveCountRow = db
    .prepare('SELECT COUNT(*) as c FROM deleted_businesses')
    .get() as { c: number } | undefined;

  return {
    pending: Number(counts?.pending || 0),
    totalBusinesses: Number(counts?.totalBusinesses || 0),
    withValidEmail: Number(counts?.withValidEmail || 0),
    withValidPhone: Number(counts?.withValidPhone || 0),
    uncontactableCount: Number(counts?.uncontactableCount || 0),
    running: contactCleanupRunning,
    paused: contactCleanupPaused,
    processed: contactCleanupProcessed,
    keptValidCount: contactCleanupKeptValid,
    recoveredFromSiteCount: contactCleanupRecoveredFromSite,
    clearedInvalidFieldCount: contactCleanupClearedInvalidField,
    deletedBusinessesCount: contactCleanupDeletedCount,
    totalInRun: contactCleanupTotalInRun,
    lastDeletedNames: contactCleanupLastDeletedNames,
    lastStopReason: contactCleanupStopReason || undefined,
    deletedArchiveCount: Number(archiveCountRow?.c || 0),
  };
}

export function pauseContactCleanupQueue(): ContactCleanupStatus {
  if (contactCleanupRunning) {
    contactCleanupPaused = true;
    logOperation('CONTACT_CLEANUP_PAUSE', 'Verifica contatti email/telefoni messa in pausa dall\'utente');
  }
  return getContactCleanupStatus();
}

export function resumeContactCleanupQueue(): ContactCleanupStatus {
  if (contactCleanupRunning) {
    contactCleanupPaused = false;
    logOperation('CONTACT_CLEANUP_RESUME', 'Verifica contatti email/telefoni ripresa');
    return getContactCleanupStatus();
  }
  return startContactCleanupQueue();
}

export function stopContactCleanupQueue(): ContactCleanupStatus {
  if (contactCleanupRunning) {
    contactCleanupStopped = true;
    contactCleanupPaused = false;
    contactCleanupStopReason = 'Arrestata manualmente dall\'utente';
    logOperation('CONTACT_CLEANUP_STOP', 'Verifica contatti email/telefoni arrestata dall\'utente');
  }
  return getContactCleanupStatus();
}

export function startContactCleanupQueue(options?: { recheckAll?: boolean }): ContactCleanupStatus {
  if (options?.recheckAll && !contactCleanupRunning) {
    db.prepare("UPDATE businesses SET contact_checked_at = ''").run();
    logOperation('CONTACT_CLEANUP_RESET', 'Azzerato stato verifica contatti per ricontrollare tutto il database');
  }

  const status = getContactCleanupStatus();
  if (contactCleanupRunning) {
    contactCleanupPaused = false;
    return status;
  }
  if (status.pending === 0) {
    return status;
  }

  contactCleanupRunning = true;
  contactCleanupPaused = false;
  contactCleanupStopped = false;
  contactCleanupProcessed = 0;
  contactCleanupKeptValid = 0;
  contactCleanupRecoveredFromSite = 0;
  contactCleanupClearedInvalidField = 0;
  contactCleanupDeletedCount = 0;
  contactCleanupTotalInRun = status.pending;
  contactCleanupLastDeletedNames = [];
  contactCleanupStopReason = '';

  logOperation(
    'CONTACT_CLEANUP_START',
    `Avviata verifica automatica contatti (Email DNS MX + Telefoni + recupero sito) su ${status.pending} aziende`
  );

  (async () => {
    try {
      while (!contactCleanupStopped) {
        while (contactCleanupPaused && !contactCleanupStopped) {
          await politeDelay(350);
        }
        if (contactCleanupStopped) break;

        const batch = db
          .prepare(
            `SELECT id
             FROM businesses
             WHERE (contact_checked_at IS NULL OR contact_checked_at = '')
             ORDER BY
               CASE WHEN TRIM(COALESCE(website_url, '')) != '' THEN 0 ELSE 1 END ASC,
               CASE WHEN TRIM(COALESCE(email, '')) != '' OR TRIM(COALESCE(phone, '')) != '' THEN 0 ELSE 1 END ASC,
               lead_score DESC
             LIMIT 24`
          )
          .all() as Array<{ id: string }>;

        if (batch.length === 0) break;

        await runWithConcurrency(batch, 8, async (item) => {
          if (contactCleanupStopped) return;
          while (contactCleanupPaused && !contactCleanupStopped) {
            await politeDelay(250);
          }
          if (contactCleanupStopped) return;

          const res = await verifyAndCleanSingleBusinessContacts(item.id);
          contactCleanupProcessed += 1;
          if (res.action === 'deleted') {
            contactCleanupDeletedCount += 1;
            if (res.businessName) {
              contactCleanupLastDeletedNames = [res.businessName, ...contactCleanupLastDeletedNames].slice(0, 8);
            }
          } else if (res.action === 'recovered') {
            contactCleanupRecoveredFromSite += 1;
          } else if (res.action === 'cleared_field') {
            contactCleanupClearedInvalidField += 1;
          } else if (res.action === 'kept_valid') {
            contactCleanupKeptValid += 1;
          }
        });

        const remainingRow = db
          .prepare("SELECT COUNT(*) as pending FROM businesses WHERE (contact_checked_at IS NULL OR contact_checked_at = '')")
          .get() as { pending: number };
        contactCleanupTotalInRun = contactCleanupProcessed + Number(remainingRow?.pending || 0);

        await politeDelay(25);
      }

      logOperation(
        'CONTACT_CLEANUP_DONE',
        `Pulizia contatti completata (${contactCleanupProcessed} verificate): ${contactCleanupRecoveredFromSite} recuperate da sito, ${contactCleanupClearedInvalidField} campi errati puliti, ${contactCleanupDeletedCount} aziende irraggiungibili eliminate`
      );
    } finally {
      contactCleanupRunning = false;
      contactCleanupPaused = false;
      contactCleanupStopped = false;
    }
  })();

  return getContactCleanupStatus();
}

export interface LeadScoreRecalculationSummary {
  totalBusinesses: number;
  updatedCount: number;
  skippedManualCount: number;
  aPlusCount: number;
  withWebsiteCount: number;
  avgScore: number;
}

export function recalculateAllLeadScores(options?: {
  respectManualOverrides?: boolean;
  logResult?: boolean;
}): LeadScoreRecalculationSummary {
  const respectManualOverrides = options?.respectManualOverrides !== false;
  const rows = db
    .prepare(
      `SELECT id, name, category, sector, country, city, address, website_url, presence_category,
              website_score, score_breakdown_json, issues_json, recommended_category, price_max_eur,
              email, phone, owner_name, contact_form_url, facebook_url, instagram_url,
              site_gdpr_status, lead_score, lead_score_breakdown_json
       FROM businesses`
    )
    .all() as Array<Record<string, unknown>>;

  const updateStmt = db.prepare(
    'UPDATE businesses SET lead_score = ?, lead_score_breakdown_json = ?, updated_at = ? WHERE id = ?'
  );

  let updatedCount = 0;
  let skippedManualCount = 0;
  let aPlusCount = 0;
  let withWebsiteCount = 0;
  let scoreSum = 0;
  const nowIso = new Date().toISOString();

  const runTx = db.transaction(() => {
    for (const r of rows) {
      let existingLeadBd: { manualOverride?: boolean } | null = null;
      try {
        if (typeof r.lead_score_breakdown_json === 'string' && r.lead_score_breakdown_json.trim()) {
          existingLeadBd = JSON.parse(r.lead_score_breakdown_json) as { manualOverride?: boolean };
        }
      } catch {
        existingLeadBd = null;
      }

      const currentScore = Number(r.lead_score || 0);
      if (respectManualOverrides && existingLeadBd?.manualOverride) {
        skippedManualCount += 1;
        if (currentScore > 95) aPlusCount += 1;
        if (String(r.website_url || '').trim()) withWebsiteCount += 1;
        scoreSum += currentScore;
        continue;
      }

      let scoreBreakdown: WebsiteScoreBreakdown | null = null;
      try {
        if (typeof r.score_breakdown_json === 'string' && r.score_breakdown_json.trim()) {
          scoreBreakdown = JSON.parse(r.score_breakdown_json) as WebsiteScoreBreakdown;
        }
      } catch {
        scoreBreakdown = null;
      }

      let issues: string[] = [];
      try {
        if (typeof r.issues_json === 'string' && r.issues_json.trim()) {
          const parsed = JSON.parse(r.issues_json);
          if (Array.isArray(parsed)) issues = parsed.map(String);
        }
      } catch {
        issues = [];
      }

      const presenceCategory = (String(r.presence_category || 'H') as PresenceCategory);
      const websiteScore = typeof r.website_score === 'number' ? r.website_score : null;
      const websiteUrl = String(r.website_url || '').trim();
      const country = String(r.country || '');
      const city = String(r.city || '');
      const category = String(r.category || '');
      const sector = String(r.sector || '');

      let priceMaxEur = Number(r.price_max_eur || 0);
      let appNeeded = String(r.recommended_category || '') === 'custom_app';
      const costReductionOpportunity =
        Boolean(scoreBreakdown?.costReductionOpportunity) ||
        String(r.recommended_category || '') === 'cost_reduction';

      if (priceMaxEur <= 0) {
        const opp = evaluateOpportunityAndPricing({
          name: String(r.name || ''),
          category,
          sector,
          country,
          city,
          presenceCategory,
          websiteScore,
          breakdown: scoreBreakdown,
          issues,
        });
        priceMaxEur = opp.priceMaxEur;
        appNeeded = appNeeded || Boolean(opp.appOpportunity?.needed);
      }

      const bd = computeLeadScore({
        presenceCategory,
        websiteScore,
        websiteUrl,
        isHttps: scoreBreakdown?.isHttps,
        hasViewportMeta: scoreBreakdown?.hasViewportMeta,
        issues,
        sector: `${category} ${sector}`,
        email: String(r.email || ''),
        phone: String(r.phone || ''),
        ownerName: String(r.owner_name || ''),
        facebookUrl: String(r.facebook_url || ''),
        instagramUrl: String(r.instagram_url || ''),
        contactFormUrl: String(r.contact_form_url || ''),
        priceMaxEur,
        address: String(r.address || ''),
        city,
        country,
        appNeeded,
        costReductionOpportunity,
      });

      updateStmt.run(bd.total, JSON.stringify(bd), nowIso, String(r.id));
      updatedCount += 1;
      if (bd.total > 95) aPlusCount += 1;
      if (websiteUrl) withWebsiteCount += 1;
      scoreSum += bd.total;
    }
  });

  runTx();

  const avgScore = rows.length > 0 ? Math.round(scoreSum / rows.length) : 0;
  if (options?.logResult !== false) {
    logOperation(
      'LEAD_SCORE_RECALC',
      `Ricalcolati ${updatedCount} Lead Score (siti web + facilità di vendita, senza peso GDPR): media ${avgScore}/100, ${aPlusCount} in fascia A+ (>95)`
    );
  }

  return {
    totalBusinesses: rows.length,
    updatedCount,
    skippedManualCount,
    aPlusCount,
    withWebsiteCount,
    avgScore,
  };
}



