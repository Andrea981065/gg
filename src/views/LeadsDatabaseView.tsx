import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshCw,
  ExternalLink,
  Search,
  SlidersHorizontal,
  Sparkles,
  ArrowRight,
  X,
  Upload,
  Globe,
  Pause,
  Play,
  Square,
  RotateCcw,
  Phone,
  ShieldCheck,
  Trash2,
  ArchiveRestore,
  Download,
  Building2,
} from 'lucide-react';
import {
  CRM_STATUSES,
  PRESENCE_LABELS,
  type AuditQueueStatus,
  type BackupImportResult,
  type BusinessRecord,
  type ContactCleanupStatus,
  type DeletedBusinessRecord,
  type LeadsNavigationFilter,
  type LeadsQuickScope,
  type MissingWebsiteSweepStatus,
  type PresenceCategory,
  type SalesCallFilter,
} from '../types';
import { safeFetchJson } from '../utils/safeFetch';
import { downloadProtectedFile } from '../utils/authClient';

function isItalianCountry(country: string): boolean {
  const c = (country || '').trim().toLowerCase();
  return c === 'italia' || c === 'italy';
}

function isItalianAPlusLead(b: BusinessRecord): boolean {
  return (
    isItalianCountry(b.country) &&
    b.lead_score > 95 &&
    !b.do_not_contact &&
    b.crm_status !== 'Da non ricontattare'
  );
}

interface LeadsDatabaseViewProps {
  businesses: BusinessRecord[];
  loading: boolean;
  navigationFilter?: LeadsNavigationFilter;
  globalQuery: string;
  onSelectBusiness: (b: BusinessRecord) => void;
  onRefresh: () => void;
  onGoToSearch: () => void;
  onGoToOutreach?: () => void;
  onGoToSalesCalls?: (filter?: SalesCallFilter) => void;
  onImportFile?: (file: File) => Promise<BackupImportResult | null>;
  onImportFiles?: (files: FileList | File[]) => Promise<BackupImportResult | null>;
  importingBackup?: boolean;
}

export const LeadsDatabaseView: React.FC<LeadsDatabaseViewProps> = ({
  businesses,
  loading,
  navigationFilter,
  globalQuery,
  onSelectBusiness,
  onRefresh,
  onGoToSearch,
  onGoToOutreach,
  onGoToSalesCalls,
  onImportFile,
  onImportFiles,
  importingBackup = false,
}) => {
  const [presenceFilter, setPresenceFilter] = useState<LeadsQuickScope>(navigationFilter?.scope || 'all');
  const [countryFilter, setCountryFilter] = useState<string>(navigationFilter?.country || 'all');
  const [crmFilter, setCrmFilter] = useState('all');
  const [minScore, setMinScore] = useState(navigationFilter?.minScore || 0);
  const [sortBy, setSortBy] = useState<'lead_score' | 'website_score_asc' | 'price_desc' | 'recent'>('lead_score');
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [verifyWebBusy, setVerifyWebBusy] = useState(false);
  const [verifyContactsBusy, setVerifyContactsBusy] = useState(false);
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [sweepStatus, setSweepStatus] = useState<MissingWebsiteSweepStatus | null>(null);
  const [auditStatus, setAuditStatus] = useState<AuditQueueStatus | null>(null);
  const [contactCleanupStatus, setContactCleanupStatus] = useState<ContactCleanupStatus | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkLang, setBulkLang] = useState<'auto' | 'it' | 'en' | 'fr' | 'de' | 'es' | 'pt'>('auto');
  const [bulkPriceMode, setBulkPriceMode] = useState<'auto' | 'include' | 'omit'>('auto');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);

  // Separate Archive ("Lista Eliminate") state
  const [activeTab, setActiveTab] = useState<'active' | 'deleted'>('active');
  const [deletedItems, setDeletedItems] = useState<DeletedBusinessRecord[]>([]);
  const [deletedTotalFiltered, setDeletedTotalFiltered] = useState(0);
  const [deletedCounts, setDeletedCounts] = useState<{ all: number; contact_cleanup: number; manual: number }>({
    all: 0,
    contact_cleanup: 0,
    manual: 0,
  });
  const [deletedLoading, setDeletedLoading] = useState(false);
  const [deletedQuery, setDeletedQuery] = useState('');
  const [deletedSourceFilter, setDeletedSourceFilter] = useState<'all' | 'contact_cleanup' | 'manual'>('all');
  const [selectedDeletedIds, setSelectedDeletedIds] = useState<Set<string>>(new Set());
  const [deletedBusy, setDeletedBusy] = useState(false);
  const [deletedFeedback, setDeletedFeedback] = useState('');
  const [confirmPurgeAll, setConfirmPurgeAll] = useState(false);
  const [confirmPurgeBulk, setConfirmPurgeBulk] = useState(false);
  const [confirmPurgeRowId, setConfirmPurgeRowId] = useState<string | null>(null);

  const handleImportInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    setBulkFeedback('');
    const result = onImportFiles
      ? await onImportFiles(files)
      : onImportFile
        ? await onImportFile(files[0])
        : null;
    if (result) {
      setBulkFeedback(
        `Importazione completata: +${result.insertedBusinesses} nuove aziende aggiunte, ${result.mergedBusinesses} unite senza duplicati (totale DB: ${result.totalInDatabase}).`
      );
    }
  };

  useEffect(() => {
    if (!navigationFilter) return;
    setActiveTab('active');
    setPresenceFilter(navigationFilter.scope || 'all');
    setCountryFilter(navigationFilter.country || 'all');
    setMinScore(navigationFilter.minScore || 0);
    setCrmFilter('all');
  }, [navigationFilter]);

  const loadDeletedBusinesses = async (overrideQuery?: string, overrideSource?: 'all' | 'contact_cleanup' | 'manual') => {
    setDeletedLoading(true);
    try {
      const q = (overrideQuery !== undefined ? overrideQuery : deletedQuery || globalQuery).trim();
      const source = overrideSource ?? deletedSourceFilter;
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (source !== 'all') params.set('source', source);
      params.set('limit', '500');

      const res = await safeFetchJson<{
        items: DeletedBusinessRecord[];
        total: number;
        countsBySource: { all: number; contact_cleanup: number; manual: number };
      }>(`/api/deleted-businesses?${params.toString()}`);

      if (res.ok && res.data) {
        setDeletedItems(res.data.items || []);
        setDeletedTotalFiltered(res.data.total || 0);
        setDeletedCounts(res.data.countsBySource || { all: 0, contact_cleanup: 0, manual: 0 });
      }
    } finally {
      setDeletedLoading(false);
    }
  };

  const loadBackgroundQueues = async () => {
    const [swRes, auRes, ccRes] = await Promise.all([
      safeFetchJson<MissingWebsiteSweepStatus>('/api/missing-websites-sweep/status'),
      safeFetchJson<AuditQueueStatus>('/api/audit-queue/status'),
      safeFetchJson<ContactCleanupStatus>('/api/contact-cleanup/status'),
    ]);
    if (swRes.ok && swRes.data) setSweepStatus(swRes.data);
    if (auRes.ok && auRes.data) setAuditStatus(auRes.data);
    if (ccRes.ok && ccRes.data) {
      setContactCleanupStatus(ccRes.data);
      if (typeof ccRes.data.deletedArchiveCount === 'number' && activeTab !== 'deleted') {
        setDeletedCounts((prev) => ({ ...prev, all: ccRes.data!.deletedArchiveCount ?? prev.all }));
      }
    }
  };

  useEffect(() => {
    loadBackgroundQueues();
    loadDeletedBusinesses();
  }, [businesses.length]);

  useEffect(() => {
    if (activeTab === 'deleted') {
      loadDeletedBusinesses();
    }
  }, [activeTab, deletedSourceFilter, deletedQuery, globalQuery]);

  useEffect(() => {
    if (!sweepStatus?.running && !auditStatus?.running && !contactCleanupStatus?.running) return;
    const id = setInterval(() => {
      loadBackgroundQueues();
      onRefresh();
      if (activeTab === 'deleted') {
        loadDeletedBusinesses();
      }
    }, 2500);
    return () => clearInterval(id);
  }, [sweepStatus?.running, auditStatus?.running, contactCleanupStatus?.running, activeTab, onRefresh]);

  const availableCountries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of businesses) {
      const c = (b.country || '').trim();
      if (!c) continue;
      counts.set(c, (counts.get(c) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [businesses]);

  const filtered = businesses
    .filter((b) => {
      if (globalQuery) {
        const q = globalQuery.toLowerCase();
        const match =
          b.name.toLowerCase().includes(q) ||
          b.city.toLowerCase().includes(q) ||
          b.country.toLowerCase().includes(q) ||
          b.category.toLowerCase().includes(q) ||
          b.domain.toLowerCase().includes(q) ||
          b.email.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (countryFilter !== 'all' && b.country !== countryFilter) {
        return false;
      }
      if (presenceFilter === 'A_PLUS') {
        if (!isItalianAPlusLead(b)) return false;
      } else if (presenceFilter === 'app_opportunities') {
        const hasApp =
          b.recommended_category === 'custom_app' ||
          b.opportunities.some((o) => o.startsWith('APP/Software'));
        if (!hasApp) return false;
      } else if (presenceFilter === 'cost_reduction') {
        if (b.recommended_category !== 'cost_reduction' && !b.score_breakdown?.costReductionOpportunity) return false;
      } else if (presenceFilter === 'has_site_improvable') {
        const improvable =
          ['D', 'E', 'F', 'G'].includes(b.presence_category) ||
          b.recommended_category === 'cost_reduction' ||
          Boolean(b.score_breakdown?.costReductionOpportunity);
        if (!improvable) return false;
      } else if (presenceFilter === 'no_or_social') {
        if (b.presence_category !== 'A' && b.presence_category !== 'B') return false;
      } else if (presenceFilter === 'outdated_dfg') {
        if (!['D', 'F', 'G'].includes(b.presence_category)) return false;
      } else if (presenceFilter === 'verified_contacts') {
        if (!b.email && !b.phone && !b.contact_form_url) return false;
      } else if (presenceFilter === 'analyzed_only') {
        if (!b.last_analyzed_at) return false;
      } else if (presenceFilter === 'active_opportunities') {
        if (b.presence_category === 'C' && (b.website_score === null || b.website_score >= 85)) return false;
      } else if (presenceFilter !== 'all' && b.presence_category !== presenceFilter) {
        return false;
      }
      if (crmFilter !== 'all' && b.crm_status !== crmFilter) return false;
      if (b.lead_score < minScore) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'lead_score') return b.lead_score - a.lead_score;
      if (sortBy === 'website_score_asc') return (a.website_score ?? -1) - (b.website_score ?? -1);
      if (sortBy === 'price_desc') return b.price_max_eur - a.price_max_eur;
      return b.created_at.localeCompare(a.created_at);
    });

  const eligibleVisible = filtered.filter((b) => !b.do_not_contact && b.crm_status !== 'Da non ricontattare');
  const allVisibleSelected =
    eligibleVisible.length > 0 && eligibleVisible.every((b) => selectedIds.has(b.id));

  const toggleSelectOne = (e: React.MouseEvent | React.ChangeEvent, id: string) => {
    e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(eligibleVisible.map((b) => b.id)));
    }
  };

  const handleAnalyzeOne = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setAnalyzingId(id);
    try {
      const res = await safeFetchJson(`/api/businesses/${id}/analyze`, { method: 'POST' });
      if (res.ok) onRefresh();
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleBatchAnalyze = async () => {
    setBatchBusy(true);
    setBulkFeedback('');
    try {
      const res = await safeFetchJson<AuditQueueStatus>('/api/audit-queue/start', { method: 'POST' });
      if (res.ok && res.data) {
        const q = res.data;
        setAuditStatus(q);
        if (q.pending > 0 || q.running) {
          setBulkFeedback(`Coda Audit Siti avviata in background su ${q.pending} aziende con sito web già salvato (analisi tecnica 0–100 + estrazione contatti).`);
        } else {
          setBulkFeedback('Tutti i siti web già presenti nel database risultano già analizzati.');
        }
        onRefresh();
      } else if (!res.ok) {
        setBulkFeedback(res.error || 'Impossibile avviare la coda audit.');
      }
    } finally {
      setBatchBusy(false);
    }
  };

  const handleAuditAction = async (action: 'pause' | 'resume' | 'stop') => {
    const res = await safeFetchJson<AuditQueueStatus>(`/api/audit-queue/${action}`, { method: 'POST' });
    if (res.ok && res.data) {
      setAuditStatus(res.data);
      onRefresh();
    }
  };

  const handleRecalculateScores = async () => {
    setRecalcBusy(true);
    setBulkFeedback('');
    try {
      const res = await safeFetchJson<{
        ok?: boolean;
        updatedCount?: number;
        aPlusCount?: number;
        avgScore?: number;
        skippedManualCount?: number;
      }>('/api/businesses/recalculate-scores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeManual: false }),
      });
      if (res.ok && res.data?.ok) {
        setBulkFeedback(
          `Ricalcolati ${res.data.updatedCount ?? 0} Lead Score (siti con criticità prima): media ${res.data.avgScore ?? 0}/100, ${res.data.aPlusCount ?? 0} in fascia A+ (>95).`
        );
        onRefresh();
      } else {
        setBulkFeedback(res.error || 'Errore durante il ricalcolo dei punteggi.');
      }
    } finally {
      setRecalcBusy(false);
    }
  };

  const handleVerifyMissingWebsites = async (
    recheckAll = false,
    scope: 'all' | 'without_website' = 'all'
  ) => {
    setVerifyWebBusy(true);
    setBulkFeedback('');
    try {
      const res = await safeFetchJson<MissingWebsiteSweepStatus>('/api/missing-websites-sweep/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recheckAll, scope }),
      });
      if (res.ok && res.data) {
        const st = res.data;
        setSweepStatus(st);
        if (st.running || st.pending > 0) {
          setBulkFeedback(
            scope === 'without_website'
              ? `Ricerca DuckDuckGo & motori 0 € avviata su ${st.pendingWithoutWebsite ?? st.pending} aziende senza sito web. I siti trovati verranno analizzati automaticamente.`
              : `Verifica su DuckDuckGo, Google CSE & motori 0 € avviata su ${st.pending} aziende (${st.pendingWithoutWebsite ?? 0} senza sito, ${st.pendingWithWebsite ?? 0} con sito salvato).`
          );
        } else {
          setBulkFeedback(
            `Tutte le ${st.totalBusinesses ?? businesses.length} aziende nel database risultano già verificate. Avvia "Riesegui Tutte" o "Riesegui Senza Sito (DDG)" per ricontrollarle.`
          );
        }
        onRefresh();
      } else if (!res.ok) {
        setBulkFeedback(res.error || 'Impossibile avviare la verifica web.');
      }
    } finally {
      setVerifyWebBusy(false);
    }
  };

  const handleSweepAction = async (action: 'pause' | 'resume' | 'stop') => {
    const res = await safeFetchJson<MissingWebsiteSweepStatus>(`/api/missing-websites-sweep/${action}`, {
      method: 'POST',
    });
    if (res.ok && res.data) {
      setSweepStatus(res.data);
      onRefresh();
    }
  };

  const handleVerifyContacts = async (recheckAll = false) => {
    setVerifyContactsBusy(true);
    setBulkFeedback('');
    try {
      const res = await safeFetchJson<ContactCleanupStatus>('/api/contact-cleanup/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recheckAll }),
      });
      if (res.ok && res.data) {
        const st = res.data;
        setContactCleanupStatus(st);
        if (st.running || st.pending > 0) {
          setBulkFeedback(
            `Verifica email (DNS MX) e telefoni avviata su ${st.pending} aziende. Eventuali contatti mancanti verranno cercati sul sito web; le aziende senza alcun recapito valido verranno eliminate dall'elenco.`
          );
        } else {
          setBulkFeedback(
            `Tutte le ${st.totalBusinesses} aziende risultano già verificate. Premi "Riesegui Contatti" per ricontrollare l'intero archivio.`
          );
        }
        onRefresh();
      } else if (!res.ok) {
        setBulkFeedback(res.error || 'Impossibile avviare la verifica contatti.');
      }
    } finally {
      setVerifyContactsBusy(false);
    }
  };

  const handleContactCleanupAction = async (action: 'pause' | 'resume' | 'stop') => {
    const res = await safeFetchJson<ContactCleanupStatus>(`/api/contact-cleanup/${action}`, {
      method: 'POST',
    });
    if (res.ok && res.data) {
      setContactCleanupStatus(res.data);
      onRefresh();
    }
  };

  const handleBulkGenerateOutreach = async () => {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    setBulkFeedback('');
    try {
      const res = await safeFetchJson<{ createdCount?: number; skippedCount?: number; error?: string }>(
        '/api/outreach/bulk-generate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            business_ids: Array.from(selectedIds),
            language: bulkLang,
            price_mode: bulkPriceMode,
            channel: 'email',
          }),
        }
      );
      if (res.ok && res.data) {
        setBulkFeedback(
          `Generate ${res.data.createdCount ?? 0} bozze personalizzate in blocco (${res.data.skippedCount ?? 0} saltate o già esistenti).`
        );
        setSelectedIds(new Set());
        onRefresh();
      } else {
        setBulkFeedback(res.error || res.data?.error || 'Errore generazione in blocco');
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const allDeletedVisibleSelected =
    deletedItems.length > 0 && deletedItems.every((item) => selectedDeletedIds.has(item.id));

  const toggleSelectDeletedOne = (id: string) => {
    setSelectedDeletedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllDeleted = () => {
    if (allDeletedVisibleSelected) {
      setSelectedDeletedIds(new Set());
    } else {
      setSelectedDeletedIds(new Set(deletedItems.map((i) => i.id)));
    }
  };

  const handleRestoreDeleted = async (ids: string[]) => {
    if (ids.length === 0) return;
    setDeletedBusy(true);
    setDeletedFeedback('');
    setConfirmPurgeBulk(false);
    setConfirmPurgeAll(false);
    setConfirmPurgeRowId(null);
    try {
      const res = await safeFetchJson<{ ok: boolean; restoredCount?: number; skippedCount?: number; error?: string }>(
        '/api/deleted-businesses/restore',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        }
      );
      if (res.ok && res.data) {
        const count = res.data.restoredCount ?? 0;
        setDeletedFeedback(
          count > 0
            ? `Ripristinate ${count} ${count === 1 ? 'azienda' : 'aziende'} nell'elenco attivo.`
            : 'Nessuna azienda ripristinata.'
        );
        setSelectedDeletedIds((prev) => {
          const next = new Set(prev);
          for (const id of ids) next.delete(id);
          return next;
        });
        await loadDeletedBusinesses();
        onRefresh();
      } else {
        setDeletedFeedback(res.error || res.data?.error || 'Errore durante il ripristino.');
      }
    } finally {
      setDeletedBusy(false);
    }
  };

  const handlePurgeDeleted = async (opts: { ids?: string[]; all?: boolean }) => {
    setDeletedBusy(true);
    setDeletedFeedback('');
    setConfirmPurgeBulk(false);
    setConfirmPurgeAll(false);
    setConfirmPurgeRowId(null);
    try {
      const res = await safeFetchJson<{ ok: boolean; deletedCount?: number; error?: string }>(
        '/api/deleted-businesses/purge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts),
        }
      );
      if (res.ok && res.data) {
        const removed = res.data.deletedCount ?? 0;
        setDeletedFeedback(
          opts.all
            ? `Lista Eliminate svuotata definitivamente (${removed} aziende rimosse).`
            : `Eliminate definitivamente ${removed} ${removed === 1 ? 'azienda' : 'aziende'}.`
        );
        if (opts.all) {
          setSelectedDeletedIds(new Set());
        } else if (opts.ids) {
          setSelectedDeletedIds((prev) => {
            const next = new Set(prev);
            for (const id of opts.ids!) next.delete(id);
            return next;
          });
        }
        await loadDeletedBusinesses();
        await loadBackgroundQueues();
      } else {
        setDeletedFeedback(res.error || res.data?.error || 'Errore durante l\'eliminazione definitiva.');
      }
    } finally {
      setDeletedBusy(false);
    }
  };

  const totalArchiveBadgeCount = Math.max(
    deletedCounts.all,
    contactCleanupStatus?.deletedArchiveCount ?? 0
  );

  return (
    <div className="space-y-4">
      {/* Segmented View Switcher: Active Businesses vs Deleted Archive */}
      <div className="surface-card theme-border border rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 surface-subtle theme-border border rounded-md p-1">
          <button
            type="button"
            onClick={() => setActiveTab('active')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'active'
                ? 'theme-nav-active shadow-sm'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Aziende Attive</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">
              {businesses.length.toLocaleString('it-IT')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('deleted')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'deleted'
                ? 'theme-nav-active shadow-sm'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Lista Eliminate</span>
            <span className="font-mono tabular-nums text-[11px] text-amber-700 dark:text-amber-300">
              {totalArchiveBadgeCount.toLocaleString('it-IT')}
            </span>
          </button>
        </div>

        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          {activeTab === 'active'
            ? 'Le aziende eliminate manualmente o senza contatti validi vengono spostate nella Lista Eliminate.'
            : 'Archivio separato delle aziende rimosse: puoi ripristinarle nell\'elenco attivo, esportarle in CSV o svuotarle definitivamente.'}
        </div>
      </div>

      {activeTab === 'deleted' ? (
        <div className="space-y-4">
          {/* Deleted Archive Toolbar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
              <div className="relative flex-1 max-w-sm min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={deletedQuery}
                  onChange={(e) => setDeletedQuery(e.target.value)}
                  placeholder="Cerca per nome, città, email, telefono o motivo..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                />
              </div>

              <select
                value={deletedSourceFilter}
                onChange={(e) =>
                  setDeletedSourceFilter(e.target.value as 'all' | 'contact_cleanup' | 'manual')
                }
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              >
                <option value="all">Tutte le origini ({deletedCounts.all})</option>
                <option value="contact_cleanup">
                  Solo Verifica Contatti ({deletedCounts.contact_cleanup})
                </option>
                <option value="manual">Solo Eliminazioni Manuali ({deletedCounts.manual})</option>
              </select>

              {(deletedQuery || deletedSourceFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setDeletedQuery('');
                    setDeletedSourceFilter('all');
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-300 dark:border-slate-700 rounded-md whitespace-nowrap"
                >
                  <X className="w-3 h-3" />
                  Azzera
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {deletedItems.length}
                {deletedTotalFiltered > deletedItems.length ? ` / ${deletedTotalFiltered}` : ''} eliminate
              </span>

              <button
                type="button"
                onClick={() => loadDeletedBusinesses()}
                disabled={deletedLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 border border-slate-300 dark:border-slate-700 rounded-md whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${deletedLoading ? 'animate-spin' : ''}`} />
                Aggiorna
              </button>

              {deletedCounts.all > 0 ? (
                <button
                  type="button"
                  onClick={() =>
                    void downloadProtectedFile(
                      '/api/deleted-businesses/export-csv',
                      'aziende-eliminate.csv'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Esporta CSV ({deletedCounts.all})
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-950 text-slate-400 border border-slate-200 dark:border-slate-800 rounded-md whitespace-nowrap shrink-0 cursor-not-allowed">
                  <Download className="w-3.5 h-3.5" />
                  Esporta CSV
                </span>
              )}

              {deletedCounts.all > 0 &&
                (confirmPurgeAll ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deletedBusy}
                      onClick={() => handlePurgeDeleted({ all: true })}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-md whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Conferma Svuota Tutto ({deletedCounts.all})
                    </button>
                    <button
                      type="button"
                      disabled={deletedBusy}
                      onClick={() => setConfirmPurgeAll(false)}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Annulla
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={deletedBusy}
                    onClick={() => {
                      setConfirmPurgeAll(true);
                      setConfirmPurgeBulk(false);
                      setConfirmPurgeRowId(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Svuota Lista
                  </button>
                ))}
            </div>
          </div>

          {/* Bulk Action Bar / Feedback for Deleted Archive */}
          {(selectedDeletedIds.size > 0 || deletedFeedback) && (
            <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {selectedDeletedIds.size > 0 && (
                  <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                    {selectedDeletedIds.size} selezionate
                  </span>
                )}
                {deletedFeedback && (
                  <span className="text-slate-700 dark:text-slate-300">{deletedFeedback}</span>
                )}
              </div>

              {selectedDeletedIds.size > 0 && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={deletedBusy}
                    onClick={() => handleRestoreDeleted(Array.from(selectedDeletedIds))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                  >
                    <ArchiveRestore className="w-3.5 h-3.5" />
                    Ripristina Selezionate ({selectedDeletedIds.size})
                  </button>

                  {confirmPurgeBulk ? (
                    <>
                      <button
                        type="button"
                        disabled={deletedBusy}
                        onClick={() => handlePurgeDeleted({ ids: Array.from(selectedDeletedIds) })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-md whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Conferma Elimina ({selectedDeletedIds.size})
                      </button>
                      <button
                        type="button"
                        disabled={deletedBusy}
                        onClick={() => setConfirmPurgeBulk(false)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        Annulla
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={deletedBusy}
                      onClick={() => {
                        setConfirmPurgeBulk(true);
                        setConfirmPurgeAll(false);
                        setConfirmPurgeRowId(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Elimina Definitivamente ({selectedDeletedIds.size})
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDeletedIds(new Set());
                      setConfirmPurgeBulk(false);
                    }}
                    className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
                  >
                    Deseleziona
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Deleted Archive Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {deletedLoading && deletedItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">Caricamento Lista Eliminate...</div>
            ) : deletedItems.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {deletedCounts.all === 0
                    ? 'Nessuna azienda presente nella Lista Eliminate.'
                    : 'Nessuna azienda eliminata corrisponde ai filtri selezionati.'}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('active')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium theme-accent-btn rounded-md"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  Torna alle Aziende Attive
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                      <th className="py-2.5 px-3 w-9">
                        <input
                          type="checkbox"
                          checked={allDeletedVisibleSelected}
                          onChange={toggleSelectAllDeleted}
                          aria-label="Seleziona tutte le aziende eliminate visibili"
                          className="rounded border-slate-300 text-blue-600"
                        />
                      </th>
                      <th className="py-2.5 px-4 font-medium">Azienda & Settore</th>
                      <th className="py-2.5 px-4 font-medium">Città / Paese</th>
                      <th className="py-2.5 px-4 font-medium">Sito Web</th>
                      <th className="py-2.5 px-4 font-medium">Ultimi Contatti</th>
                      <th className="py-2.5 px-4 font-medium">Origine & Motivo</th>
                      <th className="py-2.5 px-4 font-medium">Data Eliminazione</th>
                      <th className="py-2.5 px-4 font-medium text-right">Azioni</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {deletedItems.map((item) => {
                      const checked = selectedDeletedIds.has(item.id);
                      const isRowConfirming = confirmPurgeRowId === item.id;
                      const formattedDate = item.deleted_at
                        ? new Date(item.deleted_at).toLocaleString('it-IT', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—';

                      return (
                        <tr
                          key={item.id}
                          className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                            checked ? 'theme-nav-active' : ''
                          }`}
                        >
                          <td className="py-3 px-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectDeletedOne(item.id)}
                              aria-label={`Seleziona ${item.name}`}
                              className="rounded border-slate-300"
                            />
                          </td>
                          <td className="py-3 px-4 max-w-[220px]">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {item.category || item.sector || '—'} · Score {item.lead_score}/100
                            </div>
                          </td>
                          <td className="py-3 px-4 max-w-[160px]">
                            <div className="text-slate-800 dark:text-slate-200 truncate">
                              {item.city || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {item.country || '—'}
                            </div>
                          </td>
                          <td className="py-3 px-4 max-w-[180px]">
                            {item.website_url ? (
                              <a
                                href={item.website_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 theme-accent-text hover:underline truncate max-w-full"
                              >
                                <span className="truncate">{item.website_url}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 max-w-[190px]">
                            <div className="text-slate-700 dark:text-slate-300 truncate">
                              {item.email || item.phone || 'Nessun contatto'}
                            </div>
                            {item.email && item.phone && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {item.phone}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 max-w-[260px]">
                            <div
                              className={`text-[11px] font-semibold ${
                                item.deletion_source === 'contact_cleanup'
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {item.deletion_source === 'contact_cleanup'
                                ? 'Verifica contatti'
                                : 'Manuale'}
                            </div>
                            <div
                              title={item.deletion_reason}
                              className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5"
                            >
                              {item.deletion_reason || '—'}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {formattedDate}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={deletedBusy}
                                onClick={() => handleRestoreDeleted([item.id])}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border theme-accent-outline rounded whitespace-nowrap shrink-0"
                              >
                                <ArchiveRestore className="w-3 h-3" />
                                Ripristina
                              </button>
                              {isRowConfirming ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={deletedBusy}
                                    onClick={() => handlePurgeDeleted({ ids: [item.id] })}
                                    className="px-2 py-1 text-[11px] font-semibold bg-red-600 hover:bg-red-700 text-white rounded whitespace-nowrap shrink-0"
                                  >
                                    Conferma
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletedBusy}
                                    onClick={() => setConfirmPurgeRowId(null)}
                                    className="px-2 py-1 text-[11px] border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                                  >
                                    Annulla
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={deletedBusy}
                                  onClick={() => {
                                    setConfirmPurgeRowId(item.id);
                                    setConfirmPurgeBulk(false);
                                    setConfirmPurgeAll(false);
                                  }}
                                  className="px-2.5 py-1 text-[11px] font-medium border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 rounded whitespace-nowrap shrink-0"
                                >
                                  Elimina
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Filter Toolbar */}
          <div className="surface-card theme-border border rounded-xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2.5">
          <div className="sm:col-span-2 lg:col-span-1 inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Filtri:</span>
          </div>
          <select
            value={presenceFilter}
            onChange={(e) => setPresenceFilter(e.target.value as LeadsQuickScope)}
            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
          >
            <option value="all">Tutte le presenze web (A–H)</option>
            <option value="A_PLUS">A+ · Solo Italia Sales (Score &gt; 95)</option>
            <option value="app_opportunities">Opportunità App / Software</option>
            <option value="cost_reduction">Opportunità taglio costi di mantenimento</option>
            <option value="has_site_improvable">PMI con sito migliorabile o taglio costi</option>
            <option value="no_or_social">Senza sito web o solo social (A, B)</option>
            <option value="outdated_dfg">Siti datati / mobile (D, F, G)</option>
            <option value="verified_contacts">Solo con contatti verificati</option>
            <option value="analyzed_only">Solo aziende analizzate</option>
            <option value="active_opportunities">Tutte le opportunità attive</option>
            {(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as PresenceCategory[]).map((cat) => (
              <option key={cat} value={cat}>
                {PRESENCE_LABELS[cat].it}
              </option>
            ))}
          </select>

          <select
            value={countryFilter}
            onChange={(e) => setCountryFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
          >
            <option value="all">Tutti i Paesi ({availableCountries.length})</option>
            {availableCountries.map(([country, count]) => (
              <option key={country} value={country}>
                {country} ({count})
              </option>
            ))}
          </select>

          <select
            value={crmFilter}
            onChange={(e) => setCrmFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
          >
            <option value="all">Tutti gli stati CRM</option>
            {CRM_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            value={minScore}
            onChange={(e) => setMinScore(Number(e.target.value))}
            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
          >
            <option value={0}>Tutti i Lead Score</option>
            <option value={96}>&gt; 95 · Top Lead Score</option>
            <option value={90}>90+ Prioritari</option>
            <option value={75}>75+ Molto interessanti</option>
            <option value={60}>60+ Interessanti</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
          >
            <option value="lead_score">Ordina: Lead Score decrescente</option>
            <option value="website_score_asc">Ordina: Siti peggiori prima</option>
            <option value="price_desc">Ordina: Valore stimato decrescente</option>
            <option value="recent">Ordina: Più recenti</option>
          </select>

          {(presenceFilter !== 'all' || countryFilter !== 'all' || crmFilter !== 'all' || minScore > 0) && (
            <button
              type="button"
              onClick={() => {
                setPresenceFilter('all');
                setCountryFilter('all');
                setCrmFilter('all');
                setMinScore(0);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-300 dark:border-slate-700 rounded-md"
            >
              <X className="w-3 h-3" />
              Azzera filtri
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {filtered.length} aziende
          </span>
          {(onImportFiles || onImportFile) && (
            <>
              <input
                ref={importInputRef}
                type="file"
                multiple
                accept=".json,.csv,application/json,text/csv"
                onChange={handleImportInputChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                disabled={importingBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-soft border disabled:opacity-50 rounded-md whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                {importingBackup ? 'Importazione...' : 'Importa JSON / CSV'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => handleVerifyMissingWebsites((sweepStatus?.pending ?? 0) === 0, 'all')}
            disabled={verifyWebBusy || businesses.length === 0 || Boolean(sweepStatus?.running)}
            title="Controlla TUTTE le aziende nel database (con e senza sito) su DuckDuckGo + Google CSE (max 90/g) + motori 0 €"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border theme-accent-outline disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
          >
            <Globe className={`w-3.5 h-3.5 ${verifyWebBusy || sweepStatus?.running ? 'animate-spin' : ''}`} />
            {sweepStatus?.running
              ? `Verifica Web (${sweepStatus.processed}/${sweepStatus.totalInRun})`
              : sweepStatus && sweepStatus.pending > 0
                ? `Verifica Tutto Web (${sweepStatus.pending})`
                : `Riesegui Verifica Web (${sweepStatus?.totalBusinesses ?? businesses.length})`}
          </button>
          <button
            type="button"
            onClick={() =>
              handleVerifyMissingWebsites((sweepStatus?.pendingWithoutWebsite ?? 0) === 0, 'without_website')
            }
            disabled={verifyWebBusy || businesses.length === 0 || Boolean(sweepStatus?.running)}
            title="Usa le chiamate gratuite DuckDuckGo (HTML + Lite) e dominio email per scoprire i siti web delle aziende senza sito"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-soft border disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
          >
            <Search className="w-3.5 h-3.5" />
            {sweepStatus && (sweepStatus.pendingWithoutWebsite ?? 0) > 0
              ? `Cerca Siti DuckDuckGo (${sweepStatus.pendingWithoutWebsite})`
              : 'Riesegui Senza Sito (DuckDuckGo)'}
          </button>
          <button
            type="button"
            onClick={() => handleVerifyContacts((contactCleanupStatus?.pending ?? 0) === 0)}
            disabled={verifyContactsBusy || businesses.length === 0 || Boolean(contactCleanupStatus?.running)}
            title="Verifica email tramite DNS MX e validità telefono internazionale; tenta recupero dal sito ed elimina le aziende prive di entrambi"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border theme-accent-outline disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {contactCleanupStatus?.running
              ? `Verifica Contatti (${contactCleanupStatus.processed}/${contactCleanupStatus.totalInRun})`
              : contactCleanupStatus && contactCleanupStatus.pending > 0
                ? `Verifica Contatti & Pulisci (${contactCleanupStatus.pending})`
                : `Riesegui Pulizia Contatti (${contactCleanupStatus?.totalBusinesses ?? businesses.length})`}
          </button>
          <button
            onClick={handleBatchAnalyze}
            disabled={batchBusy || businesses.length === 0 || Boolean(auditStatus?.running)}
            title="Coda Audit Siti: analizza in background i siti web già presenti nei lead per calcolare punteggio 0–100, criticità tecniche, email/telefoni e stima prezzo"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border theme-accent-outline disabled:opacity-50 rounded-md whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${batchBusy || auditStatus?.running ? 'animate-spin' : ''}`} />
            {auditStatus?.running
              ? `Audit Siti (${auditStatus.processed}/${auditStatus.totalInRun})`
              : auditStatus
                ? `Analizza Siti Salvati (${auditStatus.pending})`
                : 'Analizza Siti Salvati'}
          </button>
          <button
            type="button"
            onClick={handleRecalculateScores}
            disabled={recalcBusy || businesses.length === 0}
            title="Ricalcola i Lead Score dando priorità ai siti esistenti con difetti evidenti (non HTTPS, non mobile, punteggio basso, costi alti) rispetto a chi non ha sito"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border theme-accent-outline disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
          >
            <Sparkles className={`w-3.5 h-3.5 theme-accent-text ${recalcBusy ? 'animate-spin' : ''}`} />
            {recalcBusy ? 'Ricalcolo...' : 'Ricalcola Score'}
          </button>
        </div>
      </div>

      {/* Live Contact Validation & Uncontactable Businesses Cleanup Banner */}
      {(contactCleanupStatus?.running ||
        (contactCleanupStatus &&
          (contactCleanupStatus.deletedBusinessesCount > 0 ||
            contactCleanupStatus.recoveredFromSiteCount > 0 ||
            contactCleanupStatus.clearedInvalidFieldCount > 0)) ||
        Boolean(contactCleanupStatus?.lastStopReason)) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-slate-800 dark:text-slate-200">
              <ShieldCheck className="w-3.5 h-3.5 theme-accent-text shrink-0" />
              <span className="font-semibold">Verifica Contatti (Email DNS MX + Telefono):</span>
              <span className="font-mono tabular-nums">
                {contactCleanupStatus?.running
                  ? contactCleanupStatus.paused
                    ? `In pausa · ${contactCleanupStatus.processed}/${contactCleanupStatus.totalInRun} controllate · ${contactCleanupStatus.keptValidCount} valide · ${contactCleanupStatus.recoveredFromSiteCount} recuperate da sito · ${contactCleanupStatus.clearedInvalidFieldCount} campi rimossi · ${contactCleanupStatus.deletedBusinessesCount} eliminate · ${contactCleanupStatus.pending} rimanenti`
                    : `In corso · ${contactCleanupStatus.processed}/${contactCleanupStatus.totalInRun} controllate · ${contactCleanupStatus.keptValidCount} valide · ${contactCleanupStatus.recoveredFromSiteCount} recuperate da sito · ${contactCleanupStatus.clearedInvalidFieldCount} campi rimossi · ${contactCleanupStatus.deletedBusinessesCount} eliminate · ${contactCleanupStatus.pending} rimanenti`
                  : `${contactCleanupStatus?.processed ?? 0} controllate · ${contactCleanupStatus?.recoveredFromSiteCount ?? 0} recuperate da sito · ${contactCleanupStatus?.clearedInvalidFieldCount ?? 0} campi rimossi · ${contactCleanupStatus?.deletedBusinessesCount ?? 0} aziende eliminate · ${contactCleanupStatus?.pending ?? 0} da verificare`}
              </span>
              {contactCleanupStatus?.lastStopReason && (
                <span className="text-amber-700 dark:text-amber-300">· {contactCleanupStatus.lastStopReason}</span>
              )}
            </div>
            {contactCleanupStatus?.lastDeletedNames && contactCleanupStatus.lastDeletedNames.length > 0 && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Ultime rimosse (nessun contatto valido): {contactCleanupStatus.lastDeletedNames.join(' · ')}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {contactCleanupStatus?.running && !contactCleanupStatus.paused && (
              <button
                type="button"
                onClick={() => handleContactCleanupAction('pause')}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Pause className="w-3 h-3" /> Pausa Pulizia
              </button>
            )}
            {contactCleanupStatus?.running && contactCleanupStatus.paused && (
              <button
                type="button"
                onClick={() => handleContactCleanupAction('resume')}
                className="inline-flex items-center gap-1 px-2.5 py-1 theme-accent-btn rounded whitespace-nowrap"
              >
                <Play className="w-3 h-3" /> Riprendi Pulizia
              </button>
            )}
            {contactCleanupStatus?.running && (
              <button
                type="button"
                onClick={() => handleContactCleanupAction('stop')}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-300 dark:border-red-800 text-red-600 rounded hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
              >
                <Square className="w-3 h-3" /> Stop
              </button>
            )}
            {!contactCleanupStatus?.running && contactCleanupStatus && contactCleanupStatus.totalBusinesses > 0 && (
              <button
                type="button"
                onClick={() => handleVerifyContacts(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" /> Riesegui Tutto ({contactCleanupStatus.totalBusinesses})
              </button>
            )}
            {totalArchiveBadgeCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('deleted')}
                className="inline-flex items-center gap-1 px-2.5 py-1 border theme-accent-outline rounded whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" /> Vedi Lista Eliminate ({totalArchiveBadgeCount})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Live Google + 0 EUR Full-DB Website Verification & Audit Queue Status Banner */}
      {(sweepStatus?.running ||
        auditStatus?.running ||
        (sweepStatus && (sweepStatus.totalBusinesses ?? 0) > 0 && (sweepStatus.foundCount > 0 || (sweepStatus.verifiedExistingCount ?? 0) > 0)) ||
        Boolean(sweepStatus?.lastStopReason)) && (
        <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-1">
            {(sweepStatus?.running ||
              sweepStatus?.lastStopReason ||
              (sweepStatus && (sweepStatus.foundCount > 0 || (sweepStatus.verifiedExistingCount ?? 0) > 0))) && (
              <div className="flex flex-wrap items-center gap-2 text-slate-800 dark:text-slate-200">
                <Globe className={`w-3.5 h-3.5 theme-accent-text ${sweepStatus?.running && !sweepStatus.paused ? 'animate-spin' : ''}`} />
                <span className="font-semibold">Verifica Web Google &amp; Motori 0 € (Tutte le aziende):</span>
                <span className="font-mono tabular-nums">
                  {sweepStatus?.running
                    ? sweepStatus.paused
                      ? `In pausa · ${sweepStatus.processed}/${sweepStatus.totalInRun} controllate · ${sweepStatus.foundCount} nuovi siti · ${sweepStatus.verifiedExistingCount ?? 0} esistenti · ${sweepStatus.regeneratedEmailsCount ?? 0} email aggiornate · ${sweepStatus.pending} rimanenti`
                      : `In corso · ${sweepStatus.processed}/${sweepStatus.totalInRun} controllate · ${sweepStatus.foundCount} nuovi siti · ${sweepStatus.verifiedExistingCount ?? 0} esistenti · ${sweepStatus.regeneratedEmailsCount ?? 0} email aggiornate · ${sweepStatus.pending} rimanenti`
                    : `${sweepStatus?.totalBusinesses ?? businesses.length} aziende in archivio · ${sweepStatus?.pending ?? 0} da verificare · ${sweepStatus?.foundCount ?? 0} nuovi siti scoperti · ${sweepStatus?.regeneratedEmailsCount ?? 0} email aggiornate`}
                </span>
                {sweepStatus?.googleCseConfigured && (
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                    · Google CSE: {sweepStatus.googleCseUsedToday ?? 0}/{sweepStatus.googleCseDailyLimit ?? 90} oggi
                  </span>
                )}
                {sweepStatus?.lastStopReason && (
                  <span className="text-amber-700 dark:text-amber-300">· {sweepStatus.lastStopReason}</span>
                )}
              </div>
            )}
            {auditStatus?.running && (
              <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300">
                <RefreshCw className={`w-3.5 h-3.5 theme-accent-text ${!auditStatus.paused ? 'animate-spin' : ''}`} />
                <span className="font-semibold">Coda Audit Siti (analisi siti già trovati):</span>
                <span className="font-mono tabular-nums">
                  {auditStatus.paused
                    ? `In pausa · ${auditStatus.processed}/${auditStatus.totalInRun}`
                    : `${auditStatus.processed}/${auditStatus.totalInRun} siti analizzati · ${auditStatus.pending} rimanenti`}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {sweepStatus?.running && !sweepStatus.paused && (
              <button
                type="button"
                onClick={() => handleSweepAction('pause')}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Pause className="w-3 h-3" /> Pausa Verifica
              </button>
            )}
            {sweepStatus?.running && sweepStatus.paused && (
              <button
                type="button"
                onClick={() => handleSweepAction('resume')}
                className="inline-flex items-center gap-1 px-2.5 py-1 theme-accent-btn rounded whitespace-nowrap"
              >
                <Play className="w-3 h-3" /> Riprendi Verifica
              </button>
            )}
            {sweepStatus?.running && (
              <button
                type="button"
                onClick={() => handleSweepAction('stop')}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-300 dark:border-red-800 text-red-600 rounded hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
              >
                <Square className="w-3 h-3" /> Stop
              </button>
            )}
            {!sweepStatus?.running && sweepStatus && (sweepStatus.totalBusinesses ?? businesses.length) > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => handleVerifyMissingWebsites(true, 'without_website')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border theme-accent-outline rounded whitespace-nowrap"
                >
                  <Search className="w-3 h-3" /> Riesegui Senza Sito (DuckDuckGo)
                </button>
                <button
                  type="button"
                  onClick={() => handleVerifyMissingWebsites(true, 'all')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" /> Riesegui Tutte ({sweepStatus.totalBusinesses ?? businesses.length})
                </button>
              </>
            )}
            {auditStatus?.running && !auditStatus.paused && (
              <button
                type="button"
                onClick={() => handleAuditAction('pause')}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800"
              >
                <Pause className="w-3 h-3" /> Pausa Audit
              </button>
            )}
            {auditStatus?.running && auditStatus.paused && (
              <button
                type="button"
                onClick={() => handleAuditAction('resume')}
                className="inline-flex items-center gap-1 px-2.5 py-1 theme-accent-btn rounded"
              >
                <Play className="w-3 h-3" /> Riprendi Audit
              </button>
            )}
            {auditStatus?.running && (
              <button
                type="button"
                onClick={() => handleAuditAction('stop')}
                className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-300 dark:border-red-800 text-red-600 rounded hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Square className="w-3 h-3" /> Stop Audit
              </button>
            )}
          </div>
        </div>
      )}

      {presenceFilter === 'A_PLUS' && onGoToSalesCalls && (
        <div className="surface-card theme-border-strong border rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="theme-accent-text">
            <strong>Categoria A+ · Solo Italia (Score &gt; 95):</strong> collegata esclusivamente alla postazione Chiamata Sales per le aziende italiane.
          </div>
          <button
            type="button"
            onClick={() => onGoToSalesCalls('a_plus')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium theme-accent-btn rounded-md whitespace-nowrap shrink-0"
          >
            <Phone className="w-3.5 h-3.5" />
            Apri Postazione Sales A+
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bulk Action Bar & Feedback */}
      {(selectedIds.size > 0 || bulkFeedback) && (
        <div className="surface-card theme-border-strong border rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {selectedIds.size > 0 && (
              <span className="font-semibold theme-accent-text font-mono tabular-nums">
                {selectedIds.size} lead selezionati
              </span>
            )}
            {bulkFeedback && (
              <span className="theme-accent-text">{bulkFeedback}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.size > 0 && (
              <>
                <select
                  value={bulkLang}
                  onChange={(e) => setBulkLang(e.target.value as typeof bulkLang)}
                  className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border theme-border-strong rounded"
                >
                  <option value="auto">Lingua: Auto (Nazione)</option>
                  <option value="it">Italiano</option>
                  <option value="en">English</option>
                  <option value="fr">Français</option>
                  <option value="de">Deutsch</option>
                  <option value="es">Español</option>
                  <option value="pt">Português</option>
                </select>
                <select
                  value={bulkPriceMode}
                  onChange={(e) => setBulkPriceMode(e.target.value as typeof bulkPriceMode)}
                  className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border theme-border-strong rounded"
                >
                  <option value="auto">Prezzi: Decide AI</option>
                  <option value="include">Includi lista prezzi</option>
                  <option value="omit">Ometti lista prezzi</option>
                </select>
                <button
                  onClick={handleBulkGenerateOutreach}
                  disabled={bulkBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn disabled:opacity-45 rounded-md whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {bulkBusy ? 'Generazione...' : `Genera Messaggi in Blocco (${selectedIds.size})`}
                </button>
                <button
                  onClick={() => setSelectedIds(new Set())}
                  className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:underline"
                >
                  Deseleziona
                </button>
              </>
            )}
            {bulkFeedback && onGoToOutreach && (
              <button
                onClick={onGoToOutreach}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border theme-accent-outline rounded-md whitespace-nowrap"
              >
                <span>Vai a Messaggi & Contatti</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Data Table (Tablet/Desktop) & Touch Cards (Phone) */}
      <div className="surface-card theme-border border rounded-xl overflow-hidden">
        {loading && businesses.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-600 dark:text-slate-300">Caricamento database...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Nessuna azienda corrisponde ai filtri selezionati.
            </p>
            <button
              onClick={onGoToSearch}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium theme-accent-btn rounded-lg"
            >
              <Search className="w-3.5 h-3.5" />
              Cerca nuove aziende su OpenStreetMap
            </button>
          </div>
        ) : (
          <>
            {/* Mobile Card List (< 768px) */}
            <div className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800">
              {filtered.map((b) => {
                const blocked = b.do_not_contact || b.crm_status === 'Da non ricontattare';
                const checked = selectedIds.has(b.id);
                return (
                  <div
                    key={b.id}
                    onClick={() => onSelectBusiness(b)}
                    className={`p-3.5 space-y-2 cursor-pointer transition-colors ${
                      checked ? 'theme-nav-active' : 'active:bg-slate-100/70 dark:active:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          disabled={blocked}
                          checked={checked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => toggleSelectOne(e, b.id)}
                          aria-label={`Seleziona ${b.name}`}
                          className="mt-0.5 rounded border-slate-300 disabled:opacity-40 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {b.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {b.category} · {b.city}, {b.country}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`font-mono tabular-nums text-xs font-bold shrink-0 ${
                          isItalianAPlusLead(b)
                            ? 'text-amber-600 dark:text-amber-400'
                            : b.lead_score >= 75
                              ? 'theme-accent-text'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {isItalianAPlusLead(b) ? `A+ ${b.lead_score}` : `${b.lead_score}/100`}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pl-6">
                      <span
                        className={`font-medium truncate max-w-[65%] ${
                          b.presence_category === 'A' || b.presence_category === 'B' || b.presence_category === 'E'
                            ? 'text-red-600 dark:text-red-400'
                            : b.presence_category === 'C'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {PRESENCE_LABELS[b.presence_category].it}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                        {b.price_min_eur.toLocaleString('it-IT')}–{b.price_max_eur.toLocaleString('it-IT')} €
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] pl-6 text-slate-500 dark:text-slate-400">
                      <span className="truncate">{b.phone || b.email || b.crm_status}</span>
                      <button
                        type="button"
                        onClick={(e) => handleAnalyzeOne(e, b.id)}
                        disabled={analyzingId === b.id}
                        className="min-h-[32px] px-2.5 py-1 text-[11px] font-medium border theme-accent-outline rounded-md shrink-0"
                      >
                        {analyzingId === b.id ? 'Analisi...' : 'Audit'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Tablet & Desktop Data Table (>= 768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/80 dark:bg-slate-950/40">
                    <th className="py-2.5 px-3 w-9">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        aria-label="Seleziona tutti i lead visibili"
                        className="rounded border-slate-300"
                      />
                    </th>
                    <th className="py-2.5 px-4 font-medium">Azienda &amp; Località</th>
                    <th className="py-2.5 px-4 font-medium">Presenza Web</th>
                    <th className="py-2.5 px-4 font-medium text-right">Sito</th>
                    <th className="py-2.5 px-4 font-medium">Servizio &amp; Prezzo</th>
                    <th className="py-2.5 px-4 font-medium">Contatti</th>
                    <th className="py-2.5 px-4 font-medium text-right">Lead Score</th>
                    <th className="py-2.5 px-4 font-medium">CRM</th>
                    <th className="py-2.5 px-4 font-medium text-right">Azioni</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {filtered.map((b) => {
                    const blocked = b.do_not_contact || b.crm_status === 'Da non ricontattare';
                    const checked = selectedIds.has(b.id);
                    return (
                      <tr
                        key={b.id}
                        onClick={() => onSelectBusiness(b)}
                        className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors ${
                          checked ? 'theme-nav-active' : ''
                        }`}
                      >
                        <td className="py-3 px-3" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            disabled={blocked}
                            checked={checked}
                            onChange={(e) => toggleSelectOne(e, b.id)}
                            aria-label={`Seleziona ${b.name}`}
                            className="rounded border-slate-300 disabled:opacity-40"
                          />
                        </td>
                        <td className="py-3 px-4 max-w-[230px]">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{b.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {b.category} · {b.city}, {b.country}
                          </div>
                        </td>
                        <td className="py-3 px-4 max-w-[200px]">
                          <div
                            className={`font-medium truncate ${
                              b.presence_category === 'A' || b.presence_category === 'B' || b.presence_category === 'E'
                                ? 'text-red-600 dark:text-red-400'
                                : b.presence_category === 'C'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {PRESENCE_LABELS[b.presence_category].it}
                          </div>
                          {b.website_url && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 inline-flex items-center gap-1">
                              <span>{b.domain || b.website_url}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {b.website_score !== null ? (
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {b.website_score}/100
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 max-w-[220px]">
                          <div className="text-slate-900 dark:text-slate-100 truncate">{b.recommended_service}</div>
                          <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {b.price_min_eur.toLocaleString('it-IT')}–{b.price_max_eur.toLocaleString('it-IT')} €
                          </div>
                        </td>
                        <td className="py-3 px-4 max-w-[170px]">
                          <div className="text-slate-700 dark:text-slate-300 truncate">{b.email || b.phone || '—'}</div>
                          {b.email && b.phone && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{b.phone}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                          {isItalianAPlusLead(b) && (
                            <span
                              title="Categoria A+ · Solo Italia (collegata a Chiamata Sales)"
                              className="mr-1.5 font-semibold text-amber-600 dark:text-amber-400"
                            >
                              A+ Sales ·
                            </span>
                          )}
                          <span
                            className={`font-semibold ${
                              isItalianAPlusLead(b)
                                ? 'text-amber-600 dark:text-amber-400'
                                : b.lead_score >= 75
                                  ? 'theme-accent-text'
                                  : b.lead_score >= 60
                                    ? 'text-slate-900 dark:text-slate-100'
                                    : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {b.lead_score}/100
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={b.do_not_contact ? 'text-red-600 font-medium' : 'text-slate-700 dark:text-slate-300'}>
                            {b.crm_status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            onClick={(e) => handleAnalyzeOne(e, b.id)}
                            disabled={analyzingId === b.id}
                            className="px-2.5 py-1 text-[11px] font-medium border theme-accent-outline rounded"
                          >
                            {analyzingId === b.id ? 'Analisi...' : 'Audit'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
        </>
      )}
    </div>
  );
};
