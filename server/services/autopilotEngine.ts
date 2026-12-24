import { db, getSetting, logOperation, setSetting } from '../db.ts';
import {
  CATEGORY_PRESETS,
  runAutomatedSearchJob,
  startBackgroundAuditQueue,
  stopSearchJob,
} from './businessSearch.ts';
import { assertQuotaAvailable } from './zeroCostGuard.ts';
import type {
  AutopilotCategoryOption,
  AutopilotCountryOption,
  AutopilotStatus,
  AutopilotTargetInfo,
  AutopilotTargetScope,
} from '../../src/types.ts';

interface GlobalCity {
  country: string;
  city: string;
  wealthTier: 1 | 2 | 3;
}

const GLOBAL_CITIES: GlobalCity[] = [
  // TIER 1 · Stati e zone ad altissima capacità di spesa (priorità massima)
  // Svizzera, Lussemburgo & Principato di Monaco
  { country: 'Svizzera', city: 'Zurigo', wealthTier: 1 },
  { country: 'Svizzera', city: 'Ginevra', wealthTier: 1 },
  { country: 'Svizzera', city: 'Basilea', wealthTier: 1 },
  { country: 'Svizzera', city: 'Zug', wealthTier: 1 },
  { country: 'Svizzera', city: 'Lugano', wealthTier: 1 },
  { country: 'Svizzera', city: 'Losanna', wealthTier: 1 },
  { country: 'Lussemburgo', city: 'Lussemburgo', wealthTier: 1 },
  { country: 'Monaco', city: 'Montecarlo', wealthTier: 1 },

  // Nord Europa & Regno Unito
  { country: 'Norvegia', city: 'Oslo', wealthTier: 1 },
  { country: 'Danimarca', city: 'Copenaghen', wealthTier: 1 },
  { country: 'Svezia', city: 'Stoccolma', wealthTier: 1 },
  { country: 'Finlandia', city: 'Helsinki', wealthTier: 1 },
  { country: 'Regno Unito', city: 'Londra', wealthTier: 1 },
  { country: 'Regno Unito', city: 'Edimburgo', wealthTier: 1 },
  { country: 'Regno Unito', city: 'Manchester', wealthTier: 1 },
  { country: 'Irlanda', city: 'Dublino', wealthTier: 1 },

  // Germania, Austria & Benelux (hub finanziari e industriali)
  { country: 'Germania', city: 'Monaco di Baviera', wealthTier: 1 },
  { country: 'Germania', city: 'Francoforte', wealthTier: 1 },
  { country: 'Germania', city: 'Amburgo', wealthTier: 1 },
  { country: 'Germania', city: 'Stoccarda', wealthTier: 1 },
  { country: 'Germania', city: 'Düsseldorf', wealthTier: 1 },
  { country: 'Germania', city: 'Berlino', wealthTier: 1 },
  { country: 'Paesi Bassi', city: 'Amsterdam', wealthTier: 1 },
  { country: 'Paesi Bassi', city: 'Rotterdam', wealthTier: 1 },
  { country: 'Belgio', city: 'Bruxelles', wealthTier: 1 },
  { country: 'Belgio', city: 'Anversa', wealthTier: 1 },
  { country: 'Austria', city: 'Vienna', wealthTier: 1 },
  { country: 'Austria', city: 'Salisburgo', wealthTier: 1 },

  // Francia & Nord/Centro Italia (zone ricche e ad alto PIL pro capite)
  { country: 'Francia', city: 'Parigi', wealthTier: 1 },
  { country: 'Francia', city: 'Lione', wealthTier: 1 },
  { country: 'Francia', city: 'Nizza', wealthTier: 1 },
  { country: 'Francia', city: 'Bordeaux', wealthTier: 1 },
  { country: 'Italia', city: 'Milano', wealthTier: 1 },
  { country: 'Italia', city: 'Bolzano', wealthTier: 1 },
  { country: 'Italia', city: 'Bergamo', wealthTier: 1 },
  { country: 'Italia', city: 'Brescia', wealthTier: 1 },
  { country: 'Italia', city: 'Verona', wealthTier: 1 },
  { country: 'Italia', city: 'Bologna', wealthTier: 1 },
  { country: 'Italia', city: 'Firenze', wealthTier: 1 },
  { country: 'Italia', city: 'Padova', wealthTier: 1 },
  { country: 'Italia', city: 'Torino', wealthTier: 1 },
  { country: 'Italia', city: 'Roma', wealthTier: 1 },

  // Nord America (hub ad alto reddito)
  { country: 'Stati Uniti', city: 'New York', wealthTier: 1 },
  { country: 'Stati Uniti', city: 'San Francisco', wealthTier: 1 },
  { country: 'Stati Uniti', city: 'Austin', wealthTier: 1 },
  { country: 'Stati Uniti', city: 'Seattle', wealthTier: 1 },
  { country: 'Stati Uniti', city: 'Boston', wealthTier: 1 },
  { country: 'Stati Uniti', city: 'Miami', wealthTier: 1 },
  { country: 'Stati Uniti', city: 'Chicago', wealthTier: 1 },
  { country: 'Stati Uniti', city: 'Los Angeles', wealthTier: 1 },
  { country: 'Canada', city: 'Toronto', wealthTier: 1 },
  { country: 'Canada', city: 'Vancouver', wealthTier: 1 },

  // Golfo, Asia avanzata & Oceania
  { country: 'Emirati Arabi Uniti', city: 'Dubai', wealthTier: 1 },
  { country: 'Emirati Arabi Uniti', city: 'Abu Dhabi', wealthTier: 1 },
  { country: 'Singapore', city: 'Singapore', wealthTier: 1 },
  { country: 'Giappone', city: 'Tokyo', wealthTier: 1 },
  { country: 'Giappone', city: 'Osaka', wealthTier: 1 },
  { country: 'Corea del Sud', city: 'Seul', wealthTier: 1 },
  { country: 'Australia', city: 'Sydney', wealthTier: 1 },
  { country: 'Australia', city: 'Melbourne', wealthTier: 1 },
  { country: 'Nuova Zelanda', city: 'Auckland', wealthTier: 1 },

  // TIER 2 · Mercati europei e regionali sviluppati
  { country: 'Spagna', city: 'Madrid', wealthTier: 2 },
  { country: 'Spagna', city: 'Barcellona', wealthTier: 2 },
  { country: 'Spagna', city: 'Bilbao', wealthTier: 2 },
  { country: 'Spagna', city: 'Valencia', wealthTier: 2 },
  { country: 'Portogallo', city: 'Lisbona', wealthTier: 2 },
  { country: 'Portogallo', city: 'Porto', wealthTier: 2 },
  { country: 'Francia', city: 'Marsiglia', wealthTier: 2 },
  { country: 'Italia', city: 'Napoli', wealthTier: 2 },
  { country: 'Italia', city: 'Bari', wealthTier: 2 },
  { country: 'Italia', city: 'Palermo', wealthTier: 2 },
  { country: 'Repubblica Ceca', city: 'Praga', wealthTier: 2 },
  { country: 'Polonia', city: 'Varsavia', wealthTier: 2 },
  { country: 'Grecia', city: 'Atene', wealthTier: 2 },

  // TIER 3 · Altri mercati globali (in coda dopo Tier 1 e Tier 2)
  { country: 'Messico', city: 'Città del Messico', wealthTier: 3 },
  { country: 'Messico', city: 'Guadalajara', wealthTier: 3 },
  { country: 'Brasile', city: 'San Paolo', wealthTier: 3 },
  { country: 'Brasile', city: 'Curitiba', wealthTier: 3 },
  { country: 'Argentina', city: 'Buenos Aires', wealthTier: 3 },
  { country: 'Cile', city: 'Santiago', wealthTier: 3 },
  { country: 'Colombia', city: 'Bogotà', wealthTier: 3 },
  { country: 'Perù', city: 'Lima', wealthTier: 3 },
  { country: 'Thailandia', city: 'Bangkok', wealthTier: 3 },
  { country: 'Malaysia', city: 'Kuala Lumpur', wealthTier: 3 },
  { country: 'India', city: 'Bengaluru', wealthTier: 3 },
  { country: 'Vietnam', city: 'Ho Chi Minh', wealthTier: 3 },
  { country: 'Turchia', city: 'Istanbul', wealthTier: 3 },
  { country: 'Sudafrica', city: 'Città del Capo', wealthTier: 3 },
  { country: 'Marocco', city: 'Casablanca', wealthTier: 3 },
  { country: 'Kenya', city: 'Nairobi', wealthTier: 3 },
];

const CATEGORY_KEYS = Object.keys(CATEGORY_PRESETS);

function deterministicShuffle<T>(items: T[], initialSeed: number): T[] {
  let seed = initialSeed;
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function buildPairsForCities(cities: GlobalCity[]): AutopilotTargetInfo[] {
  const out: AutopilotTargetInfo[] = [];
  for (const cityObj of cities) {
    for (const catKey of CATEGORY_KEYS) {
      out.push({
        country: cityObj.country,
        city: cityObj.city,
        categoryKey: catKey,
        categoryLabel: CATEGORY_PRESETS[catKey]?.label || catKey,
        wealthTier: cityObj.wealthTier,
      });
    }
  }
  return out;
}

// Wealth-first rotation: all Tier 1 affluent hubs first (diversified across sectors & continents), then Tier 2, then Tier 3
const WEALTH_PRIORITY_TARGETS: AutopilotTargetInfo[] = [
  ...deterministicShuffle(buildPairsForCities(GLOBAL_CITIES.filter((c) => c.wealthTier === 1)), 902101),
  ...deterministicShuffle(buildPairsForCities(GLOBAL_CITIES.filter((c) => c.wealthTier === 2)), 441202),
  ...deterministicShuffle(buildPairsForCities(GLOBAL_CITIES.filter((c) => c.wealthTier === 3)), 773303),
];

const BALANCED_GLOBAL_TARGETS: AutopilotTargetInfo[] = deterministicShuffle(
  buildPairsForCities(GLOBAL_CITIES),
  133742
);

const AVAILABLE_AUTOPILOT_COUNTRIES: AutopilotCountryOption[] = (() => {
  const map = new Map<string, { citiesCount: number; wealthTier: 1 | 2 | 3 }>();
  for (const item of GLOBAL_CITIES) {
    const existing = map.get(item.country);
    if (!existing) {
      map.set(item.country, { citiesCount: 1, wealthTier: item.wealthTier });
    } else {
      existing.citiesCount += 1;
      if (item.wealthTier < existing.wealthTier) existing.wealthTier = item.wealthTier;
    }
  }
  return Array.from(map.entries())
    .map(([country, info]) => ({
      country,
      citiesCount: info.citiesCount,
      wealthTier: info.wealthTier,
    }))
    .sort((a, b) => a.wealthTier - b.wealthTier || b.citiesCount - a.citiesCount || a.country.localeCompare(b.country, 'it'));
})();

const VALID_COUNTRY_SET = new Set(AVAILABLE_AUTOPILOT_COUNTRIES.map((c) => c.country));
const VALID_CATEGORY_SET = new Set(CATEGORY_KEYS);

const AVAILABLE_AUTOPILOT_CATEGORIES: AutopilotCategoryOption[] = CATEGORY_KEYS.map((key) => ({
  key,
  label: CATEGORY_PRESETS[key]?.label || key,
}));

function sanitizeCountryList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const val of raw) {
    const s = String(val || '').trim();
    if (VALID_COUNTRY_SET.has(s)) {
      seen.add(s);
    }
  }
  return Array.from(seen);
}

function sanitizeCategoryList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const val of raw) {
    const s = String(val || '').trim();
    if (VALID_CATEGORY_SET.has(s)) {
      seen.add(s);
    }
  }
  return Array.from(seen);
}

function sameStringArray(a: string[] | undefined, b: string[] | undefined): boolean {
  const listA = a || [];
  const listB = b || [];
  if (listA.length !== listB.length) return false;
  return listA.every((item, idx) => item === listB[idx]);
}

function getActiveTargets(scope: AutopilotTargetScope): AutopilotTargetInfo[] {
  const base = scope.wealthPriority !== false ? WEALTH_PRIORITY_TARGETS : BALANCED_GLOBAL_TARGETS;
  const countries = scope.countries && scope.countries.length > 0 ? new Set(scope.countries) : null;
  const categories = scope.categories && scope.categories.length > 0 ? new Set(scope.categories) : null;
  if (!countries && !categories) return base;
  return base.filter((t) => {
    if (countries && !countries.has(t.country)) return false;
    if (categories && !categories.has(t.categoryKey)) return false;
    return true;
  });
}

interface PersistedAutopilotStats {
  cyclesCompleted: number;
  totalDiscovered: number;
  startedAt: string;
  lastError: string;
}

function readStats(): PersistedAutopilotStats {
  const raw = getSetting('autopilot_stats_json', '{}');
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedAutopilotStats>;
    return {
      cyclesCompleted: Number(parsed.cyclesCompleted || 0),
      totalDiscovered: Number(parsed.totalDiscovered || 0),
      startedAt: String(parsed.startedAt || ''),
      lastError: String(parsed.lastError || ''),
    };
  } catch {
    return { cyclesCompleted: 0, totalDiscovered: 0, startedAt: '', lastError: '' };
  }
}

function writeStats(stats: PersistedAutopilotStats): void {
  setSetting('autopilot_stats_json', JSON.stringify(stats));
}

function readCursor(totalTargets: number): number {
  const raw = Number(getSetting('autopilot_cursor', '0'));
  if (!Number.isFinite(raw) || raw < 0 || totalTargets <= 0) return 0;
  return raw % totalTargets;
}

function writeCursor(cursor: number, totalTargets: number): void {
  if (totalTargets <= 0) return;
  const normalized = ((cursor % totalTargets) + totalTargets) % totalTargets;
  setSetting('autopilot_cursor', String(normalized));
}

export function getAutopilotTargetScope(): AutopilotTargetScope {
  const raw = getSetting('autopilot_targets_json', '{}');
  try {
    const parsed = JSON.parse(raw) as Partial<AutopilotTargetScope>;
    const noWebsite = parsed.noWebsite !== false;
    const improvableWebsite = parsed.improvableWebsite !== false;
    const costReduction = parsed.costReduction !== false;
    const wealthPriority = parsed.wealthPriority !== false;
    const countries = sanitizeCountryList(parsed.countries);
    const categories = sanitizeCategoryList(parsed.categories);
    const verifyBeforeSave = parsed.verifyBeforeSave !== false;
    if (!noWebsite && !improvableWebsite && !costReduction) {
      return {
        noWebsite: true,
        improvableWebsite: true,
        costReduction: true,
        wealthPriority,
        countries,
        categories,
        verifyBeforeSave,
      };
    }
    return {
      noWebsite,
      improvableWebsite,
      costReduction,
      wealthPriority,
      countries,
      categories,
      verifyBeforeSave,
    };
  } catch {
    return {
      noWebsite: true,
      improvableWebsite: true,
      costReduction: true,
      wealthPriority: true,
      countries: [],
      categories: [],
      verifyBeforeSave: true,
    };
  }
}

export function getAutopilotConcurrency(): number {
  const raw = Number(getSetting('autopilot_concurrency', '3'));
  if (!Number.isFinite(raw)) return 3;
  return Math.max(1, Math.min(5, Math.round(raw)));
}

export function setAutopilotConcurrency(count: number): number {
  const clamped = Math.max(1, Math.min(5, Math.round(Number(count) || 3)));
  setSetting('autopilot_concurrency', String(clamped));
  logOperation('AUTOPILOT_CONCURRENCY', `Concorrenza Autopilot impostata a ${clamped} ricerche simultanee`);
  return clamped;
}

export function setAutopilotTargetScope(
  scope: Partial<AutopilotTargetScope> & { parallelWorkers?: number }
): { ok: boolean; targetScope: AutopilotTargetScope; parallelWorkers: number; error?: string } {
  const current = getAutopilotTargetScope();
  const nextCountries =
    scope.countries !== undefined ? sanitizeCountryList(scope.countries) : current.countries || [];
  const nextCategories =
    scope.categories !== undefined ? sanitizeCategoryList(scope.categories) : current.categories || [];
  const next: AutopilotTargetScope = {
    noWebsite: typeof scope.noWebsite === 'boolean' ? scope.noWebsite : current.noWebsite,
    improvableWebsite:
      typeof scope.improvableWebsite === 'boolean' ? scope.improvableWebsite : current.improvableWebsite,
    costReduction: typeof scope.costReduction === 'boolean' ? scope.costReduction : current.costReduction,
    wealthPriority:
      typeof scope.wealthPriority === 'boolean' ? scope.wealthPriority : current.wealthPriority !== false,
    countries: nextCountries,
    categories: nextCategories,
    verifyBeforeSave:
      typeof scope.verifyBeforeSave === 'boolean' ? scope.verifyBeforeSave : current.verifyBeforeSave !== false,
  };
  if (!next.noWebsite && !next.improvableWebsite && !next.costReduction) {
    return {
      ok: false,
      targetScope: current,
      parallelWorkers: getAutopilotConcurrency(),
      error: "Seleziona almeno un criterio di ricerca per l'Autopilot.",
    };
  }
  const activeTargets = getActiveTargets(next);
  if (activeTargets.length === 0) {
    return {
      ok: false,
      targetScope: current,
      parallelWorkers: getAutopilotConcurrency(),
      error: 'Nessuna combinazione città/categoria disponibile per i filtri selezionati.',
    };
  }

  setSetting('autopilot_targets_json', JSON.stringify(next));

  const focusChanged =
    !sameStringArray(current.countries, next.countries) ||
    !sameStringArray(current.categories, next.categories);
  if (focusChanged || (next.wealthPriority && !current.wealthPriority)) {
    setSetting('autopilot_cursor', '0');
  }

  if (focusChanged && loopRunning && workerSlots.size > 0) {
    const allowedCountries = nextCountries.length > 0 ? new Set(nextCountries) : null;
    const allowedCategories = nextCategories.length > 0 ? new Set(nextCategories) : null;
    for (const slot of workerSlots.values()) {
      if (!slot.target) continue;
      const matchesCountry = !allowedCountries || allowedCountries.has(slot.target.country);
      const matchesCategory = !allowedCategories || allowedCategories.has(slot.target.categoryKey);
      if (!matchesCountry || !matchesCategory) {
        slot.skipSignal = true;
        slot.target = null;
        if (slot.jobId) {
          stopSearchJob(slot.jobId);
        }
      }
    }
  }

  const parallelWorkers =
    typeof scope.parallelWorkers === 'number'
      ? setAutopilotConcurrency(scope.parallelWorkers)
      : getAutopilotConcurrency();

  const focusLabel = [
    nextCountries.length > 0 ? `nazioni=[${nextCountries.join(', ')}]` : 'nazioni=tutte',
    nextCategories.length > 0 ? `categorie=[${nextCategories.join(', ')}]` : 'categorie=tutte',
    `verifica_pre_salvataggio=${next.verifyBeforeSave ? 'SI' : 'NO'}`,
  ].join(', ');

  logOperation(
    'AUTOPILOT_CONFIG',
    `Criteri Autopilot aggiornati (${parallelWorkers}x paralleli): ${focusLabel}, senza sito=${next.noWebsite ? 'SI' : 'NO'}, migliorabili=${next.improvableWebsite ? 'SI' : 'NO'}, taglio costi=${next.costReduction ? 'SI' : 'NO'}, priorità zone ricche=${next.wealthPriority ? 'SI' : 'NO'}`
  );
  return { ok: true, targetScope: next, parallelWorkers };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let loopRunning = false;
let stopRequested = false;
let quotaPaused = false;
let pauseReason = '';
let poolEpoch = 0;

const workerSlots = new Map<
  number,
  {
    jobId: string | null;
    target: AutopilotTargetInfo | null;
    skipSignal: boolean;
  }
>();

function getAvailableAutopilotServers(): string[] {
  const candidates = [
    'overpass',
    'photon',
    'wikidata_sparql',
    'wikipedia_geosearch',
    'searxng_public',
    'bbb_directory',
    'foursquare_pro',
    'geoapify_free',
  ];
  return candidates.filter((sid) => assertQuotaAvailable(sid).allowed);
}

function claimNextTarget(targets: AutopilotTargetInfo[]): { cursor: number; target: AutopilotTargetInfo } {
  const cursor = readCursor(targets.length);
  const target = targets[cursor];
  writeCursor(cursor + 1, targets.length);
  return { cursor, target };
}

async function runSingleAutopilotWorker(workerId: number, epoch: number): Promise<void> {
  // Slight initial stagger so multiple Nominatim lookups queue smoothly without simultaneous bursts
  if (workerId > 0) {
    await sleep(workerId * 650);
  }

  while (!stopRequested && poolEpoch === epoch && getSetting('autopilot_enabled', 'false') === 'true') {
    const allowedWorkers = getAutopilotConcurrency();
    if (workerId >= allowedWorkers) {
      await sleep(1200);
      continue;
    }

    const nomQuota = assertQuotaAvailable('nominatim');
    const availableServers = getAvailableAutopilotServers();

    if (!nomQuota.allowed || availableServers.length === 0) {
      quotaPaused = true;
      pauseReason = !nomQuota.allowed
        ? nomQuota.reason || 'Quota giornaliera Nominatim raggiunta (0 €).'
        : 'Tutte le fonti gratuite hanno raggiunto il limite giornaliero. Ripresa automatica al ripristino quota.';
      if (workerId === 0) {
        logOperation('AUTOPILOT_QUOTA_PAUSE', pauseReason);
      }
      for (let i = 0; i < 60; i += 1) {
        if (stopRequested || poolEpoch !== epoch || getSetting('autopilot_enabled', 'false') !== 'true') break;
        await sleep(500);
      }
      continue;
    }

    quotaPaused = false;
    pauseReason = '';

    const scope = getAutopilotTargetScope();
    const targets = getActiveTargets(scope);
    if (targets.length === 0) {
      await sleep(1000);
      continue;
    }
    const { target } = claimNextTarget(targets);

    const slot = { jobId: null as string | null, target, skipSignal: false };
    workerSlots.set(workerId, slot);

    try {
      const websiteFilter: 'all' | 'with_website' | 'without_website' =
        !scope.noWebsite && (scope.improvableWebsite || scope.costReduction)
          ? 'with_website'
          : scope.noWebsite && !scope.improvableWebsite && !scope.costReduction
            ? 'without_website'
            : 'all';
      const priorityMode =
        scope.improvableWebsite || scope.costReduction ? 'improvable_or_cost_cut' : 'no_website';
      const verifyBeforeSave = scope.verifyBeforeSave !== false;

      const { jobId } = await runAutomatedSearchJob({
        country: target.country,
        city: target.city,
        categoryKey: target.categoryKey,
        targetCount: 100,
        priorityMode,
        autoAnalyze: true,
        auditMode: verifyBeforeSave ? 'immediate' : 'queued',
        verifyBeforeSave,
        enabledServers: availableServers,
        websiteFilter,
      });

      slot.jobId = jobId;
      const maxWaitMs = 210_000;
      const stepStart = Date.now();

      while (!stopRequested && !slot.skipSignal && poolEpoch === epoch) {
        await sleep(700);
        const row = db
          .prepare('SELECT status, found_count, error_message FROM search_jobs WHERE id = ?')
          .get(jobId) as { status: string; found_count: number; error_message: string } | undefined;

        if (!row) break;
        if (row.status !== 'running' && row.status !== 'paused') {
          const stats = readStats();
          stats.cyclesCompleted += 1;
          stats.totalDiscovered += Number(row.found_count || 0);
          if (row.status === 'error' && row.error_message) {
            stats.lastError = `${target.city} (${target.categoryLabel}): ${row.error_message}`;
          } else if (stats.lastError && workerId === 0) {
            stats.lastError = '';
          }
          writeStats(stats);
          break;
        }

        if (Date.now() - stepStart > maxWaitMs) {
          stopSearchJob(jobId);
          break;
        }
      }

      if ((stopRequested || slot.skipSignal || poolEpoch !== epoch) && slot.jobId) {
        stopSearchJob(slot.jobId);
      }
    } catch (err) {
      const stats = readStats();
      stats.lastError = err instanceof Error ? err.message : 'Errore ciclo autopilot';
      writeStats(stats);
    } finally {
      workerSlots.delete(workerId);
    }

    if (stopRequested || poolEpoch !== epoch || getSetting('autopilot_enabled', 'false') !== 'true') {
      break;
    }

    startBackgroundAuditQueue();

    const cooldownMs = slot.skipSignal ? 250 : 1200;
    const slices = Math.ceil(cooldownMs / 250);
    for (let i = 0; i < slices; i += 1) {
      if (stopRequested || poolEpoch !== epoch || getSetting('autopilot_enabled', 'false') !== 'true') break;
      await sleep(250);
    }
  }
}

async function runAutopilotPool(): Promise<void> {
  if (loopRunning) return;
  loopRunning = true;
  stopRequested = false;
  poolEpoch += 1;
  const epoch = poolEpoch;

  try {
    // Always spawn 5 lightweight worker slots; active slots dynamically honor getAutopilotConcurrency() (1..5)
    const maxSlots = 5;
    await Promise.all(
      Array.from({ length: maxSlots }, (_, idx) => runSingleAutopilotWorker(idx, epoch))
    );
  } finally {
    if (poolEpoch === epoch) {
      loopRunning = false;
      workerSlots.clear();
    }
  }
}

export function getAutopilotStatus(): AutopilotStatus {
  const enabled = getSetting('autopilot_enabled', 'false') === 'true';
  const targetScope = getAutopilotTargetScope();
  const parallelWorkers = getAutopilotConcurrency();
  const targets = getActiveTargets(targetScope);
  const cursor = readCursor(targets.length);
  const stats = readStats();
  const nextIndex = targets.length > 0 ? (cursor + 1) % targets.length : 0;

  const activeSlots = Array.from(workerSlots.values()).filter((s) => s.target !== null);
  const activeJobIds = activeSlots.map((s) => s.jobId).filter((id): id is string => Boolean(id));
  const activeTargets = activeSlots
    .map((s) => s.target)
    .filter((t): t is AutopilotTargetInfo => Boolean(t));

  return {
    enabled,
    running: loopRunning,
    quotaPaused,
    pauseReason,
    activeJobId: activeJobIds[0] || null,
    activeJobIds,
    parallelWorkers,
    cursor,
    totalTargets: targets.length,
    cyclesCompleted: stats.cyclesCompleted,
    totalDiscovered: stats.totalDiscovered,
    startedAt: stats.startedAt,
    lastError: stats.lastError,
    targetScope,
    currentTarget: activeTargets[0] || targets[cursor] || null,
    activeTargets,
    nextTarget: targets[nextIndex] || null,
    availableCountries: AVAILABLE_AUTOPILOT_COUNTRIES,
    availableCategories: AVAILABLE_AUTOPILOT_CATEGORIES,
  };
}

export function startAutopilot(): AutopilotStatus {
  const stats = readStats();
  if (!stats.startedAt) {
    stats.startedAt = new Date().toISOString();
  }
  stats.lastError = '';
  writeStats(stats);

  setSetting('autopilot_enabled', 'true');
  stopRequested = false;
  quotaPaused = false;
  pauseReason = '';
  const workers = getAutopilotConcurrency();
  logOperation(
    'AUTOPILOT_START',
    `Autopilot Globale Parallelo avviato (${workers} ricerche simultanee con priorità zone ad alto reddito)`
  );

  void runAutopilotPool();
  return getAutopilotStatus();
}

export function stopAutopilot(): AutopilotStatus {
  setSetting('autopilot_enabled', 'false');
  stopRequested = true;
  quotaPaused = false;
  pauseReason = '';

  for (const slot of workerSlots.values()) {
    slot.skipSignal = true;
    if (slot.jobId) {
      stopSearchJob(slot.jobId);
    }
  }
  logOperation('AUTOPILOT_STOP', "Autopilot Globale Continuo arrestato dall'utente");
  return getAutopilotStatus();
}

export function skipAutopilotStep(): AutopilotStatus {
  const scope = getAutopilotTargetScope();
  const targets = getActiveTargets(scope);
  const cursor = readCursor(targets.length);
  if (loopRunning && workerSlots.size > 0) {
    for (const slot of workerSlots.values()) {
      slot.skipSignal = true;
      if (slot.jobId) {
        stopSearchJob(slot.jobId);
      }
    }
  } else {
    writeCursor(cursor + 1, targets.length);
  }
  logOperation('AUTOPILOT_SKIP', 'Tappe Autopilot Globale saltate verso le città successive');
  return getAutopilotStatus();
}

export function initAutopilotAutoResume(): void {
  db.prepare("UPDATE search_jobs SET status = 'stopped', updated_at = ? WHERE status = 'running'").run(
    new Date().toISOString()
  );

  // One-time cursor alignment to ensure active Autopilot immediately begins from Tier 1 wealthy hubs
  if (getSetting('autopilot_wealth_migrated', '0') !== '1') {
    setSetting('autopilot_cursor', '0');
    setSetting('autopilot_wealth_migrated', '1');
  }

  if (getSetting('autopilot_enabled', 'false') === 'true') {
    logOperation('AUTOPILOT_RESUME', 'Autopilot Globale Parallelo ripreso con priorità alle zone più ricche');
    void runAutopilotPool();
  }
}
