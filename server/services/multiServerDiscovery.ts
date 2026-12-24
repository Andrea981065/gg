import { assertQuotaAvailable, hasServerApiKey, recordQuotaUsage } from './zeroCostGuard.ts';
import { sanitizeText, validatePublicHttpUrl } from './security.ts';

export interface DiscoveredCandidate {
  name: string;
  sector: string;
  city: string;
  country: string;
  postalCode: string;
  address: string;
  lat: number | null;
  lon: number | null;
  websiteUrl: string;
  email: string;
  phone: string;
  facebookUrl: string;
  instagramUrl: string;
  wikidataId: string;
  sourceLabel: string;
  sourceRef: string;
}

export interface ServerQueryOutcome {
  serverId: string;
  label: string;
  status: 'ok' | 'skipped' | 'error';
  candidates: DiscoveredCandidate[];
  durationMs: number;
  note?: string;
}

export interface DiscoveryContext {
  bbox: [number, number, number, number]; // south, west, north, east
  centerLat: number;
  centerLon: number;
  country: string;
  city: string;
  postalCode: string;
  categoryKey: string;
  categoryLabel: string;
  customSector: string;
  osmFilters: Array<{ key: string; value: string }>;
  limit: number;
}

export const DISCOVERY_SERVERS_META = [
  { id: 'overpass', label: 'OSM Overpass (Mirror Paralleli)', open: true },
  { id: 'photon', label: 'Photon (Komoot OSM Index)', open: true },
  { id: 'wikidata_sparql', label: 'Wikidata SPARQL Geo', open: true },
  { id: 'wikipedia_geosearch', label: 'Wikipedia Geosearch + DuckDuckGo', open: true },
  { id: 'searxng_public', label: 'SearXNG Public JSON Pool', open: true },
  { id: 'bbb_directory', label: 'Better Business Bureau (BBB · USA/CA/MX)', open: true },
  { id: 'foursquare_pro', label: 'Foursquare Places Pro (Free Tier)', open: false, envKey: 'FOURSQUARE_API_KEY' },
  { id: 'geoapify_free', label: 'Geoapify Places (Free Tier)', open: false, envKey: 'GEOAPIFY_API_KEY' },
] as const;

export function getAvailableDiscoveryServers() {
  return DISCOVERY_SERVERS_META.map((s) => ({
    id: s.id,
    label: s.label,
    requiresKey: !s.open,
    hasKey: s.open ? true : hasServerApiKey(s.id),
  }));
}

// 1. Overpass Parallel Mirrors (smart rotated primary + staggered fallback race)
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
let overpassMirrorCursor = 0;

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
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

export async function queryOverpassAdapter(ctx: DiscoveryContext): Promise<ServerQueryOutcome> {
  const started = Date.now();
  const quota = assertQuotaAvailable('overpass');
  if (!quota.allowed) {
    return { serverId: 'overpass', label: 'OSM Overpass', status: 'skipped', candidates: [], durationMs: 0, note: quota.reason };
  }

  const [s, w, n, e] = ctx.bbox;
  const bboxStr = `${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)}`;
  const fetchLimit = Math.min(500, Math.max(25, ctx.limit * 2));

  let queryBodies: string[];
  if (ctx.osmFilters.length > 0) {
    queryBodies = ctx.osmFilters.map((f) => {
      const filterExpr = f.value === '*' ? `["${f.key}"]` : `["${f.key}"="${f.value}"]`;
      return `node${filterExpr}["name"](${bboxStr});\n  way${filterExpr}["name"](${bboxStr});`;
    });
  } else {
    const kw = (ctx.customSector || ctx.categoryKey || 'shop').replace(/["\\]/g, '').trim();
    queryBodies = [
      `node["name"~"${kw}",i](${bboxStr});`,
      `way["name"~"${kw}",i](${bboxStr});`,
      `node["shop"]["name"](${bboxStr});`,
    ];
  }

  const ql = `[out:json][timeout:24];\n(\n  ${queryBodies.join('\n  ')}\n);\nout center ${fetchLimit};`;
  recordQuotaUsage('overpass');

  const startIdx = overpassMirrorCursor % OVERPASS_ENDPOINTS.length;
  overpassMirrorCursor = (overpassMirrorCursor + 1) % OVERPASS_ENDPOINTS.length;
  const rotatedEndpoints = OVERPASS_ENDPOINTS.map((_, idx) => OVERPASS_ENDPOINTS[(startIdx + idx) % OVERPASS_ENDPOINTS.length]);

  const masterAbort = new AbortController();

  const fetchMirror = async (endpoint: string, delayMs: number): Promise<OsmElement[] | null> => {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (masterAbort.signal.aborted) return null;
    }
    const controller = new AbortController();
    const onMasterAbort = () => controller.abort();
    masterAbort.signal.addEventListener('abort', onMasterAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), 22000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'LeadAtlasZero/1.0',
        },
        body: `data=${encodeURIComponent(ql)}`,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { elements?: OsmElement[] };
      if (!Array.isArray(json.elements)) return null;
      return json.elements;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      masterAbort.signal.removeEventListener('abort', onMasterAbort);
    }
  };

  const elements = await raceFirstNonNull([
    fetchMirror(rotatedEndpoints[0], 0),
    fetchMirror(rotatedEndpoints[1], 2400),
    fetchMirror(rotatedEndpoints[2], 3200),
  ]);
  masterAbort.abort();

  if (!elements) {
    return {
      serverId: 'overpass',
      label: 'OSM Overpass',
      status: 'skipped',
      candidates: [],
      durationMs: Date.now() - started,
      note: 'Mirror Overpass momentaneamente occupati (riprova al ciclo successivo)',
    };
  }

  const candidates: DiscoveredCandidate[] = [];
  for (const el of elements) {
    const tags = el.tags || {};
    const name = sanitizeText(tags.name || '', 160);
    if (!name) continue;
    const street = [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' ');
    candidates.push({
      name,
      sector: sanitizeText(tags.cuisine || tags.shop || tags.amenity || tags.office || tags.tourism || ctx.categoryLabel, 80),
      city: sanitizeText(tags['addr:city'] || ctx.city, 80),
      country: ctx.country,
      postalCode: sanitizeText(tags['addr:postcode'] || ctx.postalCode, 20),
      address: sanitizeText(street || tags['addr:full'] || '', 200),
      lat: el.lat ?? el.center?.lat ?? null,
      lon: el.lon ?? el.center?.lon ?? null,
      websiteUrl: sanitizeText(tags.website || tags['contact:website'] || tags.url || '', 300),
      email: sanitizeText(tags.email || tags['contact:email'] || '', 160),
      phone: sanitizeText(tags.phone || tags['contact:phone'] || '', 60),
      facebookUrl: sanitizeText(tags['contact:facebook'] || tags.facebook || '', 250),
      instagramUrl: sanitizeText(tags['contact:instagram'] || tags.instagram || '', 250),
      wikidataId: sanitizeText(tags.wikidata || '', 30),
      sourceLabel: 'OpenStreetMap Overpass',
      sourceRef: `${el.type}/${el.id}`,
    });
  }
  return {
    serverId: 'overpass',
    label: 'OSM Overpass',
    status: 'ok',
    candidates,
    durationMs: Date.now() - started,
    note: `${candidates.length} risultati da mirror paralleli`,
  };
}

// 2. Photon (Komoot) Adapter (concurrent multi-tag queries when preset has multiple tags)
export async function queryPhotonAdapter(ctx: DiscoveryContext): Promise<ServerQueryOutcome> {
  const started = Date.now();
  const quota = assertQuotaAvailable('photon');
  if (!quota.allowed) {
    return { serverId: 'photon', label: 'Photon Komoot', status: 'skipped', candidates: [], durationMs: 0, note: quota.reason };
  }

  const [s, w, n, e] = ctx.bbox;
  const bboxParam = `${w.toFixed(4)},${s.toFixed(4)},${e.toFixed(4)},${n.toFixed(4)}`;
  const searchTerm = ctx.customSector || ctx.categoryLabel;

  const validFilters = ctx.osmFilters.filter((f) => f.value !== '*').slice(0, 3);
  const queryConfigs =
    validFilters.length > 1
      ? validFilters.map((f) => [f])
      : [validFilters.slice(0, 1)];

  const runSinglePhotonQuery = async (filters: Array<{ key: string; value: string }>): Promise<DiscoveredCandidate[]> => {
    const params = new URLSearchParams({
      q: `${searchTerm} ${ctx.city}`.trim(),
      bbox: bboxParam,
      limit: String(Math.min(50, ctx.limit)),
    });
    for (const f of filters) {
      params.append('osm_tag', `${f.key}:${f.value}`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetch(`https://photon.komoot.io/api?${params.toString()}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'LeadAtlasZero/1.0' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            osm_id?: number;
            osm_type?: string;
            name?: string;
            city?: string;
            country?: string;
            postcode?: string;
            street?: string;
            housenumber?: string;
            osm_value?: string;
          };
        }>;
      };

      const items: DiscoveredCandidate[] = [];
      for (const feat of json.features || []) {
        const p = feat.properties || {};
        const name = sanitizeText(p.name || '', 160);
        if (!name) continue;
        const coords = feat.geometry?.coordinates;
        const address = [p.street, p.housenumber].filter(Boolean).join(' ');
        items.push({
          name,
          sector: sanitizeText(p.osm_value || ctx.categoryLabel, 80),
          city: sanitizeText(p.city || ctx.city, 80),
          country: sanitizeText(p.country || ctx.country, 80),
          postalCode: sanitizeText(p.postcode || ctx.postalCode, 20),
          address: sanitizeText(address, 200),
          lat: coords ? coords[1] : null,
          lon: coords ? coords[0] : null,
          websiteUrl: '',
          email: '',
          phone: '',
          facebookUrl: '',
          instagramUrl: '',
          wikidataId: '',
          sourceLabel: 'Photon Komoot',
          sourceRef: p.osm_id ? `photon:${p.osm_type || 'N'}${p.osm_id}` : 'photon',
        });
      }
      return items;
    } finally {
      clearTimeout(timer);
    }
  };

  recordQuotaUsage('photon');
  try {
    const settled = await Promise.allSettled(queryConfigs.map((cfg) => runSinglePhotonQuery(cfg)));
    const seen = new Set<string>();
    const candidates: DiscoveredCandidate[] = [];
    let anySuccess = false;
    let lastErr = 'Timeout Photon';

    for (const sRes of settled) {
      if (sRes.status === 'fulfilled') {
        anySuccess = true;
        for (const cand of sRes.value) {
          const key = cand.sourceRef !== 'photon' ? cand.sourceRef : `${cand.name.toLowerCase()}::${cand.city.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            candidates.push(cand);
          }
        }
      } else {
        lastErr = sRes.reason instanceof Error ? sRes.reason.message : 'Timeout Photon';
      }
    }

    if (!anySuccess) {
      return {
        serverId: 'photon',
        label: 'Photon Komoot',
        status: 'error',
        candidates: [],
        durationMs: Date.now() - started,
        note: lastErr,
      };
    }

    return {
      serverId: 'photon',
      label: 'Photon Komoot',
      status: 'ok',
      candidates,
      durationMs: Date.now() - started,
      note: `${candidates.length} POI geografici`,
    };
  } catch (err) {
    return {
      serverId: 'photon',
      label: 'Photon Komoot',
      status: 'error',
      candidates: [],
      durationMs: Date.now() - started,
      note: err instanceof Error ? err.message : 'Timeout Photon',
    };
  }
}

// 3. Wikidata SPARQL Geo-Query Adapter
export async function queryWikidataSparqlAdapter(ctx: DiscoveryContext): Promise<ServerQueryOutcome> {
  const started = Date.now();
  const quota = assertQuotaAvailable('wikidata_sparql');
  if (!quota.allowed) {
    return { serverId: 'wikidata_sparql', label: 'Wikidata SPARQL', status: 'skipped', candidates: [], durationMs: 0, note: quota.reason };
  }

  const [s, w, n, e] = ctx.bbox;
  // Use Wikidata native spatial index (wikibase:box) so geo queries resolve in ~1s without timing out
  const sparql = `
SELECT DISTINCT ?item ?itemLabel ?coord ?website ?phone ?fb ?ig ?street WHERE {
  SERVICE wikibase:box {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:cornerSouthWest "Point(${w.toFixed(4)} ${s.toFixed(4)})"^^geo:wktLiteral .
    bd:serviceParam wikibase:cornerNorthEast "Point(${e.toFixed(4)} ${n.toFixed(4)})"^^geo:wktLiteral .
  }
  {
    ?item wdt:P31 wd:Q4830453 .
  } UNION {
    ?item wdt:P31 wd:Q11707 .
  } UNION {
    ?item wdt:P31 wd:Q27686 .
  } UNION {
    ?item wdt:P31 wd:Q213441 .
  } UNION {
    ?item wdt:P31 wd:Q163740 .
  }
  OPTIONAL { ?item wdt:P856 ?website . }
  OPTIONAL { ?item wdt:P1329 ?phone . }
  OPTIONAL { ?item wdt:P2013 ?fb . }
  OPTIONAL { ?item wdt:P2003 ?ig . }
  OPTIONAL { ?item wdt:P969 ?street . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "it,en". }
}
LIMIT ${Math.min(120, ctx.limit)}
`.trim();

  recordQuotaUsage('wikidata_sparql');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`, {
      signal: controller.signal,
      headers: {
        Accept: 'application/sparql-results+json',
        'User-Agent': 'LeadAtlasZero/1.0 (ZeroCostBusinessDiscovery)',
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        serverId: 'wikidata_sparql',
        label: 'Wikidata SPARQL',
        status: res.status === 429 || res.status >= 500 ? 'skipped' : 'error',
        candidates: [],
        durationMs: Date.now() - started,
        note: `HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as {
      results?: { bindings?: Array<Record<string, { value?: string }>> };
    };

    const filterKw = (ctx.customSector || '').toLowerCase();
    const candidates: DiscoveredCandidate[] = [];
    for (const row of data.results?.bindings || []) {
      const name = sanitizeText(row.itemLabel?.value || '', 160);
      if (!name || /^Q\d+$/.test(name)) continue;
      if (filterKw && !name.toLowerCase().includes(filterKw)) continue;
      const itemUri = row.item?.value || '';
      const qid = itemUri.split('/').pop() || '';
      const fbHandle = row.fb?.value ? `https://www.facebook.com/${row.fb.value}` : '';
      const igHandle = row.ig?.value ? `https://www.instagram.com/${row.ig.value}` : '';

      let parsedLat: number | null = null;
      let parsedLon: number | null = null;
      const pointStr = row.coord?.value || '';
      const ptMatch = pointStr.match(/Point\(([-\d.]+)\s+([-\d.]+)\)/i);
      if (ptMatch) {
        parsedLon = Number(ptMatch[1]);
        parsedLat = Number(ptMatch[2]);
      }

      candidates.push({
        name,
        sector: ctx.categoryLabel,
        city: ctx.city,
        country: ctx.country,
        postalCode: ctx.postalCode,
        address: sanitizeText(row.street?.value || '', 200),
        lat: Number.isFinite(parsedLat) ? parsedLat : null,
        lon: Number.isFinite(parsedLon) ? parsedLon : null,
        websiteUrl: sanitizeText(row.website?.value || '', 300),
        email: '',
        phone: sanitizeText(row.phone?.value || '', 60),
        facebookUrl: fbHandle,
        instagramUrl: igHandle,
        wikidataId: qid,
        sourceLabel: 'Wikidata SPARQL',
        sourceRef: qid,
      });
    }

    return {
      serverId: 'wikidata_sparql',
      label: 'Wikidata SPARQL',
      status: 'ok',
      candidates,
      durationMs: Date.now() - started,
      note: `${candidates.length} entità aziendali`,
    };
  } catch (err) {
    clearTimeout(timer);
    const msg = err instanceof Error ? err.message : '';
    const isAbort = msg.toLowerCase().includes('abort');
    return {
      serverId: 'wikidata_sparql',
      label: 'Wikidata SPARQL',
      status: 'skipped',
      candidates: [],
      durationMs: Date.now() - started,
      note: isAbort ? 'Timeout query Wikidata (saltata senza bloccare la ricerca)' : msg || 'Timeout SPARQL',
    };
  }
}

// 4. Wikipedia Geosearch + DuckDuckGo Instant Discovery
export async function queryWikipediaGeoAdapter(ctx: DiscoveryContext): Promise<ServerQueryOutcome> {
  const started = Date.now();
  const quota = assertQuotaAvailable('wikipedia_geosearch');
  if (!quota.allowed) {
    return { serverId: 'wikipedia_geosearch', label: 'Wikipedia Geosearch', status: 'skipped', candidates: [], durationMs: 0, note: quota.reason };
  }

  recordQuotaUsage('wikipedia_geosearch');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const wikiLang = /italy|italia|svizzera|san marino/i.test(ctx.country) ? 'it' : 'en';
    const geoUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${ctx.centerLat.toFixed(5)}|${ctx.centerLon.toFixed(5)}&gsradius=6000&gslimit=50&format=json`;
    const res = await fetch(geoUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'LeadAtlasZero/1.0' },
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        serverId: 'wikipedia_geosearch',
        label: 'Wikipedia Geosearch',
        status: 'error',
        candidates: [],
        durationMs: Date.now() - started,
        note: `HTTP ${res.status}`,
      };
    }

    const json = (await res.json()) as {
      query?: { geosearch?: Array<{ pageid: number; title: string; lat: number; lon: number }> };
    };
    const pages = json.query?.geosearch || [];
    const sectorKw = (ctx.customSector || ctx.categoryLabel).toLowerCase();
    const businessRegex = /hotel|albergo|ristorante|restaurant|trattoria|caff[eè]|bar|teatro|palazzo|clinica|ospedale|istituto|scuola|negozio|libreria|galleria|azienda|banca|farmacia|pizzeria|villa|resort/i;

    const candidates: DiscoveredCandidate[] = [];
    for (const p of pages) {
      const titleLower = p.title.toLowerCase();
      if (!businessRegex.test(titleLower) && !(sectorKw.length >= 4 && titleLower.includes(sectorKw.slice(0, 5)))) {
        continue;
      }
      candidates.push({
        name: sanitizeText(p.title, 160),
        sector: ctx.categoryLabel,
        city: ctx.city,
        country: ctx.country,
        postalCode: ctx.postalCode,
        address: '',
        lat: p.lat,
        lon: p.lon,
        websiteUrl: '',
        email: '',
        phone: '',
        facebookUrl: '',
        instagramUrl: '',
        wikidataId: '',
        sourceLabel: 'Wikipedia Geosearch',
        sourceRef: `wiki:${p.pageid}`,
      });
    }

    return {
      serverId: 'wikipedia_geosearch',
      label: 'Wikipedia Geosearch',
      status: 'ok',
      candidates,
      durationMs: Date.now() - started,
      note: `${candidates.length} attività locali censite`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      serverId: 'wikipedia_geosearch',
      label: 'Wikipedia Geosearch',
      status: 'error',
      candidates: [],
      durationMs: Date.now() - started,
      note: err instanceof Error ? err.message : 'Timeout Wikipedia',
    };
  }
}

// 5. SearXNG Public JSON Instances Pool
let cachedSearxInstances: { fetchedAt: number; urls: string[] } = { fetchedAt: 0, urls: [] };

async function getHealthySearxInstances(): Promise<string[]> {
  if (Date.now() - cachedSearxInstances.fetchedAt < 30 * 60 * 1000 && cachedSearxInstances.urls.length > 0) {
    return cachedSearxInstances.urls;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('https://searx.space/data/instances.json', {
      signal: controller.signal,
      headers: { 'User-Agent': 'LeadAtlasZero/1.0' },
    });
    clearTimeout(timer);
    if (!res.ok) return cachedSearxInstances.urls;
    const data = (await res.json()) as {
      instances?: Record<string, { http?: { status_code?: number }; formats?: string[] }>;
    };
    const healthy: string[] = [];
    for (const [baseUrl, info] of Object.entries(data.instances || {})) {
      if (info?.http?.status_code === 200 && Array.isArray(info.formats) && info.formats.includes('json')) {
        if (baseUrl.startsWith('https://')) {
          healthy.push(baseUrl.replace(/\/$/, ''));
        }
      }
      if (healthy.length >= 10) break;
    }
    cachedSearxInstances = { fetchedAt: Date.now(), urls: healthy };
    return healthy;
  } catch {
    clearTimeout(timer);
    return cachedSearxInstances.urls;
  }
}

export async function querySearxngAdapter(ctx: DiscoveryContext): Promise<ServerQueryOutcome> {
  const started = Date.now();
  const quota = assertQuotaAvailable('searxng_public');
  if (!quota.allowed) {
    return { serverId: 'searxng_public', label: 'SearXNG Public JSON', status: 'skipped', candidates: [], durationMs: 0, note: quota.reason };
  }

  const instances = await getHealthySearxInstances();
  if (instances.length === 0) {
    cachedSearxInstances = { fetchedAt: Date.now(), urls: [] };
    return {
      serverId: 'searxng_public',
      label: 'SearXNG Public JSON',
      status: 'skipped',
      candidates: [],
      durationMs: Date.now() - started,
      note: 'Nessuna istanza JSON pubblica attiva al momento (saltato)',
    };
  }

  const term = `${ctx.customSector || ctx.categoryLabel} ${ctx.city} ${ctx.country}`.trim();
  const directorySkip = /tripadvisor|yelp|paginegialle|facebook|instagram|wikipedia|thefork|booking\.com|google\./i;
  recordQuotaUsage('searxng_public');

  const queryOneInstance = async (base: string): Promise<ServerQueryOutcome | null> => {
    const check = await validatePublicHttpUrl(base);
    if (!check.ok || !check.url) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    try {
      const searchUrl = `${check.url.origin}/search?q=${encodeURIComponent(term)}&format=json&language=${/italia|italy/i.test(ctx.country) ? 'it' : 'en'}`;
      const res = await fetch(searchUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'LeadAtlasZero/1.0', Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return null;

      const json = (await res.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string }>;
      };
      const candidates: DiscoveredCandidate[] = [];
      for (const item of (json.results || []).slice(0, 25)) {
        const rawUrl = sanitizeText(item.url || '', 300);
        const rawTitle = sanitizeText(item.title || '', 160);
        if (!rawUrl || !rawTitle) continue;
        if (directorySkip.test(rawUrl)) continue;
        const cleanName = rawTitle.split(/\s[-|–—]\s/)[0].trim();
        if (cleanName.length < 3) continue;

        candidates.push({
          name: cleanName,
          sector: ctx.categoryLabel,
          city: ctx.city,
          country: ctx.country,
          postalCode: ctx.postalCode,
          address: '',
          lat: null,
          lon: null,
          websiteUrl: rawUrl,
          email: '',
          phone: '',
          facebookUrl: '',
          instagramUrl: '',
          wikidataId: '',
          sourceLabel: 'SearXNG Public Web',
          sourceRef: check.url.hostname,
        });
      }

      return {
        serverId: 'searxng_public',
        label: 'SearXNG Public JSON',
        status: 'ok',
        candidates,
        durationMs: Date.now() - started,
        note: `${candidates.length} siti ufficiali via ${check.url.hostname}`,
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const outcome = await raceFirstNonNull(instances.slice(0, 4).map((base) => queryOneInstance(base)));
  if (outcome) return outcome;
  return {
    serverId: 'searxng_public',
    label: 'SearXNG Public JSON',
    status: 'skipped',
    candidates: [],
    durationMs: Date.now() - started,
    note: 'Istanze JSON pubbliche temporaneamente limitate (saltato)',
  };
}

// 6. Optional Foursquare Places Pro Adapter (Server-side API Key only)
export async function queryFoursquareProAdapter(ctx: DiscoveryContext): Promise<ServerQueryOutcome> {
  const started = Date.now();
  const quota = assertQuotaAvailable('foursquare_pro');
  if (!quota.allowed) {
    return { serverId: 'foursquare_pro', label: 'Foursquare Pro', status: 'skipped', candidates: [], durationMs: 0, note: quota.reason };
  }

  const apiKey = (process.env.FOURSQUARE_API_KEY || '').trim();
  if (!apiKey) {
    return { serverId: 'foursquare_pro', label: 'Foursquare Pro', status: 'skipped', candidates: [], durationMs: 0, note: 'Chiave FOURSQUARE_API_KEY non configurata' };
  }

  recordQuotaUsage('foursquare_pro');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const params = new URLSearchParams({
      query: ctx.customSector || ctx.categoryLabel,
      ll: `${ctx.centerLat.toFixed(5)},${ctx.centerLon.toFixed(5)}`,
      radius: '8000',
      limit: String(Math.min(50, ctx.limit)),
      // Pro-only safe fields (no Premium photos/tips/hours)
      fields: 'fsq_id,name,location,geocodes,categories,tel,website',
    });
    const res = await fetch(`https://api.foursquare.com/v3/places/search?${params.toString()}`, {
      signal: controller.signal,
      headers: {
        Authorization: apiKey,
        Accept: 'application/json',
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        serverId: 'foursquare_pro',
        label: 'Foursquare Pro',
        status: 'error',
        candidates: [],
        durationMs: Date.now() - started,
        note: `HTTP ${res.status}`,
      };
    }

    const json = (await res.json()) as {
      results?: Array<{
        fsq_id: string;
        name: string;
        location?: { address?: string; locality?: string; postcode?: string; country?: string };
        geocodes?: { main?: { latitude?: number; longitude?: number } };
        categories?: Array<{ name?: string }>;
        tel?: string;
        website?: string;
      }>;
    };

    const candidates: DiscoveredCandidate[] = (json.results || []).map((r) => ({
      name: sanitizeText(r.name, 160),
      sector: sanitizeText(r.categories?.[0]?.name || ctx.categoryLabel, 80),
      city: sanitizeText(r.location?.locality || ctx.city, 80),
      country: sanitizeText(r.location?.country || ctx.country, 80),
      postalCode: sanitizeText(r.location?.postcode || ctx.postalCode, 20),
      address: sanitizeText(r.location?.address || '', 200),
      lat: r.geocodes?.main?.latitude ?? null,
      lon: r.geocodes?.main?.longitude ?? null,
      websiteUrl: sanitizeText(r.website || '', 300),
      email: '',
      phone: sanitizeText(r.tel || '', 60),
      facebookUrl: '',
      instagramUrl: '',
      wikidataId: '',
      sourceLabel: 'Foursquare Pro',
      sourceRef: r.fsq_id,
    }));

    return {
      serverId: 'foursquare_pro',
      label: 'Foursquare Pro',
      status: 'ok',
      candidates,
      durationMs: Date.now() - started,
      note: `${candidates.length} risultati free-tier`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      serverId: 'foursquare_pro',
      label: 'Foursquare Pro',
      status: 'error',
      candidates: [],
      durationMs: Date.now() - started,
      note: err instanceof Error ? err.message : 'Timeout Foursquare',
    };
  }
}

// 7. Optional Geoapify Places Free Adapter (Server-side API Key only)
export async function queryGeoapifyFreeAdapter(ctx: DiscoveryContext): Promise<ServerQueryOutcome> {
  const started = Date.now();
  const quota = assertQuotaAvailable('geoapify_free');
  if (!quota.allowed) {
    return { serverId: 'geoapify_free', label: 'Geoapify Free', status: 'skipped', candidates: [], durationMs: 0, note: quota.reason };
  }

  const apiKey = (process.env.GEOAPIFY_API_KEY || '').trim();
  if (!apiKey) {
    return { serverId: 'geoapify_free', label: 'Geoapify Free', status: 'skipped', candidates: [], durationMs: 0, note: 'Chiave GEOAPIFY_API_KEY non configurata' };
  }

  const [s, w, n, e] = ctx.bbox;
  recordQuotaUsage('geoapify_free');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const params = new URLSearchParams({
      categories: 'commercial,catering,accommodation,service,healthcare',
      filter: `rect:${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`,
      limit: String(Math.min(100, ctx.limit)),
      apiKey,
    });
    const res = await fetch(`https://api.geoapify.com/v2/places?${params.toString()}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        serverId: 'geoapify_free',
        label: 'Geoapify Free',
        status: 'error',
        candidates: [],
        durationMs: Date.now() - started,
        note: `HTTP ${res.status}`,
      };
    }

    const json = (await res.json()) as {
      features?: Array<{
        properties?: {
          place_id?: string;
          name?: string;
          city?: string;
          country?: string;
          postcode?: string;
          street?: string;
          housenumber?: string;
          lat?: number;
          lon?: number;
          website?: string;
          contact?: { phone?: string; email?: string };
        };
      }>;
    };

    const candidates: DiscoveredCandidate[] = [];
    for (const f of json.features || []) {
      const p = f.properties || {};
      const name = sanitizeText(p.name || '', 160);
      if (!name) continue;
      candidates.push({
        name,
        sector: ctx.categoryLabel,
        city: sanitizeText(p.city || ctx.city, 80),
        country: sanitizeText(p.country || ctx.country, 80),
        postalCode: sanitizeText(p.postcode || ctx.postalCode, 20),
        address: sanitizeText([p.street, p.housenumber].filter(Boolean).join(' '), 200),
        lat: p.lat ?? null,
        lon: p.lon ?? null,
        websiteUrl: sanitizeText(p.website || '', 300),
        email: sanitizeText(p.contact?.email || '', 160),
        phone: sanitizeText(p.contact?.phone || '', 60),
        facebookUrl: '',
        instagramUrl: '',
        wikidataId: '',
        sourceLabel: 'Geoapify Free',
        sourceRef: sanitizeText(p.place_id || '', 80),
      });
    }

    return {
      serverId: 'geoapify_free',
      label: 'Geoapify Free',
      status: 'ok',
      candidates,
      durationMs: Date.now() - started,
      note: `${candidates.length} risultati free-tier`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      serverId: 'geoapify_free',
      label: 'Geoapify Free',
      status: 'error',
      candidates: [],
      durationMs: Date.now() - started,
      note: err instanceof Error ? err.message : 'Timeout Geoapify',
    };
  }
}

// 8. Better Business Bureau (BBB) Public Directory Adapter (USA, Canada, Mexico · 0 EUR)
const BBB_CATEGORY_MAP: Record<string, string> = {
  ristoranti: 'Restaurants',
  bar: 'Cafes',
  pizzerie: 'Pizza',
  parrucchieri: 'Hair Salons',
  centri_estetici: 'Beauty Salons',
  palestre: 'Fitness Centers',
  studi_dentistici: 'Dentist',
  studi_medici: 'Physicians & Surgeons',
  agenzie_immobiliari: 'Real Estate',
  hotel: 'Hotels',
  bb: 'Bed & Breakfast',
  officine: 'Auto Repair & Service',
  idraulici: 'Plumber',
  elettricisti: 'Electrician',
  imprese_edili: 'Construction',
  negozi: 'Retail',
  studi_legali: 'Attorneys',
  commercialisti: 'Accountants',
  scuole_private: 'Schools',
  autoscuole: 'Driving Lessons',
  artigiani: 'Contractors',
  aziende_industriali: 'Manufacturers',
  imprese_servizi: 'Business Services',
};

function resolveBbbCountryCode(country: string): 'USA' | 'CAN' | 'MEX' | null {
  const c = (country || '').trim().toLowerCase();
  if (!c) return null;
  if (
    c === 'usa' ||
    c === 'us' ||
    c === 'u.s.a.' ||
    c.includes('stati uniti') ||
    c.includes('united states')
  ) {
    return 'USA';
  }
  if (c === 'canada' || c === 'can' || c === 'ca') {
    return 'CAN';
  }
  if (c === 'messico' || c === 'mexico' || c === 'mex' || c === 'mx' || c === 'méxico') {
    return 'MEX';
  }
  return null;
}

function cleanBbbText(raw: unknown, maxLen: number): string {
  const str = String(raw || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return sanitizeText(str, maxLen);
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface BbbSearchResultItem {
  id?: string;
  businessId?: string;
  bbbId?: string;
  businessName?: string;
  address?: string;
  city?: string;
  state?: string;
  postalcode?: string;
  tobText?: string;
  phone?: string[];
  location?: string;
  reportUrl?: string;
  outOfBusinessStatus?: string | null;
}

export async function queryBbbAdapter(ctx: DiscoveryContext): Promise<ServerQueryOutcome> {
  const started = Date.now();
  const quota = assertQuotaAvailable('bbb_directory');
  if (!quota.allowed) {
    return {
      serverId: 'bbb_directory',
      label: 'Better Business Bureau (BBB)',
      status: 'skipped',
      candidates: [],
      durationMs: 0,
      note: quota.reason,
    };
  }

  const bbbCountry = resolveBbbCountryCode(ctx.country);
  if (!bbbCountry) {
    return {
      serverId: 'bbb_directory',
      label: 'Better Business Bureau (BBB)',
      status: 'skipped',
      candidates: [],
      durationMs: Date.now() - started,
      note: 'BBB copre USA, Canada e Messico (area non coperta)',
    };
  }

  const searchTerm =
    (ctx.customSector && ctx.customSector.trim()) ||
    BBB_CATEGORY_MAP[ctx.categoryKey] ||
    ctx.categoryLabel ||
    'Business Services';

  const maxPages = ctx.limit > 60 ? 3 : ctx.limit > 25 ? 2 : 1;
  const seenRefs = new Set<string>();
  const candidates: DiscoveredCandidate[] = [];

  const fetchBbbPage = async (
    page: number,
    useCategoryType: boolean
  ): Promise<{ ok: boolean; status: number; items: BbbSearchResultItem[]; totalPages: number }> => {
    const params = new URLSearchParams({
      find_text: searchTerm,
      find_loc: ctx.city,
      find_latlng: `${ctx.centerLat.toFixed(5)},${ctx.centerLon.toFixed(5)}`,
      find_country: bbbCountry,
      sort: 'Distance',
      page: String(page),
      pageSize: '15',
    });
    if (useCategoryType) {
      params.set('find_type', 'Category');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`https://www.bbb.org/api/search?${params.toString()}`, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/json',
          Referer: 'https://www.bbb.org/search',
        },
      });
      if (!res.ok) {
        return { ok: false, status: res.status, items: [], totalPages: 0 };
      }
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        return { ok: false, status: res.status, items: [], totalPages: 0 };
      }
      const json = (await res.json()) as {
        results?: BbbSearchResultItem[];
        totalPages?: number;
      };
      return {
        ok: true,
        status: res.status,
        items: Array.isArray(json.results) ? json.results : [],
        totalPages: Number(json.totalPages || 1),
      };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    recordQuotaUsage('bbb_directory');
    let useCategoryType = true;
    let firstRes = await fetchBbbPage(1, true);

    if (!firstRes.ok && (firstRes.status === 403 || firstRes.status === 429)) {
      return {
        serverId: 'bbb_directory',
        label: 'Better Business Bureau (BBB)',
        status: 'skipped',
        candidates: [],
        durationMs: Date.now() - started,
        note: `BBB temporaneamente limitato (HTTP ${firstRes.status})`,
      };
    }

    if (firstRes.ok && firstRes.items.length === 0 && ctx.customSector) {
      useCategoryType = false;
      firstRes = await fetchBbbPage(1, false);
    }

    if (!firstRes.ok) {
      return {
        serverId: 'bbb_directory',
        label: 'Better Business Bureau (BBB)',
        status: 'error',
        candidates: [],
        durationMs: Date.now() - started,
        note: `HTTP ${firstRes.status}`,
      };
    }

    const allRawItems: BbbSearchResultItem[] = [...firstRes.items];
    const pagesToFetch = Math.min(maxPages, Math.max(1, firstRes.totalPages));

    for (let page = 2; page <= pagesToFetch; page += 1) {
      const pageQuota = assertQuotaAvailable('bbb_directory');
      if (!pageQuota.allowed) break;
      recordQuotaUsage('bbb_directory');
      const nextRes = await fetchBbbPage(page, useCategoryType);
      if (!nextRes.ok || nextRes.items.length === 0) break;
      allRawItems.push(...nextRes.items);
    }

    for (const r of allRawItems) {
      if (r.outOfBusinessStatus) continue;
      const name = cleanBbbText(r.businessName, 160);
      if (!name) continue;

      let parsedLat: number | null = null;
      let parsedLon: number | null = null;
      if (typeof r.location === 'string' && r.location.includes(',')) {
        const [latStr, lonStr] = r.location.split(',');
        const latNum = Number(latStr);
        const lonNum = Number(lonStr);
        if (Number.isFinite(latNum) && Number.isFinite(lonNum)) {
          parsedLat = latNum;
          parsedLon = lonNum;
          // Guard against homonymous cities in distant states/provinces
          if (haversineKm(ctx.centerLat, ctx.centerLon, latNum, lonNum) > 95) {
            continue;
          }
        }
      }

      const cityVal = cleanBbbText(r.city || ctx.city, 80);
      const refKey =
        r.bbbId && r.businessId
          ? `bbb:${r.bbbId}:${r.businessId}`
          : `bbb:${name.toLowerCase()}::${cityVal.toLowerCase()}`;
      if (seenRefs.has(refKey)) continue;
      seenRefs.add(refKey);

      const statePart = cleanBbbText(r.state || '', 20);
      const streetPart = cleanBbbText(r.address || '', 160);
      const fullAddr = [streetPart, statePart].filter(Boolean).join(', ');
      const primaryPhone = Array.isArray(r.phone) && r.phone.length > 0 ? sanitizeText(r.phone[0], 60) : '';

      candidates.push({
        name,
        sector: cleanBbbText(r.tobText || ctx.categoryLabel, 80),
        city: cityVal,
        country: ctx.country,
        postalCode: cleanBbbText(r.postalcode || ctx.postalCode, 20),
        address: sanitizeText(fullAddr, 200),
        lat: parsedLat,
        lon: parsedLon,
        websiteUrl: '',
        email: '',
        phone: primaryPhone,
        facebookUrl: '',
        instagramUrl: '',
        wikidataId: '',
        sourceLabel: 'Better Business Bureau (BBB)',
        sourceRef: sanitizeText(refKey, 80),
      });
    }

    return {
      serverId: 'bbb_directory',
      label: 'Better Business Bureau (BBB)',
      status: 'ok',
      candidates,
      durationMs: Date.now() - started,
      note: `${candidates.length} aziende verificate BBB (${bbbCountry})`,
    };
  } catch (err) {
    return {
      serverId: 'bbb_directory',
      label: 'Better Business Bureau (BBB)',
      status: 'skipped',
      candidates: [],
      durationMs: Date.now() - started,
      note: err instanceof Error ? err.message : 'Timeout BBB',
    };
  }
}
