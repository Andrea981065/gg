import React, { useEffect, useState } from 'react';
import { Search, Play, Pause, Square, PlusCircle, AlertCircle, Activity, Globe, SkipForward, ShieldCheck } from 'lucide-react';
import type {
  AuditQueueStatus,
  AutopilotStatus,
  AutopilotTargetScope,
  ContactCleanupStatus,
  MissingWebsiteSweepStatus,
  SearchJob,
} from '../types';
import { safeFetchJson } from '../utils/safeFetch';

interface SearchViewProps {
  autopilot: AutopilotStatus | null;
  autopilotBusy: boolean;
  autopilotDisabled?: boolean;
  onAutopilotAction: (action: 'start' | 'stop' | 'skip') => Promise<void>;
  onUpdateAutopilotScope: (scope: Partial<AutopilotTargetScope> & { parallelWorkers?: number }) => Promise<void>;
  onJobsUpdated: () => void;
  onViewLeads: () => void;
}

interface DiscoveryServerOption {
  id: string;
  label: string;
  requiresKey: boolean;
  hasKey: boolean;
}

export const SearchView: React.FC<SearchViewProps> = ({
  autopilot,
  autopilotBusy,
  autopilotDisabled = false,
  onAutopilotAction,
  onUpdateAutopilotScope,
  onJobsUpdated,
  onViewLeads,
}) => {
  const [presets, setPresets] = useState<Array<{ key: string; label: string }>>([]);
  const [servers, setServers] = useState<DiscoveryServerOption[]>([]);
  const [enabledServers, setEnabledServers] = useState<string[]>([
    'overpass',
    'photon',
    'wikidata_sparql',
    'wikipedia_geosearch',
    'searxng_public',
    'bbb_directory',
  ]);
  const [jobs, setJobs] = useState<SearchJob[]>([]);

  const [country, setCountry] = useState('Italia');
  const [region, setRegion] = useState('');
  const [city, setCity] = useState('Milano');
  const [postalCode, setPostalCode] = useState('');
  const [categoryKey, setCategoryKey] = useState('ristoranti');
  const [extraCategories, setExtraCategories] = useState<string[]>([]);
  const [showMultiSectorPicker, setShowMultiSectorPicker] = useState(false);
  const [customSector, setCustomSector] = useState('');
  const [targetCount, setTargetCount] = useState(50);
  const [priorityMode, setPriorityMode] = useState('no_website_or_outdated');
  const [autoAnalyze, setAutoAnalyze] = useState(true);
  const [verifyBeforeSave, setVerifyBeforeSave] = useState(false);
  const [auditMode, setAuditMode] = useState<'queued' | 'immediate'>('queued');
  const [auditQueue, setAuditQueue] = useState<AuditQueueStatus | null>(null);
  const [missingSweep, setMissingSweep] = useState<MissingWebsiteSweepStatus | null>(null);
  const [contactCleanup, setContactCleanup] = useState<ContactCleanupStatus | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [scopeHint, setScopeHint] = useState('');
  const [showAllAutopilotCountries, setShowAllAutopilotCountries] = useState(false);
  const [showAllAutopilotCategories, setShowAllAutopilotCategories] = useState(false);

  // Manual single business entry
  const [manualName, setManualName] = useState('');
  const [manualCity, setManualCity] = useState('');
  const [manualCountry, setManualCountry] = useState('Italia');
  const [manualCategory, setManualCategory] = useState('Ristoranti');
  const [manualWebsite, setManualWebsite] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [manualFeedback, setManualFeedback] = useState('');

  const loadJobs = async () => {
    const [jobsRes, queueRes, sweepRes, cleanupRes] = await Promise.all([
      safeFetchJson<{ jobs?: SearchJob[] }>('/api/search/jobs'),
      safeFetchJson<AuditQueueStatus>('/api/audit-queue/status'),
      safeFetchJson<MissingWebsiteSweepStatus>('/api/missing-websites-sweep/status'),
      safeFetchJson<ContactCleanupStatus>('/api/contact-cleanup/status'),
    ]);
    if (jobsRes.ok && jobsRes.data?.jobs) setJobs(jobsRes.data.jobs);
    if (queueRes.ok && queueRes.data) setAuditQueue(queueRes.data);
    if (sweepRes.ok && sweepRes.data) setMissingSweep(sweepRes.data);
    if (cleanupRes.ok && cleanupRes.data) setContactCleanup(cleanupRes.data);
  };

  useEffect(() => {
    void safeFetchJson<{ presets?: Array<{ key: string; label: string }> }>('/api/search/presets').then((r) => {
      if (r.ok && r.data?.presets) setPresets(r.data.presets);
    });
    void safeFetchJson<{ servers?: DiscoveryServerOption[] }>('/api/search/servers').then((r) => {
      if (r.ok && r.data?.servers) {
        const list = r.data.servers;
        setServers(list);
        const defaults = list.filter((s) => s.hasKey).map((s) => s.id);
        if (defaults.length > 0) setEnabledServers(defaults);
      }
    });
    void loadJobs();
  }, []);

  useEffect(() => {
    const hasRunning =
      jobs.some((j) => j.status === 'running' || j.status === 'paused') ||
      Boolean(auditQueue?.running) ||
      Boolean(missingSweep?.running) ||
      Boolean(contactCleanup?.running) ||
      Boolean(autopilot?.running);
    if (!hasRunning) return;
    const id = setInterval(() => {
      loadJobs();
      onJobsUpdated();
    }, 1500);
    return () => clearInterval(id);
  }, [jobs, auditQueue?.running, missingSweep?.running, contactCleanup?.running, autopilot?.running, onJobsUpdated]);

  const toggleServer = (serverId: string) => {
    setEnabledServers((prev) =>
      prev.includes(serverId) ? prev.filter((id) => id !== serverId) : [...prev, serverId]
    );
  };

  const parsedCities = Array.from(
    new Set(
      city
        .split(/[,;\n]+/)
        .map((c) => c.trim())
        .filter(Boolean)
    )
  );
  const selectedCategoryKeys = Array.from(
    new Set([categoryKey, ...(categoryKey === 'custom' ? [] : extraCategories)].filter(Boolean))
  );
  const plannedJobCount = Math.min(15, Math.max(1, parsedCities.length * selectedCategoryKeys.length));

  const toggleExtraCategory = (key: string) => {
    setExtraCategories((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleStartSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg('');
    const websiteFilter =
      priorityMode === 'no_website'
        ? 'without_website'
        : priorityMode === 'existing_improvable_or_cost_cut'
          ? 'with_website'
          : 'all';

    try {
      const isBatch = parsedCities.length > 1 || selectedCategoryKeys.length > 1;
      const endpoint = isBatch ? '/api/search/start-batch' : '/api/search/start';
      const payload = isBatch
        ? {
            country,
            region,
            cities: parsedCities,
            postalCode,
            categoryKeys: selectedCategoryKeys,
            customSector,
            targetCount,
            priorityMode,
            autoAnalyze: verifyBeforeSave ? true : autoAnalyze,
            auditMode: verifyBeforeSave ? 'immediate' : auditMode,
            verifyBeforeSave,
            enabledServers,
            websiteFilter,
          }
        : {
            country,
            region,
            city: parsedCities[0] || city,
            postalCode,
            categoryKey,
            customSector,
            targetCount,
            priorityMode,
            autoAnalyze: verifyBeforeSave ? true : autoAnalyze,
            auditMode: verifyBeforeSave ? 'immediate' : auditMode,
            verifyBeforeSave,
            enabledServers,
            websiteFilter,
          };

      const res = await safeFetchJson<{ error?: string }>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setErrorMsg(res.error || res.data?.error || 'Impossibile avviare la ricerca');
      } else {
        await loadJobs();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleJobAction = async (jobId: string, action: 'pause' | 'resume' | 'stop') => {
    const res = await safeFetchJson(`/api/search/${jobId}/${action}`, { method: 'POST' });
    if (res.ok) {
      await loadJobs();
      onJobsUpdated();
    }
  };

  const handleAuditQueueAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    const res = await safeFetchJson<AuditQueueStatus>(`/api/audit-queue/${action}`, { method: 'POST' });
    if (res.ok && res.data) {
      setAuditQueue(res.data);
      onJobsUpdated();
    }
  };

  const handleMissingSweepAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    const res = await safeFetchJson<MissingWebsiteSweepStatus>(`/api/missing-websites-sweep/${action}`, {
      method: 'POST',
    });
    if (res.ok && res.data) {
      setMissingSweep(res.data);
      onJobsUpdated();
    }
  };

  const handleContactCleanupAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    const res = await safeFetchJson<ContactCleanupStatus>(`/api/contact-cleanup/${action}`, {
      method: 'POST',
    });
    if (res.ok && res.data) {
      setContactCleanup(res.data);
      onJobsUpdated();
    }
  };

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualBusy(true);
    setManualFeedback('');
    try {
      const res = await safeFetchJson<{
        business?: { name: string; lead_score: number };
        error?: string;
      }>('/api/businesses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: manualName,
          city: manualCity,
          country: manualCountry,
          category: manualCategory,
          website_url: manualWebsite,
          email: manualEmail,
          phone: manualPhone,
        }),
      });
      if (res.ok && res.data?.business) {
        setManualFeedback(
          `Azienda "${res.data.business.name}" salvata e analizzata (Lead Score ${res.data.business.lead_score}/100).`
        );
        setManualName('');
        setManualWebsite('');
        setManualEmail('');
        setManualPhone('');
        onJobsUpdated();
      } else {
        setManualFeedback(res.error || res.data?.error || 'Errore inserimento');
      }
    } finally {
      setManualBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Global Continuous Autopilot Controller (0 EUR) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 theme-accent-text shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Autopilot Globale Continuo (0 €)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Quando avviato, ruota automaticamente su città di tutto il mondo e su tutti i 23 settori fino allo Stop, accodando l'audit dei siti web e salvando i lead in locale. Riprende in automatico al riavvio dell'app se lasciato attivo.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {autopilotDisabled ? (
              <button
                type="button"
                disabled
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-md whitespace-nowrap cursor-not-allowed opacity-75"
              >
                <Play className="w-3.5 h-3.5 shrink-0" />
                <span>Autopilot disattivato (Demo)</span>
              </button>
            ) : autopilot?.enabled ? (
              <>
                <button
                  type="button"
                  disabled={autopilotBusy}
                  onClick={() => onAutopilotAction('skip')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border theme-accent-outline rounded-md transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  <SkipForward className="w-3.5 h-3.5 shrink-0" />
                  <span>Salta tappa</span>
                </button>
                <button
                  type="button"
                  disabled={autopilotBusy}
                  onClick={() => onAutopilotAction('stop')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-red-600 hover:bg-red-700 text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  <Square className="w-3.5 h-3.5 shrink-0" />
                  <span>Stop Autopilot</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={autopilotBusy}
                onClick={() => onAutopilotAction('start')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium theme-accent-btn rounded-md transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <Play className="w-3.5 h-3.5 shrink-0" />
                <span>Avvia Autopilot Globale</span>
              </button>
            )}
          </div>
        </div>

        {autopilot?.quotaPaused && autopilot.pauseReason && (
          <div className="p-3 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-md">
            {autopilot.pauseReason}
          </div>
        )}

        {autopilot?.lastError && !autopilot.quotaPaused && (
          <div className="p-3 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded-md">
            Ultimo avviso tappa: {autopilot.lastError}
          </div>
        )}

        {/* Parallel Concurrency + Selective Target Criteria */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Seleziona quali PMI e aziende cercare in Autopilot
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {scopeHint && (
                <span className="text-[11px] text-amber-600 dark:text-amber-400">{scopeHint}</span>
              )}
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Ricerche simultanee:</span>
              <div className="inline-flex rounded-md border border-slate-300 dark:border-slate-700 overflow-hidden">
                {[1, 2, 3, 4, 5].map((w) => {
                  const activeWorkers = autopilot?.parallelWorkers ?? 3;
                  const active = activeWorkers === w;
                  return (
                    <button
                      key={w}
                      type="button"
                      onClick={() => onUpdateAutopilotScope({ parallelWorkers: w })}
                      className={`px-2 py-0.5 text-[11px] font-mono tabular-nums transition-colors ${
                        active
                          ? 'theme-accent-btn font-semibold'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-[var(--accent-soft)]'
                      }`}
                    >
                      {w}x
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 text-xs">
            {(
              [
                {
                  key: 'wealthPriority' as const,
                  title: 'Priorità zone e stati più ricchi',
                  desc: 'Precedenza a Svizzera, USA, UK, Nord EU, Germania, Nord Italia, EAU, Singapore',
                },
                {
                  key: 'noWebsite' as const,
                  title: 'Senza sito o solo social',
                  desc: 'Attività locali e PMI prive di dominio proprio (Cat. A–B)',
                },
                {
                  key: 'improvableWebsite' as const,
                  title: 'PMI con sito migliorabile',
                  desc: 'Siti esistenti lenti, non mobile o datati (Cat. D–G)',
                },
                {
                  key: 'costReduction' as const,
                  title: 'PMI per taglio costi di mantenimento',
                  desc: 'Siti su Wix/Shopify/WP pesanti o con commissioni riducibili',
                },
              ]
            ).map((opt) => {
              const scope: AutopilotTargetScope = {
                noWebsite: autopilot?.targetScope?.noWebsite ?? true,
                improvableWebsite: autopilot?.targetScope?.improvableWebsite ?? true,
                costReduction: autopilot?.targetScope?.costReduction ?? true,
                wealthPriority: autopilot?.targetScope?.wealthPriority ?? true,
                countries: autopilot?.targetScope?.countries ?? [],
                categories: autopilot?.targetScope?.categories ?? [],
                verifyBeforeSave: autopilot?.targetScope?.verifyBeforeSave ?? true,
              };
              const checked = Boolean(scope[opt.key]);
              return (
                <label
                  key={opt.key}
                  className={`flex items-start gap-2.5 p-2.5 border rounded-md cursor-pointer transition-colors ${
                    checked
                      ? 'theme-accent-soft text-slate-900 dark:text-slate-100'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      const next = { ...scope, [opt.key]: !checked };
                      if (!next.noWebsite && !next.improvableWebsite && !next.costReduction) {
                        setScopeHint('Mantieni almeno un criterio web/costi selezionato.');
                        return;
                      }
                      setScopeHint('');
                      onUpdateAutopilotScope(next);
                    }}
                    className="mt-0.5 rounded border-slate-300 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="font-medium leading-snug">{opt.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                      {opt.desc}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>

          {(() => {
            const verifyEnabled = autopilot?.targetScope?.verifyBeforeSave ?? true;
            return (
              <label
                className={`flex items-center justify-between gap-3 px-3 py-2 text-xs border rounded-md cursor-pointer transition-colors ${
                  verifyEnabled
                    ? 'theme-accent-soft text-slate-900 dark:text-slate-100'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={verifyEnabled}
                    onChange={() => onUpdateAutopilotScope({ verifyBeforeSave: !verifyEnabled })}
                    className="rounded border-slate-300 shrink-0"
                  />
                  <ShieldCheck className="w-3.5 h-3.5 theme-accent-text shrink-0" />
                  <span className="font-medium">
                    Controllo integrato prima di salvare (sito reale Google/0 € + audit tecnico + email MX &amp; telefono)
                  </span>
                </span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                  {verifyEnabled ? 'Attivo' : 'Disattivo'}
                </span>
              </label>
            );
          })()}
        </div>

        {/* Multi/Single Country & Category Focus for Autopilot */}
        {(() => {
          const selectedCountries = autopilot?.targetScope?.countries ?? [];
          const selectedCategories = autopilot?.targetScope?.categories ?? [];
          const allCountries = autopilot?.availableCountries ?? [];
          const allCategories =
            autopilot?.availableCategories && autopilot.availableCategories.length > 0
              ? autopilot.availableCategories
              : presets;

          const visibleCountries = showAllAutopilotCountries
            ? allCountries
            : allCountries.filter((c) => c.wealthTier === 1 || selectedCountries.includes(c.country));
          const hiddenCountriesCount = Math.max(0, allCountries.length - visibleCountries.length);

          const visibleCategories = showAllAutopilotCategories
            ? allCategories
            : allCategories.filter((cat, idx) => idx < 12 || selectedCategories.includes(cat.key));
          const hiddenCategoriesCount = Math.max(0, allCategories.length - visibleCategories.length);

          const toggleAutopilotCountry = (countryName: string) => {
            const exists = selectedCountries.includes(countryName);
            const next = exists
              ? selectedCountries.filter((c) => c !== countryName)
              : [...selectedCountries, countryName];
            onUpdateAutopilotScope({ countries: next });
          };

          const toggleAutopilotCategory = (catKey: string) => {
            const exists = selectedCategories.includes(catKey);
            const next = exists
              ? selectedCategories.filter((k) => k !== catKey)
              : [...selectedCategories, catKey];
            onUpdateAutopilotScope({ categories: next });
          };

          return (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              {/* Countries selector */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Focus Nazioni{' '}
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      ({selectedCountries.length === 0 ? 'Tutte' : `${selectedCountries.length} selezionate`})
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedCountries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onUpdateAutopilotScope({ countries: [] })}
                        className="text-[11px] theme-accent-text hover:underline whitespace-nowrap shrink-0"
                      >
                        Tutte le nazioni
                      </button>
                    )}
                    {allCountries.length > 0 && (hiddenCountriesCount > 0 || showAllAutopilotCountries) && (
                      <button
                        type="button"
                        onClick={() => setShowAllAutopilotCountries((v) => !v)}
                        className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline whitespace-nowrap shrink-0"
                      >
                        {showAllAutopilotCountries ? 'Mostra solo Fascia 1' : `Mostra tutte (${allCountries.length})`}
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUpdateAutopilotScope({ countries: [] })}
                    className={`px-2.5 py-1 text-[11px] border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      selectedCountries.length === 0
                        ? 'theme-nav-active theme-border-strong'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Tutte ({allCountries.length || '—'})
                  </button>
                  {visibleCountries.map((opt) => {
                    const active = selectedCountries.includes(opt.country);
                    return (
                      <button
                        key={opt.country}
                        type="button"
                        onClick={() => toggleAutopilotCountry(opt.country)}
                        className={`px-2.5 py-1 text-[11px] border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'theme-nav-active theme-border-strong'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {opt.country}{' '}
                        <span className="font-mono tabular-nums text-[10px] opacity-75">{opt.citiesCount}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Categories selector */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Focus Categorie Aziende{' '}
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      ({selectedCategories.length === 0 ? 'Tutte' : `${selectedCategories.length} selezionate`})
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedCategories.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onUpdateAutopilotScope({ categories: [] })}
                        className="text-[11px] theme-accent-text hover:underline whitespace-nowrap shrink-0"
                      >
                        Tutte le categorie
                      </button>
                    )}
                    {(hiddenCategoriesCount > 0 || showAllAutopilotCategories) && (
                      <button
                        type="button"
                        onClick={() => setShowAllAutopilotCategories((v) => !v)}
                        className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline whitespace-nowrap shrink-0"
                      >
                        {showAllAutopilotCategories ? 'Riduci elenco' : `Mostra tutte (${allCategories.length})`}
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUpdateAutopilotScope({ categories: [] })}
                    className={`px-2.5 py-1 text-[11px] border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      selectedCategories.length === 0
                        ? 'theme-nav-active theme-border-strong'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Tutte ({allCategories.length || 23})
                  </button>
                  {visibleCategories.map((cat) => {
                    const active = selectedCategories.includes(cat.key);
                    return (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => toggleAutopilotCategory(cat.key)}
                        className={`px-2.5 py-1 text-[11px] border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'theme-nav-active theme-border-strong'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-slate-500 dark:text-slate-400">
              Stato & Ricerche Attive ({autopilot?.activeTargets?.length ?? (autopilot?.running ? 1 : 0)}/{autopilot?.parallelWorkers ?? 3})
            </div>
            {autopilot?.activeTargets && autopilot.activeTargets.length > 0 ? (
              <div className="mt-1 space-y-0.5">
                {autopilot.activeTargets.slice(0, 3).map((tgt, idx) => (
                  <div key={`${tgt.city}-${tgt.categoryKey}-${idx}`} className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {tgt.city} · {tgt.categoryLabel}
                  </div>
                ))}
                {autopilot.activeTargets.length > 3 && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    +{autopilot.activeTargets.length - 3} altre ricerche in parallelo
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-1 font-medium text-slate-900 dark:text-slate-100 truncate">
                {autopilot?.currentTarget
                  ? `${autopilot.currentTarget.city}, ${autopilot.currentTarget.country} · ${autopilot.currentTarget.categoryLabel}`
                  : 'Pronto per la rotazione'}
              </div>
            )}
            <div
              className={`mt-0.5 text-[11px] font-medium ${
                autopilot?.quotaPaused
                  ? 'text-amber-600 dark:text-amber-400'
                  : autopilot?.running
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : autopilot?.enabled
                      ? 'theme-accent-text'
                      : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {autopilot?.quotaPaused
                ? 'Pausa protezione quote 0 €'
                : autopilot?.running
                  ? `Scansione parallela ${autopilot?.parallelWorkers ?? 3}x attiva`
                  : autopilot?.enabled
                    ? 'Avvio ciclo in corso'
                    : 'Fermo (avvio manuale)'}
            </div>
          </div>

          <div>
            <div className="text-slate-500 dark:text-slate-400">Prossima Tappa</div>
            <div className="mt-1 font-medium text-slate-900 dark:text-slate-100 truncate">
              {autopilot?.nextTarget
                ? `${autopilot.nextTarget.city}, ${autopilot.nextTarget.country} · ${autopilot.nextTarget.categoryLabel}`
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {(autopilot?.targetScope?.countries?.length ?? 0) > 0
                ? `Focus: ${autopilot?.targetScope?.countries?.join(', ')}`
                : autopilot?.nextTarget?.wealthTier === 1
                  ? 'Fascia 1 · Mercato ad alto reddito'
                  : autopilot?.nextTarget?.wealthTier === 2
                    ? 'Fascia 2 · Mercato sviluppato'
                    : 'Rotazione globale per fasce economiche'}
            </div>
          </div>

          <div>
            <div className="text-slate-500 dark:text-slate-400">Cicli & Avanzamento</div>
            <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {autopilot?.cyclesCompleted ?? 0} completati
            </div>
            <div className="mt-0.5 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              Tappa {(autopilot?.cursor ?? 0) + 1} / {autopilot?.totalTargets ?? 0}
            </div>
          </div>

          <div>
            <div className="text-slate-500 dark:text-slate-400">Lead Scoperti da Autopilot</div>
            <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              +{autopilot?.totalDiscovered ?? 0} aziende
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {autopilot?.targetScope?.verifyBeforeSave !== false
                ? 'Verifica sito reale, audit e contatti MX pre-salvataggio'
                : 'Audit siti web accodato automaticamente (8x paralleli)'}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Automated Global Search Form */}
        <form
          onSubmit={handleStartSearch}
          className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Ricerca Multi-Server Parallela (Mappe, SPARQL, Motori Web & Directory)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Interroga simultaneamente più server gratuiti a 0 €, fonde i risultati con deduplicazione immediata e arricchisce i profili aziendali.
            </p>
          </div>

          {errorMsg && (
            <div className="flex items-center gap-2 p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400 mr-1">Zone ad alto potere d'acquisto:</span>
            {[
              { country: 'Svizzera', city: 'Zurigo', region: 'Zurich' },
              { country: 'Svizzera', city: 'Lugano', region: 'Ticino' },
              { country: 'Stati Uniti', city: 'New York', region: 'NY' },
              { country: 'Regno Unito', city: 'Londra', region: 'Greater London' },
              { country: 'Germania', city: 'Monaco di Baviera', region: 'Bavaria' },
              { country: 'Italia', city: 'Milano', region: 'Lombardia' },
              { country: 'Emirati Arabi Uniti', city: 'Dubai', region: '' },
              { country: 'Singapore', city: 'Singapore', region: '' },
              { country: 'Norvegia', city: 'Oslo', region: '' },
            ].map((preset) => (
              <button
                key={`${preset.country}-${preset.city}`}
                type="button"
                onClick={() => {
                  setCountry(preset.country);
                  setCity(preset.city);
                  setRegion(preset.region);
                }}
                className={`px-2 py-1 border rounded transition-colors ${
                  country === preset.country && city === preset.city
                    ? 'theme-nav-active theme-border-strong'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {preset.city} ({preset.country})
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Paese *</label>
              <input
                type="text"
                required
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Italia, Svizzera, Spagna, USA..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Città o Aree * <span className="font-normal text-slate-400">(anche più città separate da virgola)</span>
              </label>
              <input
                type="text"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Milano, Torino, Bologna oppure Lugano..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Regione / Provincia (opzionale)</label>
              <input
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="Lombardia, Lazio, Ticino..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">CAP (opzionale)</label>
              <input
                type="text"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                placeholder="20121"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Settore / Categoria</label>
                {categoryKey !== 'custom' && (
                  <button
                    type="button"
                    onClick={() => setShowMultiSectorPicker((v) => !v)}
                    className="text-[11px] font-medium theme-accent-text hover:underline"
                  >
                    {showMultiSectorPicker
                      ? 'Nascondi multi-settore'
                      : extraCategories.length > 0
                        ? `+ ${extraCategories.length} settori extra`
                        : '+ Più settori insieme'}
                  </button>
                )}
              </div>
              <select
                value={categoryKey}
                onChange={(e) => setCategoryKey(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              >
                {presets.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
                <option value="custom">Altro settore personalizzato...</option>
              </select>
            </div>
            {showMultiSectorPicker && categoryKey !== 'custom' && (
              <div className="sm:col-span-2 p-2.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="font-medium">Settori aggiuntivi da cercare contemporaneamente (max 15 ricerche totali):</span>
                  {extraCategories.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setExtraCategories([])}
                      className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline"
                    >
                      Azzera extra
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {presets
                    .filter((p) => p.key !== categoryKey)
                    .map((p) => {
                      const active = extraCategories.includes(p.key);
                      return (
                        <button
                          key={p.key}
                          type="button"
                          onClick={() => toggleExtraCategory(p.key)}
                          className={`px-2 py-1 text-[11px] border rounded transition-colors ${
                            active
                              ? 'theme-nav-active theme-border-strong'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {categoryKey === 'custom' ? 'Parola chiave settore *' : 'Filtro parola chiave aggiuntivo'}
              </label>
              <input
                type="text"
                value={customSector}
                onChange={(e) => setCustomSector(e.target.value)}
                required={categoryKey === 'custom'}
                placeholder="es. gelateria, veterinario, coworking..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Numero massimo risultati (5–1000)
              </label>
              <input
                type="number"
                min={5}
                max={1000}
                value={targetCount}
                onChange={(e) => setTargetCount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
              {targetCount > 200 && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Suddivisione geografica automatica a quadranti con salvataggio veloce.
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Modalità Audit Siti</label>
              <select
                value={auditMode}
                onChange={(e) => setAuditMode(e.target.value as 'queued' | 'immediate')}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              >
                <option value="queued">Ricerca veloce + Coda audit automatica (consigliata fino a 1000)</option>
                <option value="immediate">Audit immediato sincrono (max 50 risultati)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Priorità ricerca</label>
              <select
                value={priorityMode}
                onChange={(e) => setPriorityMode(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              >
                <option value="no_website_or_outdated">Tutte le opportunità (senza sito + migliorabili + taglio costi)</option>
                <option value="existing_improvable_or_cost_cut">Solo PMI con sito migliorabile o costi di mantenimento riducibili</option>
                <option value="no_website">Solo attività senza sito web</option>
                <option value="app_opportunities">Potenziale app e prenotazioni</option>
                <option value="all">Tutte le attività dell'area</option>
              </select>
            </div>
          </div>

          {/* Parallel Servers Selector */}
          {servers.length > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Server paralleli attivi ({enabledServers.length}/{servers.length})
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Esecuzione simultanea con deduplicazione immediata
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {servers.map((srv) => {
                  const checked = enabledServers.includes(srv.id);
                  const disabled = srv.requiresKey && !srv.hasKey;
                  return (
                    <label
                      key={srv.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 text-xs border rounded-md transition-colors ${
                        disabled
                          ? 'border-slate-200 dark:border-slate-800 text-slate-400 bg-slate-50 dark:bg-slate-950/30 cursor-not-allowed'
                          : checked
                            ? 'theme-accent-soft text-slate-900 dark:text-slate-100 cursor-pointer'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 cursor-pointer'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggleServer(srv.id)}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">{srv.label}</span>
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                        {disabled ? 'Chiave non configurata' : '0 €'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifyBeforeSave ? true : autoAnalyze}
                  disabled={verifyBeforeSave}
                  onChange={(e) => setAutoAnalyze(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Esegui verifica HTTP ed estrazione contatti automatica durante l'acquisizione</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-800 dark:text-slate-200 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={verifyBeforeSave}
                  onChange={(e) => {
                    const nextVal = e.target.checked;
                    setVerifyBeforeSave(nextVal);
                    if (nextVal) {
                      setAutoAnalyze(true);
                    }
                  }}
                  className="rounded border-slate-300 text-emerald-600"
                />
                <span>
                  Verifica integrata prima di salvare (controllo sito reale Google/0 € + audit tecnico + contatti DNS MX)
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting || enabledServers.length === 0}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium theme-accent-btn disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-4 h-4" />
              {submitting
                ? 'Avvio in corso...'
                : plannedJobCount > 1
                  ? `Avvia ${plannedJobCount} Ricerche in Parallelo`
                  : 'Avvia Ricerca Parallela'}
            </button>
          </div>
        </form>

        {/* Manual Business Input + Direct Website Audit */}
        <form
          onSubmit={handleManualAdd}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-3"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Inserimento & Audit Singolo
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Aggiungi manualmente un'azienda per testarne subito il sito o inserirla nel CRM.
            </p>
          </div>

          {manualFeedback && (
            <div className="p-2.5 text-xs theme-accent-soft border rounded-md">
              {manualFeedback}
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Nome azienda *</label>
            <input
              type="text"
              required
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="Es. Trattoria Da Marco"
              className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Città *</label>
              <input
                type="text"
                required
                value={manualCity}
                onChange={(e) => setManualCity(e.target.value)}
                placeholder="Torino"
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Paese</label>
              <input
                type="text"
                value={manualCountry}
                onChange={(e) => setManualCountry(e.target.value)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Settore</label>
            <input
              type="text"
              value={manualCategory}
              onChange={(e) => setManualCategory(e.target.value)}
              className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Sito web (lascia vuoto se assente)</label>
            <input
              type="text"
              value={manualWebsite}
              onChange={(e) => setManualWebsite(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Email</label>
              <input
                type="email"
                value={manualEmail}
                onChange={(e) => setManualEmail(e.target.value)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Telefono</label>
              <input
                type="text"
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={manualBusy}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium theme-accent-btn disabled:opacity-50 rounded-md transition-colors"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            {manualBusy ? 'Salvataggio e audit...' : 'Salva e Analizza'}
          </button>
        </form>
      </div>

      {/* Background Website Audit Queue Bar */}
      {auditQueue && (auditQueue.pending > 0 || auditQueue.running) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Activity className={`w-4 h-4 ${auditQueue.running && !auditQueue.paused ? 'theme-accent-text' : 'text-slate-500'}`} />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Coda Audit Automatica Siti Web (analisi siti già trovati)
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {auditQueue.running
                  ? auditQueue.paused
                    ? `In pausa · ${auditQueue.processed}/${auditQueue.totalInRun} analizzati · ${auditQueue.pending} rimanenti`
                    : `Analisi in background attiva · ${auditQueue.processed}/${auditQueue.totalInRun} completati · ${auditQueue.pending} in coda`
                  : `${auditQueue.pending} aziende con sito web in attesa di calcolo punteggio 0–100, verifica HTTPS/mobile ed estrazione contatti`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!auditQueue.running && auditQueue.pending > 0 && (
              <button
                onClick={() => handleAuditQueueAction('start')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Avvia Coda ({auditQueue.pending})
              </button>
            )}
            {auditQueue.running && !auditQueue.paused && (
              <button
                onClick={() => handleAuditQueueAction('pause')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Pause className="w-3.5 h-3.5" />
                Pausa
              </button>
            )}
            {auditQueue.running && auditQueue.paused && (
              <button
                onClick={() => handleAuditQueueAction('resume')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn rounded-md"
              >
                <Play className="w-3.5 h-3.5" />
                Riprendi
              </button>
            )}
            {auditQueue.running && (
              <button
                onClick={() => handleAuditQueueAction('stop')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-red-300 dark:border-red-800 text-red-600 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            )}
          </div>
        </div>
      )}

      {/* Background Full-Database Website Verification Bar */}
      {missingSweep && (missingSweep.pending > 0 || missingSweep.running) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Globe className={`w-4 h-4 ${missingSweep.running && !missingSweep.paused ? 'theme-accent-text' : 'text-slate-500'}`} />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Verifica Web su Google &amp; Motori 0 € (Tutte le aziende: con e senza sito)
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {missingSweep.running
                  ? missingSweep.paused
                    ? `In pausa · ${missingSweep.processed}/${missingSweep.totalInRun} controllate · ${missingSweep.foundCount} nuovi siti · ${missingSweep.verifiedExistingCount ?? 0} esistenti · ${missingSweep.regeneratedEmailsCount ?? 0} email aggiornate · ${missingSweep.pending} rimanenti`
                    : `Verifica in corso · ${missingSweep.processed}/${missingSweep.totalInRun} controllate · ${missingSweep.foundCount} nuovi siti · ${missingSweep.verifiedExistingCount ?? 0} esistenti · ${missingSweep.regeneratedEmailsCount ?? 0} email aggiornate · ${missingSweep.pending} rimanenti`
                  : `${missingSweep.pending} aziende in coda verifica (${missingSweep.pendingWithoutWebsite ?? 0} senza sito, ${missingSweep.pendingWithWebsite ?? 0} con sito) su ${missingSweep.totalBusinesses ?? missingSweep.totalWithoutWebsite} totali`}
                {missingSweep.googleCseConfigured &&
                  ` · Google CSE: ${missingSweep.googleCseUsedToday ?? 0}/${missingSweep.googleCseDailyLimit ?? 90}`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!missingSweep.running && missingSweep.pending > 0 && (
              <button
                onClick={() => handleMissingSweepAction('start')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Verifica Tutte ({missingSweep.pending})
              </button>
            )}
            {missingSweep.running && !missingSweep.paused && (
              <button
                onClick={() => handleMissingSweepAction('pause')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Pause className="w-3.5 h-3.5" />
                Pausa
              </button>
            )}
            {missingSweep.running && missingSweep.paused && (
              <button
                onClick={() => handleMissingSweepAction('resume')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Riprendi
              </button>
            )}
            {missingSweep.running && (
              <button
                onClick={() => handleMissingSweepAction('stop')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-red-300 dark:border-red-800 text-red-600 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            )}
          </div>
        </div>
      )}

      {/* Background Full-Database Contact Validation & Uncontactable Cleanup Bar */}
      {contactCleanup && (contactCleanup.pending > 0 || contactCleanup.running) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-4 h-4 theme-accent-text shrink-0" />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Verifica Contatti (Email DNS MX + Telefono) &amp; Pulizia Elenco
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {contactCleanup.running
                  ? contactCleanup.paused
                    ? `In pausa · ${contactCleanup.processed}/${contactCleanup.totalInRun} controllate · ${contactCleanup.recoveredFromSiteCount} recuperate da sito · ${contactCleanup.deletedBusinessesCount} eliminate · ${contactCleanup.pending} rimanenti`
                    : `Pulizia in corso · ${contactCleanup.processed}/${contactCleanup.totalInRun} controllate · ${contactCleanup.recoveredFromSiteCount} recuperate da sito · ${contactCleanup.deletedBusinessesCount} eliminate · ${contactCleanup.pending} rimanenti`
                  : `${contactCleanup.pending} aziende da verificare su ${contactCleanup.totalBusinesses} totali (recupero contatti dal sito prima della rimozione)`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!contactCleanup.running && contactCleanup.pending > 0 && (
              <button
                onClick={() => handleContactCleanupAction('start')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Verifica Contatti ({contactCleanup.pending})
              </button>
            )}
            {contactCleanup.running && !contactCleanup.paused && (
              <button
                onClick={() => handleContactCleanupAction('pause')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Pause className="w-3.5 h-3.5" />
                Pausa
              </button>
            )}
            {contactCleanup.running && contactCleanup.paused && (
              <button
                onClick={() => handleContactCleanupAction('resume')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Riprendi
              </button>
            )}
            {contactCleanup.running && (
              <button
                onClick={() => handleContactCleanupAction('stop')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-red-300 dark:border-red-800 text-red-600 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search Jobs Queue */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Coda Ricerche Automatizzate
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Controlla l'avanzamento in tempo reale, metti in pausa o interrompi in qualsiasi momento.
            </p>
          </div>
          <button
            onClick={onViewLeads}
            className="text-xs font-medium theme-accent-text hover:underline whitespace-nowrap"
          >
            Apri Database Lead
          </button>
        </div>

        {jobs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Nessuna ricerca eseguita finora. Compila il modulo sopra per avviare la prima scansione OpenStreetMap.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                  <th className="py-2.5 px-4 font-medium">Area & Settore</th>
                  <th className="py-2.5 px-4 font-medium">Stato</th>
                  <th className="py-2.5 px-4 font-medium text-right">Salvate</th>
                  <th className="py-2.5 px-4 font-medium text-right">Analizzate</th>
                  <th className="py-2.5 px-4 font-medium text-right">Duplicati rimossi</th>
                  <th className="py-2.5 px-4 font-medium text-right">Controlli</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {job.category} · {job.city}, {job.country}
                      </div>
                      {job.error_message && (
                        <div className="text-red-600 dark:text-red-400 mt-0.5">{job.error_message}</div>
                      )}
                      {Array.isArray(job.sources_log) && job.sources_log.length > 0 && (
                        <div className="mt-1.5 space-y-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {job.sources_log.map((sl) => (
                            <div key={sl.server_id} className="flex flex-wrap items-center gap-x-2">
                              <span
                                className={
                                  sl.status === 'ok'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : sl.status === 'querying'
                                      ? 'theme-accent-text'
                                      : sl.status === 'error'
                                        ? 'text-red-600 dark:text-red-400'
                                        : 'text-amber-600 dark:text-amber-400'
                                }
                              >
                                {sl.label}:
                              </span>
                              <span>
                                {sl.status === 'querying'
                                  ? 'interrogazione in corso...'
                                  : `${sl.raw_count} grezzi · ${sl.inserted_count} nuove · ${sl.merged_count} unite (${(sl.duration_ms / 1000).toFixed(1)}s)`}
                              </span>
                              {sl.note && sl.status !== 'ok' && <span className="font-sans">· {sl.note}</span>}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`font-medium ${
                          job.status === 'running'
                            ? 'theme-accent-text'
                            : job.status === 'completed'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : job.status === 'error'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {job.status === 'running'
                          ? 'In esecuzione'
                          : job.status === 'paused'
                            ? 'In pausa'
                            : job.status === 'completed'
                              ? 'Completata'
                              : job.status === 'stopped'
                                ? 'Interrotta'
                                : 'Errore'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {job.found_count} / {job.target_count}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {job.analyzed_count}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {job.deduped_count}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {job.status === 'running' && (
                          <button
                            onClick={() => handleJobAction(job.id, 'pause')}
                            className="p-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Metti in pausa"
                          >
                            <Pause className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {job.status === 'paused' && (
                          <button
                            onClick={() => handleJobAction(job.id, 'resume')}
                            className="p-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Riprendi"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(job.status === 'running' || job.status === 'paused') && (
                          <button
                            onClick={() => handleJobAction(job.id, 'stop')}
                            className="p-1.5 border border-red-300 dark:border-red-800 text-red-600 rounded hover:bg-red-50 dark:hover:bg-red-950/40"
                            title="Interrompi ricerca"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
