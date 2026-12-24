import React, { useCallback, useEffect, useState } from 'react';
import {
  Phone,
  RefreshCw,
  Copy,
  Check,
  Sparkles,
  CalendarClock,
  CheckCircle2,
  Ban,
  PhoneOff,
  ThumbsDown,
  ExternalLink,
  GitFork,
  Database,
  Globe,
  AlertTriangle,
  Search,
  Save,
  StickyNote,
  X,
  PhoneOutgoing,
  ShieldCheck,
  ShieldAlert,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Minimize2,
  Trash2,
  Archive,
} from 'lucide-react';
import {
  PRESENCE_LABELS,
  type BusinessRecord,
  type SalesCallFilter,
  type SalesCallLeadItem,
  type SalesCallOutcome,
  type SiteGdprStatus,
  type ThemePreference,
  type TimeOfDayPhase,
} from '../types';
import { safeFetchJson } from '../utils/safeFetch';
import { BusinessCategoryTree } from './BusinessCategoryTree';
import { ThemeColorPicker } from './ThemeColorPicker';

interface SalesCallPanelProps {
  initialFilter?: SalesCallFilter;
  preselectedBusinessId?: string;
  refreshSignal?: number;
  fullScreen?: boolean;
  themePreference?: ThemePreference;
  activePhase?: TimeOfDayPhase;
  autoPhase?: TimeOfDayPhase;
  onChangeThemePreference?: (pref: ThemePreference) => void;
  onExitFullScreen?: () => void;
  onOpenDismissed?: () => void;
  onSelectBusiness?: (b: BusinessRecord) => void;
  onRefreshAll: () => void;
}

interface SalesCallCounts {
  total: number;
  withPhone: number;
  withWebsiteCount: number;
  gdprNonCompliantCount: number;
  gdprCompliantCount: number;
  gdprPendingCount: number;
  toCallCount: number;
  aPlusCount: number;
  catACount: number;
  callbacksCount: number;
  calledCount: number;
  notesCount: number;
  failedCount: number;
  declinedCount: number;
  noAnswerCount: number;
  doNotContactCount: number;
  dismissedCount?: number;
}

const GDPR_STATUS_TEXT: Record<SiteGdprStatus, string> = {
  compliant: 'Conforme GDPR',
  partial: 'Parziale GDPR',
  non_compliant: 'Non conforme GDPR',
  unchecked: 'Verifica GDPR in corso...',
  error: 'Sito non verificabile',
};

const OUTCOME_LABELS: Record<SalesCallOutcome, string> = {
  pending: 'Da chiamare',
  called: 'Chiamato',
  no_answer: 'Non risponde',
  callback: 'Richiamare',
  interested: 'Interessato',
  declined: 'Non interessato',
  do_not_contact: 'Bloccato GDPR',
};

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function sanitizeTelHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

function buildGoogleSearchUrl(name: string, city?: string): string {
  const query = [name.trim(), (city || '').trim()].filter(Boolean).join(' ');
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

export const SalesCallPanel: React.FC<SalesCallPanelProps> = ({
  initialFilter,
  preselectedBusinessId,
  refreshSignal = 0,
  fullScreen = false,
  themePreference,
  activePhase,
  autoPhase,
  onChangeThemePreference,
  onExitFullScreen,
  onOpenDismissed,
  onSelectBusiness,
  onRefreshAll,
}) => {
  const [filter, setFilter] = useState<SalesCallFilter>(initialFilter || 'with_phone');
  const [leads, setLeads] = useState<SalesCallLeadItem[]>([]);
  const [counts, setCounts] = useState<SalesCallCounts>({
    total: 0,
    withPhone: 0,
    withWebsiteCount: 0,
    gdprNonCompliantCount: 0,
    gdprCompliantCount: 0,
    gdprPendingCount: 0,
    toCallCount: 0,
    aPlusCount: 0,
    catACount: 0,
    callbacksCount: 0,
    calledCount: 0,
    notesCount: 0,
    failedCount: 0,
    declinedCount: 0,
    noAnswerCount: 0,
    doNotContactCount: 0,
    dismissedCount: 0,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchActive, setSearchActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedLeadId, setSelectedLeadId] = useState(preselectedBusinessId || '');
  const [mobilePane, setMobilePane] = useState<'list' | 'console'>(
    preselectedBusinessId ? 'console' : 'list'
  );
  const [deckTab, setDeckTab] = useState<'script' | 'details' | 'tree'>('script');
  const [scriptSubject, setScriptSubject] = useState('');
  const [scriptBody, setScriptBody] = useState('');
  const [callDate, setCallDate] = useState(todayIsoDate());
  const [followUpDate, setFollowUpDate] = useState('');
  const [callNotes, setCallNotes] = useState('');
  const [generatingScript, setGeneratingScript] = useState(false);
  const [bulkGenerating, setBulkGenerating] = useState(false);
  const [savingOutcome, setSavingOutcome] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [checkingGdpr, setCheckingGdpr] = useState(false);
  const [findingWebsiteDdg, setFindingWebsiteDdg] = useState(false);
  const [showDeleteFailedModal, setShowDeleteFailedModal] = useState(false);
  const [deleteOutcomes, setDeleteOutcomes] = useState<{
    declined: boolean;
    no_answer: boolean;
    do_not_contact: boolean;
  }>({
    declined: true,
    no_answer: true,
    do_not_contact: true,
  });
  const [deleteFailedMode, setDeleteFailedMode] = useState<'dismiss_to_side' | 'archive_business' | 'clear_call_record'>(
    'dismiss_to_side'
  );
  const [deletingFailed, setDeletingFailed] = useState(false);
  const [confirmSingleDeleteId, setConfirmSingleDeleteId] = useState('');
  const [deletingSingleId, setDeletingSingleId] = useState('');
  const [dismissReason, setDismissReason] = useState('Chiamata andata male');
  const [dismissingSingleId, setDismissingSingleId] = useState('');
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (initialFilter) {
      setFilter(initialFilter);
    }
  }, [initialFilter]);

  useEffect(() => {
    if (preselectedBusinessId) {
      setSelectedLeadId(preselectedBusinessId);
      setMobilePane('console');
    }
  }, [preselectedBusinessId]);

  useEffect(() => {
    if (!fullScreen || !onExitFullScreen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        (document.activeElement as HTMLElement).blur();
        return;
      }
      onExitFullScreen();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [fullScreen, onExitFullScreen]);

  const loadSalesLeads = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ filter });
      if (debouncedQuery) {
        params.set('q', debouncedQuery);
      }
      const { ok, data } = await safeFetchJson<{
        leads: SalesCallLeadItem[];
        counts: SalesCallCounts;
        searchActive?: boolean;
      }>(`/api/sales-calls/leads?${params.toString()}`);
      if (ok && data) {
        setLeads(data.leads || []);
        setSearchActive(Boolean(data.searchActive));
        if (data.counts) {
          setCounts((prev) => ({ ...prev, ...data.counts }));
        }
      }
    } catch {
      // ignore transient network error
    } finally {
      setLoading(false);
    }
  }, [filter, debouncedQuery]);

  useEffect(() => {
    loadSalesLeads();
  }, [loadSalesLeads, refreshSignal]);

  useEffect(() => {
    if (counts.gdprPendingCount <= 0) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const { ok, data } = await safeFetchJson<{
          running: boolean;
          pending: number;
          compliantCount: number;
          nonCompliantCount: number;
        }>('/api/sales-calls/gdpr-status');
        if (!active || !ok || !data) return;
        if (data.pending !== counts.gdprPendingCount || !data.running) {
          await loadSalesLeads();
          onRefreshAll();
        }
      } catch {
        // ignore polling error
      }
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [counts.gdprPendingCount, loadSalesLeads, onRefreshAll]);

  const activeIndex = leads.findIndex((l) => l.id === selectedLeadId);
  const resolvedIndex = activeIndex >= 0 ? activeIndex : leads.length > 0 ? 0 : -1;
  const activeLead = resolvedIndex >= 0 ? leads[resolvedIndex] : null;

  const goPrevLead = () => {
    if (leads.length === 0 || resolvedIndex <= 0) return;
    setFeedback('');
    setSelectedLeadId(leads[resolvedIndex - 1].id);
  };

  const goNextLead = () => {
    if (leads.length === 0 || resolvedIndex < 0 || resolvedIndex >= leads.length - 1) return;
    setFeedback('');
    setSelectedLeadId(leads[resolvedIndex + 1].id);
  };

  useEffect(() => {
    if (!activeLead) return;
    if (selectedLeadId !== activeLead.id) {
      setSelectedLeadId(activeLead.id);
    }
    setConfirmSingleDeleteId('');
    setCallDate(activeLead.call_date || todayIsoDate());
    setFollowUpDate(activeLead.follow_up_date || '');
    setCallNotes(activeLead.reply_notes || '');

    if (activeLead.script_body) {
      setScriptSubject(activeLead.script_subject);
      setScriptBody(activeLead.script_body);
      return;
    }

    let cancelled = false;
    setGeneratingScript(true);
    safeFetchJson<{ script?: { id: string; subject: string; body: string } }>('/api/sales-calls/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ business_id: activeLead.id }),
    })
      .then(({ ok, data }) => {
        if (cancelled || !ok || !data?.script) return;
        setScriptSubject(data.script.subject || '');
        setScriptBody(data.script.body || '');
        setLeads((prev) =>
          prev.map((item) =>
            item.id === activeLead.id
              ? {
                  ...item,
                  script_id: data.script!.id,
                  script_subject: data.script!.subject,
                  script_body: data.script!.body,
                }
              : item
          )
        );
      })
      .catch(() => {
        // ignore transient fetch errors
      })
      .finally(() => {
        if (!cancelled) setGeneratingScript(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeLead?.id]);

  const handleRegenerateScript = async () => {
    if (!activeLead) return;
    setGeneratingScript(true);
    setFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{ script?: { subject: string; body: string } }>(
        '/api/sales-calls/generate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ business_id: activeLead.id, regenerate: true }),
        }
      );
      if (ok && data?.script) {
        setScriptSubject(data.script.subject || '');
        setScriptBody(data.script.body || '');
        setFeedback('Copione telefonico aggiornato sui dati reali del lead.');
      } else if (error) {
        setFeedback(error);
      }
    } finally {
      setGeneratingScript(false);
    }
  };

  const handleBulkPrepareScripts = async () => {
    setBulkGenerating(true);
    setFeedback('');
    const mode = filter === 'a_plus' ? 'bulk_a_plus' : 'bulk_with_phone';
    try {
      const { ok, data, error } = await safeFetchJson<{ createdCount?: number }>('/api/sales-calls/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      if (ok && data) {
        await loadSalesLeads();
        setFeedback(
          mode === 'bulk_a_plus'
            ? `Preparati ${data.createdCount || 0} copioni Chiamata Sales per Categoria A+ Italia (>95).`
            : `Preparati ${data.createdCount || 0} copioni Chiamata Sales per aziende italiane Cat. A e A+.`
        );
      } else if (error) {
        setFeedback(error);
      }
    } finally {
      setBulkGenerating(false);
    }
  };

  const handleRecordOutcome = async (
    outcome: SalesCallOutcome,
    overrideCallDate?: string
  ) => {
    if (!activeLead) return;
    const effectiveCallDate = overrideCallDate || callDate || todayIsoDate();
    setSavingOutcome(true);
    setFeedback('');
    try {
      const { ok, error } = await safeFetchJson<{ ok?: boolean }>('/api/sales-calls/outcome', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          business_id: activeLead.id,
          outcome,
          call_date: effectiveCallDate,
          follow_up_date: followUpDate,
          reply_notes: callNotes,
          subject: scriptSubject,
          body: scriptBody,
        }),
      });
      if (ok) {
        if (outcome === 'pending') {
          setFeedback(
            `Spostato in "Da chiamare" per ${activeLead.name}${callNotes.trim() ? ' (nota conservata)' : ''}.`
          );
        } else {
          setFeedback(
            `Salvato (${OUTCOME_LABELS[outcome]} · ${effectiveCallDate}) per ${activeLead.name}${callNotes.trim() ? ' con nota' : ''}.`
          );
        }
        await loadSalesLeads();
        onRefreshAll();
      } else {
        setFeedback(error || 'Errore salvataggio chiamata');
      }
    } finally {
      setSavingOutcome(false);
    }
  };

  const handleSaveCalledLead = () => {
    if (!activeLead) return;
    const nextOutcome: SalesCallOutcome =
      activeLead.call_outcome === 'pending' || activeLead.call_outcome === 'no_answer'
        ? 'called'
        : activeLead.call_outcome;
    void handleRecordOutcome(nextOutcome);
  };

  const handleSaveNoteOnly = async () => {
    if (!activeLead) return;
    setSavingNote(true);
    setFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{ ok?: boolean; is_called?: boolean }>(
        '/api/sales-calls/note',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            business_id: activeLead.id,
            reply_notes: callNotes,
            follow_up_date: followUpDate,
            subject: scriptSubject,
            body: scriptBody,
          }),
        }
      );
      if (ok) {
        const trimmed = callNotes.trim();
        if (!trimmed) {
          setFeedback(`Nota rimossa per ${activeLead.name}.`);
        } else if (data?.is_called || activeLead.call_date) {
          setFeedback(`Nota aggiornata per ${activeLead.name}.`);
        } else {
          setFeedback(`Nota salvata per ${activeLead.name} senza segnare come chiamato.`);
        }
        await loadSalesLeads();
        onRefreshAll();
      } else {
        setFeedback(error || 'Errore salvataggio nota');
      }
    } finally {
      setSavingNote(false);
    }
  };

  const handleDialClick = () => {
    if (!activeLead) return;
    const dialDate = callDate || todayIsoDate();
    setCallDate(dialDate);
    const nextOutcome: SalesCallOutcome =
      activeLead.call_outcome === 'pending' ? 'called' : activeLead.call_outcome;
    void handleRecordOutcome(nextOutcome, dialDate);
  };

  const handleRecheckGdpr = async () => {
    if (!activeLead || !activeLead.website_url) return;
    setCheckingGdpr(true);
    setFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{
        ok?: boolean;
        site_gdpr_status?: SiteGdprStatus;
      }>('/api/sales-calls/gdpr-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ business_id: activeLead.id }),
      });
      if (ok && data?.ok) {
        const label = data.site_gdpr_status ? GDPR_STATUS_TEXT[data.site_gdpr_status] : 'Controllo aggiornato';
        setFeedback(`Verifica GDPR sito web aggiornata per ${activeLead.name}: ${label}.`);
        await loadSalesLeads();
        onRefreshAll();
      } else {
        setFeedback(error || 'Errore verifica GDPR sito');
      }
    } finally {
      setCheckingGdpr(false);
    }
  };

  const handleFindWebsiteDdg = async () => {
    if (!activeLead) return;
    setFindingWebsiteDdg(true);
    setFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{
        ok?: boolean;
        action?: string;
        url?: string;
        method?: string;
      }>(`/api/businesses/${activeLead.id}/find-website-ddg`, {
        method: 'POST',
      });
      if (ok && data?.ok) {
        if ((data.action === 'discovered' || data.action === 'replaced_existing') && data.url) {
          setFeedback(`Sito trovato tramite ${data.method || 'DuckDuckGo 0 €'} per ${activeLead.name}: ${data.url}`);
        } else if (data.action === 'verified_existing') {
          setFeedback(`Sito esistente verificato (${data.url || activeLead.website_url}).`);
        } else {
          setFeedback(`Verifica DuckDuckGo completata per ${activeLead.name}: nessun sito web attivo rilevato.`);
        }
        await loadSalesLeads();
        onRefreshAll();
      } else {
        setFeedback(error || 'Errore verifica sito su DuckDuckGo');
      }
    } finally {
      setFindingWebsiteDdg(false);
    }
  };

  const handleCopyPhone = async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  const selectedFailedTotal =
    (deleteOutcomes.declined ? counts.declinedCount : 0) +
    (deleteOutcomes.no_answer ? counts.noAnswerCount : 0) +
    (deleteOutcomes.do_not_contact ? counts.doNotContactCount : 0);

  const handleDeleteFailedCalls = async () => {
    const outcomes = (['declined', 'no_answer', 'do_not_contact'] as const).filter(
      (key) => deleteOutcomes[key]
    );
    if (outcomes.length === 0) return;

    setDeletingFailed(true);
    setFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{
        ok?: boolean;
        deletedCount?: number;
        mode?: 'dismiss_to_side' | 'archive_business' | 'clear_call_record';
      }>('/api/sales-calls/delete-failed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcomes, mode: deleteFailedMode }),
      });

      if (ok && data?.ok) {
        const count = data.deletedCount || 0;
        setShowDeleteFailedModal(false);
        setConfirmSingleDeleteId('');
        setFeedback(
          count === 0
            ? 'Nessuna chiamata non riuscita trovata per i filtri selezionati.'
            : deleteFailedMode === 'dismiss_to_side'
              ? `Spostate ${count} aziende in "Scartati Sales" (accanto a Bozze) senza eliminarle.`
              : deleteFailedMode === 'archive_business'
                ? `Eliminate dalle Sales ${count} aziende con chiamate non riuscite (spostate in Lista Eliminate).`
                : `Azzerate ${count} registrazioni di chiamate non riuscite: i lead sono tornati in "Da chiamare".`
        );
        await loadSalesLeads();
        onRefreshAll();
      } else {
        setFeedback(error || 'Errore durante la rimozione delle chiamate non riuscite.');
      }
    } finally {
      setDeletingFailed(false);
    }
  };

  const handleDismissSingleLead = async (lead: SalesCallLeadItem) => {
    setDismissingSingleId(lead.id);
    setFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{
        ok?: boolean;
        dismissedCount?: number;
      }>('/api/sales-calls/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          business_id: lead.id,
          reason: dismissReason,
        }),
      });
      if (ok && data?.ok) {
        const nextLead = leads[resolvedIndex + 1] || leads[resolvedIndex - 1] || null;
        setConfirmSingleDeleteId('');
        setSelectedLeadId(nextLead ? nextLead.id : '');
        setFeedback(`"${lead.name}" spostata in "Scartati Sales" (non eliminata: la trovi accanto a Bozze).`);
        await loadSalesLeads();
        onRefreshAll();
      } else {
        setFeedback(error || 'Errore durante lo spostamento in Scartati Sales.');
      }
    } finally {
      setDismissingSingleId('');
    }
  };

  const handleDeleteSingleLead = async (lead: SalesCallLeadItem) => {
    setDeletingSingleId(lead.id);
    setFeedback('');
    try {
      const { ok, error } = await safeFetchJson<{ ok?: boolean }>(`/api/businesses/${lead.id}`, {
        method: 'DELETE',
      });
      if (ok) {
        const nextLead = leads[resolvedIndex + 1] || leads[resolvedIndex - 1] || null;
        setConfirmSingleDeleteId('');
        setSelectedLeadId(nextLead ? nextLead.id : '');
        setFeedback(`"${lead.name}" rimossa dalle Sales e spostata nella Lista Eliminate.`);
        await loadSalesLeads();
        onRefreshAll();
      } else {
        setFeedback(error || 'Errore durante l\'eliminazione della chiamata.');
      }
    } finally {
      setDeletingSingleId('');
    }
  };

  const filterButtons: Array<readonly [SalesCallFilter, string]> = [
    ['a_plus', `A+ Italia (${counts.aPlusCount})`],
    ['to_call', `Da chiamare (${counts.toCallCount})`],
    ['with_phone', `Con telefono (${counts.withPhone})`],
    ['gdpr_issues', `GDPR (${counts.gdprNonCompliantCount})`],
    ['with_notes', `Note (${counts.notesCount})`],
    ['called', `Chiamati (${counts.calledCount})`],
    ['callback', `Richiami (${counts.callbacksCount})`],
    ['failed', `Non riuscite (${counts.failedCount})`],
    ['all', 'Tutti A/A+'],
  ];

  const outerClass = fullScreen
    ? 'fixed inset-0 z-40 surface-ambient text-slate-900 dark:text-slate-100 flex flex-col overflow-hidden'
    : 'space-y-4';

  return (
    <div className={outerClass}>
      {/* Dedicated Top Sales Workstation Header */}
      <div
        className={
          fullScreen
            ? 'surface-header border-b theme-border px-3 sm:px-5 py-2.5 space-y-2.5 shrink-0'
            : 'surface-card theme-border border rounded-xl p-4 space-y-3'
        }
      >
        {/* Row 1: Title + Inline Metrics + Action Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg theme-accent-soft border flex items-center justify-center shrink-0">
                <Phone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold font-display text-slate-900 dark:text-slate-100 truncate">
                  Postazione Chiamata Sales · Italia
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span className="text-amber-700 dark:text-amber-300 font-semibold">
                    {counts.aPlusCount} A+ (&gt;95)
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{counts.toCallCount} da chiamare</span>
                  <span aria-hidden="true">·</span>
                  <span>{counts.withPhone} tel</span>
                  {counts.gdprNonCompliantCount > 0 && (
                    <>
                      <span aria-hidden="true" className="hidden sm:inline">·</span>
                      <span className="hidden sm:inline text-red-700 dark:text-red-300 font-semibold">
                        {counts.gdprNonCompliantCount} GDPR
                      </span>
                    </>
                  )}
                  <span aria-hidden="true" className="hidden md:inline">·</span>
                  <span className="hidden md:inline">{counts.calledCount} chiamati</span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {themePreference && activePhase && autoPhase && onChangeThemePreference && (
              <ThemeColorPicker
                preference={themePreference}
                activePhase={activePhase}
                autoPhase={autoPhase}
                onChangePreference={onChangeThemePreference}
              />
            )}

            {onOpenDismissed && (
              <button
                type="button"
                onClick={onOpenDismissed}
                title="Apri la categoria Scartati Sales accanto a Bozze"
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium surface-card border theme-border hover:bg-[var(--accent-soft)] rounded-lg shadow-sm transition-colors whitespace-nowrap shrink-0"
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">
                  Scartati ({counts.dismissedCount || 0})
                </span>
                <span className="sm:hidden">{counts.dismissedCount || 0}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowDeleteFailedModal(true)}
              disabled={deletingFailed || counts.failedCount === 0}
              title="Sposta o rimuovi le chiamate che non hanno funzionato (Non risponde, Non interessato, Bloccato GDPR)"
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium border border-red-300 dark:border-red-800/80 text-red-700 dark:text-red-300 bg-red-50/80 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 disabled:opacity-45 rounded-lg shadow-sm transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">
                Elimina non riuscite{counts.failedCount > 0 ? ` (${counts.failedCount})` : ''}
              </span>
              <span className="sm:hidden">
                Elimina{counts.failedCount > 0 ? ` (${counts.failedCount})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={handleBulkPrepareScripts}
              disabled={bulkGenerating || (filter === 'a_plus' ? counts.aPlusCount === 0 : counts.withPhone === 0)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium theme-accent-btn disabled:opacity-50 rounded-lg shadow-sm whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">
                {bulkGenerating
                  ? 'Preparazione...'
                  : filter === 'a_plus'
                    ? 'Prepara Copioni A+'
                    : 'Prepara Copioni'}
              </span>
              <span className="sm:hidden">{bulkGenerating ? '...' : 'Copioni'}</span>
            </button>

            {fullScreen && onExitFullScreen && (
              <button
                type="button"
                onClick={onExitFullScreen}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 text-xs font-semibold theme-accent-btn rounded-lg shadow-sm transition-colors whitespace-nowrap shrink-0"
              >
                <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                <span>Esci</span>
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Horizontal Scrollable Filter Strip (thumb-friendly on phone & tablet) */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <div className="inline-flex items-center gap-1 p-1 surface-subtle rounded-lg theme-border border text-xs">
            {filterButtons.map(([key, label]) => {
              const isActive = filter === key && !searchActive;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setFilter(key);
                    setMobilePane('list');
                  }}
                  className={`min-h-[34px] px-2.5 py-1 rounded-md transition-all whitespace-nowrap shrink-0 ${
                    isActive
                      ? key === 'a_plus'
                        ? 'theme-accent-btn font-semibold shadow-sm'
                        : 'theme-nav-active shadow-sm'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Master-Detail Split Grid */}
      <div
        className={
          fullScreen
            ? 'flex-1 min-h-0 p-2.5 sm:p-4 grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4 overflow-hidden'
            : 'grid grid-cols-1 md:grid-cols-12 gap-5'
        }
      >
        {/* LEFT COLUMN: Searchable Lead List */}
        <div
          className={`${
            mobilePane === 'list' ? 'flex' : 'hidden md:flex'
          } md:col-span-5 lg:col-span-4 flex-col surface-card theme-border border rounded-xl overflow-hidden ${
            fullScreen ? 'h-full min-h-0' : 'max-h-[720px]'
          }`}
        >
          {/* List Header & Instant Search */}
          <div className="px-3.5 py-3 border-b theme-border space-y-2.5 shrink-0">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Aziende Italiane ({leads.length})
              </span>
              <button
                type="button"
                onClick={loadSalesLeads}
                className="inline-flex items-center gap-1 min-h-[32px] px-2 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Aggiorna
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cerca azienda, città, telefono o nota..."
                aria-label="Cerca tra tutte le aziende Sales Italia"
                className="w-full min-h-[40px] pl-8 pr-8 py-1.5 text-xs surface-input theme-border border rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 theme-ring-focus"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Pulisci ricerca"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {debouncedQuery && (
              <div className="text-[11px] theme-accent-text flex items-center justify-between gap-2">
                <span>Ricerca su tutte le aziende Sales Italia</span>
                <span className="font-mono tabular-nums font-semibold">{leads.length} trovate</span>
              </div>
            )}
          </div>

          {/* Scrollable List Items */}
          {loading && leads.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Caricamento aziende italiane Cat. A e A+...
            </div>
          ) : leads.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <p>
                {debouncedQuery
                  ? `Nessuna azienda italiana Sales corrisponde a "${debouncedQuery}".`
                  : 'Nessun lead italiano di categoria A o A+ corrisponde a questo filtro.'}
              </p>
              <p className="text-[11px] text-slate-400">
                {debouncedQuery
                  ? 'Prova con un altro nome, città, numero di telefono o parola nelle note.'
                  : 'Prova a passare a "Tutti A/A+" o esegui Audit su aziende italiane.'}
              </p>
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800">
              {leads.map((lead) => {
                const isSelected = activeLead?.id === lead.id;
                return (
                  <button
                    key={lead.id}
                    type="button"
                    onClick={() => {
                      setFeedback('');
                      setSelectedLeadId(lead.id);
                      setMobilePane('console');
                    }}
                    className={`w-full text-left p-3.5 sm:p-4 transition-colors block cursor-pointer ${
                      isSelected
                        ? 'theme-nav-active ring-1 ring-inset ring-[var(--surface-border-strong)]'
                        : 'hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {lead.name}
                      </span>
                      <span
                        className={`font-mono tabular-nums text-[11px] shrink-0 font-bold ${
                          lead.is_a_plus
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'theme-accent-text'
                        }`}
                      >
                        {lead.is_a_plus ? `A+ · ${lead.lead_score}` : `Cat. A · ${lead.lead_score}`}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="truncate max-w-[130px]">{lead.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{lead.city}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {lead.phone || 'Telefono assente'}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between gap-2">
                      <span className="truncate">
                        {OUTCOME_LABELS[lead.call_outcome]}
                        {lead.call_date && (
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {' '}· {lead.call_date}
                          </span>
                        )}
                      </span>
                      <span className="font-mono tabular-nums shrink-0 font-medium text-slate-700 dark:text-slate-300">
                        {lead.price_min_eur.toLocaleString('it-IT')}–{lead.price_max_eur.toLocaleString('it-IT')} €
                      </span>
                    </div>

                    {Boolean(lead.website_url && lead.website_url.trim()) && (
                      <div className="text-[11px] mt-1 flex items-center justify-between gap-2">
                        <span
                          className={`truncate font-medium ${
                            lead.site_gdpr_status === 'non_compliant'
                              ? 'text-red-600 dark:text-red-400'
                              : lead.site_gdpr_status === 'partial'
                                ? 'text-amber-700 dark:text-amber-400'
                                : lead.site_gdpr_status === 'compliant'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {GDPR_STATUS_TEXT[lead.site_gdpr_status || 'unchecked']}
                        </span>
                        {lead.site_gdpr_compliance && (
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            GDPR {lead.site_gdpr_compliance.score}/100
                          </span>
                        )}
                      </div>
                    )}

                    {lead.reply_notes && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 truncate">
                        Nota: {lead.reply_notes}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Focused Call Console & Script Workspace */}
        <div
          className={`${
            mobilePane === 'console' ? 'flex' : 'hidden md:flex'
          } md:col-span-7 lg:col-span-8 flex-col surface-card theme-border border rounded-xl overflow-hidden ${
            fullScreen ? 'h-full min-h-0' : 'min-h-[620px]'
          }`}
        >
          {/* Console Top Navigation Strip (Phone Back + Lead Pager) */}
          <div className="px-3.5 sm:px-5 py-2.5 border-b theme-border surface-panel flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobilePane('list')}
                className="md:hidden inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 surface-card theme-border border rounded-lg whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                Lista
              </button>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                {activeLead
                  ? `Lead ${resolvedIndex + 1} di ${leads.length}`
                  : 'Nessun lead selezionato'}
              </span>
            </div>

            {leads.length > 1 && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={goPrevLead}
                  disabled={resolvedIndex <= 0}
                  aria-label="Lead precedente"
                  className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Prec.</span>
                </button>
                <button
                  type="button"
                  onClick={goNextLead}
                  disabled={resolvedIndex >= leads.length - 1}
                  aria-label="Lead successivo"
                  className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  <span className="hidden sm:inline">Succ.</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {!activeLead ? (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-xs text-slate-500">
              Seleziona un&apos;azienda italiana di categoria A o A+ dalla lista per aprire il copione e registrare la chiamata.
            </div>
          ) : (
            <>
              {/* Scrollable Console Body */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4">
                {feedback && (
                  <div className="p-3 text-xs theme-accent-soft border rounded-lg">
                    {feedback}
                  </div>
                )}

                {/* Reorganized Contact Header Card */}
                <div className="p-4 rounded-xl bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-bold text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                          {activeLead.is_a_plus
                            ? `Super Speciale A+ (${activeLead.lead_score}/100)`
                            : `Categoria ${activeLead.presence_category} (${activeLead.lead_score}/100)`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{activeLead.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {activeLead.city}
                          {activeLead.region ? `, ${activeLead.region}` : ''}
                        </span>
                      </div>
                      <h3 className="text-lg sm:text-xl font-bold font-display text-slate-900 dark:text-slate-100 truncate">
                        {activeLead.name}
                      </h3>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {activeLead.address || 'Indirizzo non specificato'} · Valore stimato:{' '}
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {activeLead.price_min_eur.toLocaleString('it-IT')}–
                          {activeLead.price_max_eur.toLocaleString('it-IT')} €
                        </span>
                      </div>
                    </div>

                    {/* Quick Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {activeLead.phone ? (
                        <>
                          <a
                            href={sanitizeTelHref(activeLead.phone)}
                            onClick={handleDialClick}
                            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 text-sm font-semibold theme-accent-btn rounded-lg shadow-sm whitespace-nowrap"
                          >
                            <Phone className="w-4 h-4 shrink-0" />
                            <span className="font-mono tabular-nums">Chiama {activeLead.phone}</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopyPhone(activeLead.phone)}
                            className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 text-xs font-medium surface-input theme-border border rounded-lg hover:bg-[var(--accent-soft)] whitespace-nowrap"
                          >
                            {copiedPhone ? (
                              <Check className="w-3.5 h-3.5 theme-accent-text" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedPhone ? 'Copiato' : 'Copia'}
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 rounded-lg">
                          Nessun telefono registrato
                        </span>
                      )}

                      <a
                        href={buildGoogleSearchUrl(activeLead.name, activeLead.city)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 text-xs font-medium surface-input theme-border border rounded-lg hover:bg-[var(--accent-soft)] whitespace-nowrap"
                      >
                        <Search className="w-3.5 h-3.5 shrink-0" />
                        <span>Google</span>
                        <ExternalLink className="w-3 h-3 shrink-0 text-slate-400" />
                      </a>

                      <button
                        type="button"
                        onClick={() => activeLead.business && onSelectBusiness?.(activeLead.business)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 text-xs font-medium theme-accent-outline border rounded-lg whitespace-nowrap"
                      >
                        <Database className="w-3.5 h-3.5 shrink-0" />
                        <span>Scheda</span>
                      </button>

                      <button
                        type="button"
                        disabled={dismissingSingleId === activeLead.id || deletingSingleId === activeLead.id}
                        onClick={() =>
                          setConfirmSingleDeleteId((prev) =>
                            prev === activeLead.id ? '' : activeLead.id
                          )
                        }
                        title="Sposta questo contatto in Scartati Sales (accanto a Bozze) senza eliminarlo davvero"
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 text-xs font-medium border border-amber-300 dark:border-amber-800/80 text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Archive className="w-3.5 h-3.5 shrink-0" />
                        <span>Sposta in Scartati</span>
                      </button>
                    </div>
                  </div>

                  {confirmSingleDeleteId === activeLead.id && (
                    <div className="pt-3 border-t border-amber-200/80 dark:border-amber-900/60 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-800 dark:text-slate-200 font-medium">
                          Sposta <strong>{activeLead.name}</strong> in <strong>Scartati Sales</strong> (non verrà eliminata: potrai ripristinarla quando vuoi dalla scheda accanto a Bozze).
                        </span>
                        <select
                          aria-label="Motivo spostamento in Scartati Sales"
                          value={dismissReason}
                          onChange={(e) => setDismissReason(e.target.value)}
                          className="px-2.5 py-1.5 text-xs surface-input theme-border border rounded-lg"
                        >
                          <option value="Chiamata andata male">Chiamata andata male</option>
                          <option value="Non interessato">Non interessato</option>
                          <option value="Non risponde">Non risponde</option>
                          <option value="Numero errato / non attivo">Numero errato / non attivo</option>
                          <option value="Da non ricontattare ora">Da non ricontattare ora</option>
                        </select>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={deletingSingleId === activeLead.id || dismissingSingleId === activeLead.id}
                          onClick={() => handleDeleteSingleLead(activeLead)}
                          className="text-[11px] text-red-700 dark:text-red-400 hover:underline disabled:opacity-50"
                        >
                          {deletingSingleId === activeLead.id
                            ? 'Eliminazione...'
                            : 'Oppure elimina in Lista Eliminate'}
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmSingleDeleteId('')}
                            disabled={dismissingSingleId === activeLead.id || deletingSingleId === activeLead.id}
                            className="min-h-[34px] px-3 py-1 text-xs font-medium border theme-border rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            Annulla
                          </button>
                          <button
                            type="button"
                            disabled={dismissingSingleId === activeLead.id || deletingSingleId === activeLead.id}
                            onClick={() => void handleDismissSingleLead(activeLead)}
                            className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 py-1 text-xs font-semibold theme-accent-btn disabled:opacity-50 rounded-lg whitespace-nowrap"
                          >
                            <Archive className="w-3.5 h-3.5 shrink-0" />
                            {dismissingSingleId === activeLead.id ? 'Spostamento...' : 'Sposta in Scartati'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Deck Sub-Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b theme-border">
                  <div className="inline-flex rounded-lg border theme-border overflow-hidden text-xs">
                    <button
                      type="button"
                      onClick={() => setDeckTab('script')}
                      className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                        deckTab === 'script'
                          ? 'theme-accent-btn'
                          : 'surface-input text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      <Phone className="w-3.5 h-3.5 shrink-0" />
                      Copione &amp; Esito
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeckTab('details')}
                      className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 font-medium border-l theme-border transition-colors whitespace-nowrap ${
                        deckTab === 'details'
                          ? 'theme-accent-btn'
                          : 'surface-input text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      <Database className="w-3.5 h-3.5 shrink-0" />
                      Scheda Database
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeckTab('tree')}
                      className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 font-medium border-l theme-border transition-colors whitespace-nowrap ${
                        deckTab === 'tree'
                          ? 'theme-accent-btn'
                          : 'surface-input text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      <GitFork className="w-3.5 h-3.5 shrink-0" />
                      Albero Categorie
                    </button>
                  </div>
                </div>

                {deckTab === 'tree' && activeLead.business ? (
                  <BusinessCategoryTree business={activeLead.business} />
                ) : deckTab === 'details' && activeLead.business ? (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Presenza Web</div>
                        <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                          {PRESENCE_LABELS[activeLead.business.presence_category].it}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Stato CRM &amp; Fonte</div>
                        <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                          {activeLead.business.crm_status} ·{' '}
                          <span className="font-mono">{activeLead.business.source}</span>
                        </div>
                      </div>
                      {(activeLead.call_date || activeLead.reply_notes) && (
                        <div className="sm:col-span-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-0.5">
                          <div className="text-slate-500 dark:text-slate-400">
                            Ultima chiamata registrata:{' '}
                            <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {activeLead.call_date || '—'}
                            </span>
                            {' · '}
                            <span className="text-slate-700 dark:text-slate-300">
                              {OUTCOME_LABELS[activeLead.call_outcome]}
                            </span>
                          </div>
                          {activeLead.reply_notes && (
                            <div className="text-slate-700 dark:text-slate-300">
                              Nota chiamata: {activeLead.reply_notes}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {Boolean(activeLead.website_url && activeLead.website_url.trim()) && (
                      <div className="p-3 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                            {activeLead.site_gdpr_status === 'compliant' ? (
                              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                            ) : (
                              <ShieldAlert
                                className={`w-4 h-4 shrink-0 ${
                                  activeLead.site_gdpr_status === 'non_compliant'
                                    ? 'text-red-600'
                                    : activeLead.site_gdpr_status === 'partial'
                                      ? 'text-amber-600'
                                      : 'text-slate-400'
                                }`}
                              />
                            )}
                            <span>Controllo GDPR Sito Web:</span>
                            <span
                              className={
                                activeLead.site_gdpr_status === 'non_compliant'
                                  ? 'text-red-600 dark:text-red-400'
                                  : activeLead.site_gdpr_status === 'partial'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : activeLead.site_gdpr_status === 'compliant'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {GDPR_STATUS_TEXT[activeLead.site_gdpr_status || 'unchecked']}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {activeLead.site_gdpr_compliance && (
                              <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                                {activeLead.site_gdpr_compliance.score}/100
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={handleRecheckGdpr}
                              disabled={checkingGdpr}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className={`w-3 h-3 ${checkingGdpr ? 'animate-spin' : ''}`} />
                              {checkingGdpr ? 'Verifica...' : 'Ricontrolla GDPR'}
                            </button>
                          </div>
                        </div>

                        {activeLead.site_gdpr_compliance && (
                          <>
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                              <div className="p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
                                <div className="text-slate-500 dark:text-slate-400">HTTPS</div>
                                <div
                                  className={`font-medium mt-0.5 ${
                                    activeLead.site_gdpr_compliance.isHttps
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-red-600 dark:text-red-400'
                                  }`}
                                >
                                  {activeLead.site_gdpr_compliance.isHttps ? 'Attivo' : 'Assente'}
                                </div>
                              </div>
                              <div className="p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
                                <div className="text-slate-500 dark:text-slate-400">Privacy Policy</div>
                                <div
                                  className={`font-medium mt-0.5 ${
                                    activeLead.site_gdpr_compliance.hasPrivacyPolicy
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-red-600 dark:text-red-400'
                                  }`}
                                >
                                  {activeLead.site_gdpr_compliance.hasPrivacyPolicy ? 'Presente' : 'Assente'}
                                </div>
                              </div>
                              <div className="p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
                                <div className="text-slate-500 dark:text-slate-400">Cookie Banner</div>
                                <div
                                  className={`font-medium mt-0.5 truncate ${
                                    activeLead.site_gdpr_compliance.hasCookieBanner
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : activeLead.site_gdpr_compliance.hasCookiePolicy
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-red-600 dark:text-red-400'
                                  }`}
                                >
                                  {activeLead.site_gdpr_compliance.hasCookieBanner
                                    ? activeLead.site_gdpr_compliance.cmpVendor || 'Presente'
                                    : activeLead.site_gdpr_compliance.hasCookiePolicy
                                      ? 'Solo link'
                                      : 'Assente'}
                                </div>
                              </div>
                              <div className="p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
                                <div className="text-slate-500 dark:text-slate-400">P.IVA / Titolare</div>
                                <div
                                  className={`font-medium mt-0.5 ${
                                    activeLead.site_gdpr_compliance.hasVatOrLegalNotice
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {activeLead.site_gdpr_compliance.hasVatOrLegalNotice ? 'Presente' : 'Assente'}
                                </div>
                              </div>
                              <div className="p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded">
                                <div className="text-slate-500 dark:text-slate-400">Consenso Moduli</div>
                                <div
                                  className={`font-medium mt-0.5 ${
                                    activeLead.site_gdpr_compliance.hasFormPrivacyConsent === false
                                      ? 'text-red-600 dark:text-red-400'
                                      : activeLead.site_gdpr_compliance.hasFormPrivacyConsent === true
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {activeLead.site_gdpr_compliance.hasFormPrivacyConsent === null
                                    ? 'Nessun modulo'
                                    : activeLead.site_gdpr_compliance.hasFormPrivacyConsent
                                      ? 'Conforme'
                                      : 'Mancante'}
                                </div>
                              </div>
                            </div>
                            {activeLead.site_gdpr_compliance.missingItems.length > 0 && (
                              <ul className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                                {activeLead.site_gdpr_compliance.missingItems.map((item, idx) => (
                                  <li key={idx} className="flex items-start gap-1.5">
                                    <span className="text-red-600 dark:text-red-400" aria-hidden="true">
                                      •
                                    </span>
                                    <span>{item}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {activeLead.business.score_breakdown && (
                      <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Valutazione Sito: {activeLead.business.score_breakdown.classification}
                          </span>
                          <span className="font-mono tabular-nums font-semibold">
                            {activeLead.business.score_breakdown.total}/100
                          </span>
                        </div>
                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                          {[
                            { label: 'Design', val: activeLead.business.score_breakdown.design, max: 20 },
                            { label: 'UX', val: activeLead.business.score_breakdown.ux, max: 20 },
                            { label: 'Mobile', val: activeLead.business.score_breakdown.mobile, max: 20 },
                            { label: 'Velocità', val: activeLead.business.score_breakdown.performance, max: 15 },
                            { label: 'Funzioni', val: activeLead.business.score_breakdown.features, max: 15 },
                            { label: 'SEO/Sec', val: activeLead.business.score_breakdown.seoSecurity, max: 10 },
                          ].map((m) => (
                            <div
                              key={m.label}
                              className="p-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-md"
                            >
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">{m.label}</div>
                              <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                                {m.val}/{m.max}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          Servizio Consigliato: {activeLead.recommended_service}
                        </span>
                        <span className="font-mono tabular-nums font-semibold theme-accent-text">
                          {activeLead.price_min_eur.toLocaleString('it-IT')}–
                          {activeLead.price_max_eur.toLocaleString('it-IT')} €
                        </span>
                      </div>
                      {activeLead.business.ai_summary && (
                        <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                          {activeLead.business.ai_summary}
                        </p>
                      )}
                      {activeLead.issues.length > 0 && (
                        <ul className="space-y-1 pt-1">
                          {activeLead.issues.map((issue, idx) => (
                            <li key={idx} className="flex items-start gap-2 text-slate-600 dark:text-slate-300">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                              <span>{issue}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {activeLead.opportunities.length > 0 && (
                        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                          {activeLead.opportunities.map((opp, idx) => (
                            <li key={idx} className="flex items-start gap-1.5 text-slate-700 dark:text-slate-300">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                              <span>{opp}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-400">
                        {activeLead.website_url && (
                          <a
                            href={activeLead.website_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 theme-accent-text hover:underline"
                          >
                            <Globe className="w-3.5 h-3.5" />
                            {activeLead.website_url}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <span>Email: {activeLead.email || 'Non rilevata'}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectBusiness?.(activeLead.business)}
                        className="px-3.5 py-2 font-medium theme-accent-btn rounded-lg whitespace-nowrap"
                      >
                        Modifica &amp; Analizza nel Drawer
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Compact DuckDuckGo Check Banner when Italian Sales lead has no website yet */}
                    {!Boolean(activeLead.website_url && activeLead.website_url.trim()) && (
                      <div className="px-3.5 py-2.5 surface-subtle theme-border border rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-600 dark:text-slate-300">
                          Nessun sito registrato: controlla gratis su DuckDuckGo prima di chiamare.
                        </span>
                        <button
                          type="button"
                          onClick={handleFindWebsiteDdg}
                          disabled={findingWebsiteDdg}
                          className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 text-[11px] font-medium theme-accent-soft border rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {findingWebsiteDdg ? (
                            <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <Search className="w-3 h-3 shrink-0" />
                          )}
                          {findingWebsiteDdg ? 'Ricerca DuckDuckGo...' : 'Verifica sito (DuckDuckGo 0 €)'}
                        </button>
                      </div>
                    )}

                    {/* Compact GDPR Sito Banner strictly when Italian Sales lead has a website */}
                    {Boolean(activeLead.website_url && activeLead.website_url.trim()) && (
                      <div className="p-3 bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {activeLead.site_gdpr_status === 'compliant' ? (
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            ) : (
                              <ShieldAlert
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  activeLead.site_gdpr_status === 'non_compliant'
                                    ? 'text-red-600'
                                    : activeLead.site_gdpr_status === 'partial'
                                      ? 'text-amber-600'
                                      : 'text-slate-400'
                                }`}
                              />
                            )}
                            <span className="font-medium text-slate-800 dark:text-slate-200">GDPR Sito:</span>
                            <span
                              className={`font-semibold ${
                                activeLead.site_gdpr_status === 'non_compliant'
                                  ? 'text-red-600 dark:text-red-400'
                                  : activeLead.site_gdpr_status === 'partial'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : activeLead.site_gdpr_status === 'compliant'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {GDPR_STATUS_TEXT[activeLead.site_gdpr_status || 'unchecked']}
                            </span>
                            {activeLead.site_gdpr_compliance && (
                              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                · {activeLead.site_gdpr_compliance.score}/100
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <a
                              href={activeLead.website_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] theme-accent-text hover:underline truncate max-w-[180px]"
                            >
                              <Globe className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                {activeLead.business?.domain || activeLead.website_url}
                              </span>
                            </a>
                            <button
                              type="button"
                              onClick={handleRecheckGdpr}
                              disabled={checkingGdpr}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border theme-border rounded hover:bg-[var(--accent-soft)] disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className={`w-3 h-3 ${checkingGdpr ? 'animate-spin' : ''}`} />
                              {checkingGdpr ? 'Verifica...' : 'Ricontrolla'}
                            </button>
                          </div>
                        </div>
                        {activeLead.site_gdpr_compliance &&
                          activeLead.site_gdpr_compliance.missingItems.length > 0 && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-300">
                              Criticità rilevate: {activeLead.site_gdpr_compliance.missingItems.join(' · ')}
                            </div>
                          )}
                      </div>
                    )}

                    {/* Script Editor */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Copione Chiamata Sales Personalizzato (Italiano · 0 €)
                        </label>
                        <button
                          type="button"
                          onClick={handleRegenerateScript}
                          disabled={generatingScript}
                          className="inline-flex items-center gap-1 text-xs theme-accent-text hover:underline disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${generatingScript ? 'animate-spin' : ''}`} />
                          Rigenera copione
                        </button>
                      </div>

                      <input
                        type="text"
                        value={scriptSubject}
                        onChange={(e) => setScriptSubject(e.target.value)}
                        className="w-full min-h-[38px] px-3 py-1.5 text-xs font-medium surface-input theme-border border rounded-lg theme-ring-focus"
                      />

                      <textarea
                        rows={fullScreen ? 10 : 11}
                        value={scriptBody}
                        onChange={(e) => setScriptBody(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-xs leading-relaxed surface-input theme-border border rounded-lg theme-ring-focus"
                      />
                    </div>

                    {/* Call Date, Callback Date, Personal Notes & Outcome Controls */}
                    <div className="space-y-3 pt-3 border-t border-slate-200/80 dark:border-slate-800">
                      {activeLead.call_date ? (
                        <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-2">
                          <span className="font-medium text-emerald-700 dark:text-emerald-400">
                            Chiamata salvata
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Data:{' '}
                            <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                              {activeLead.call_date}
                            </span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Esito: {OUTCOME_LABELS[activeLead.call_outcome]}</span>
                          {activeLead.follow_up_date && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Richiamo:{' '}
                                <span className="font-mono tabular-nums">{activeLead.follow_up_date}</span>
                              </span>
                            </>
                          )}
                        </div>
                      ) : activeLead.reply_notes ? (
                        <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-2">
                          <span className="font-medium text-blue-700 dark:text-blue-400">
                            Nota salvata (non ancora chiamato)
                          </span>
                          {activeLead.follow_up_date && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Promemoria:{' '}
                                <span className="font-mono tabular-nums">{activeLead.follow_up_date}</span>
                              </span>
                            </>
                          )}
                        </div>
                      ) : null}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Data chiamata
                          </label>
                          <input
                            type="date"
                            value={callDate}
                            onChange={(e) => setCallDate(e.target.value)}
                            className="w-full min-h-[40px] px-3 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Data eventuale richiamo (opzionale)
                          </label>
                          <input
                            type="date"
                            value={followUpDate}
                            onChange={(e) => setFollowUpDate(e.target.value)}
                            className="w-full min-h-[40px] px-3 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Nota su questo contatto / chiamata
                        </label>
                        <textarea
                          rows={2}
                          value={callNotes}
                          onChange={(e) => setCallNotes(e.target.value)}
                          placeholder="Es. Parlato con il titolare Marco, interessato a preventivo sito + prenotazioni online..."
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
                          Salva solo nota oppure registra chiamata ed esito nel CRM:
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={savingNote || savingOutcome}
                            onClick={handleSaveNoteOnly}
                            className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <StickyNote className="w-3.5 h-3.5 shrink-0" />
                            {savingNote ? 'Salvataggio nota...' : 'Salva Nota'}
                          </button>
                          <button
                            type="button"
                            disabled={savingOutcome || savingNote}
                            onClick={handleSaveCalledLead}
                            className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 text-xs font-semibold theme-accent-btn disabled:opacity-50 rounded-lg shadow-sm whitespace-nowrap shrink-0"
                          >
                            <Save className="w-3.5 h-3.5 shrink-0" />
                            {savingOutcome ? 'Salvataggio...' : 'Salva Chiamato'}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={savingOutcome || savingNote}
                          onClick={() => handleRecordOutcome('pending')}
                          className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                            activeLead.call_outcome === 'pending'
                              ? 'theme-nav-active theme-border-strong'
                              : 'theme-border text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                        >
                          <PhoneOutgoing className="w-3.5 h-3.5 shrink-0" />
                          Da chiamare
                        </button>
                        <button
                          type="button"
                          disabled={savingOutcome}
                          onClick={() => handleRecordOutcome('no_answer')}
                          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-medium border theme-border rounded-lg hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap shrink-0"
                        >
                          <PhoneOff className="w-3.5 h-3.5" />
                          Non risponde
                        </button>
                        <button
                          type="button"
                          disabled={savingOutcome}
                          onClick={() => handleRecordOutcome('callback')}
                          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-medium border theme-accent-outline rounded-lg whitespace-nowrap shrink-0"
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          Richiamare
                        </button>
                        <button
                          type="button"
                          disabled={savingOutcome}
                          onClick={() => handleRecordOutcome('interested')}
                          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-semibold theme-accent-soft border rounded-lg shadow-sm whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Interessato / Appuntamento
                        </button>
                        <button
                          type="button"
                          disabled={savingOutcome}
                          onClick={() => handleRecordOutcome('declined')}
                          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-medium border theme-border text-slate-600 dark:text-slate-300 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap shrink-0"
                        >
                          <ThumbsDown className="w-3.5 h-3.5" />
                          Non interessato
                        </button>
                        <button
                          type="button"
                          disabled={savingOutcome}
                          onClick={() => handleRecordOutcome('do_not_contact')}
                          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-medium border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap shrink-0"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Da non ricontattare (GDPR)
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Sticky Phone Quick-Action Footer when viewing Console on mobile */}
              <div className="md:hidden surface-header border-t theme-border px-3 py-2 pb-safe flex items-center justify-between gap-2 shrink-0">
                {activeLead.phone ? (
                  <a
                    href={sanitizeTelHref(activeLead.phone)}
                    onClick={handleDialClick}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 text-xs font-semibold theme-accent-btn rounded-lg whitespace-nowrap"
                  >
                    <Phone className="w-4 h-4 shrink-0" />
                    <span className="font-mono tabular-nums truncate">Chiama</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => activeLead.business && onSelectBusiness?.(activeLead.business)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 text-xs font-medium border theme-border rounded-lg whitespace-nowrap"
                  >
                    <Database className="w-3.5 h-3.5 shrink-0" />
                    Apri Scheda
                  </button>
                )}

                <button
                  type="button"
                  disabled={savingOutcome}
                  onClick={() => handleRecordOutcome('interested')}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 text-xs font-semibold theme-accent-soft border rounded-lg whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  Interessato
                </button>

                <button
                  type="button"
                  disabled={savingOutcome || savingNote}
                  onClick={handleSaveCalledLead}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 text-xs font-semibold theme-accent-outline border rounded-lg whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5 shrink-0" />
                  Salva
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {showDeleteFailedModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-failed-calls-title"
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="surface-card theme-border border rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-red-100 dark:bg-red-950/60 border border-red-200 dark:border-red-800 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="delete-failed-calls-title"
                    className="text-sm font-bold font-display text-slate-900 dark:text-slate-100"
                  >
                    Elimina chiamate non riuscite
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Scegli quali esiti negativi rimuovere dalle Sales Italia.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDeleteFailedModal(false)}
                aria-label="Chiudi"
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Esiti da includere:
              </div>
              {(
                [
                  {
                    key: 'declined' as const,
                    label: 'Non interessato',
                    count: counts.declinedCount,
                  },
                  {
                    key: 'no_answer' as const,
                    label: 'Non risponde',
                    count: counts.noAnswerCount,
                  },
                  {
                    key: 'do_not_contact' as const,
                    label: 'Bloccato GDPR / Da non ricontattare',
                    count: counts.doNotContactCount,
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-3 p-2.5 rounded-lg border theme-border surface-subtle cursor-pointer text-xs"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={deleteOutcomes[item.key]}
                      onChange={(e) =>
                        setDeleteOutcomes((prev) => ({
                          ...prev,
                          [item.key]: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 dark:border-slate-700"
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                      {item.label}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                    {item.count}
                  </span>
                </label>
              ))}
            </div>

            <div className="space-y-2 pt-1 border-t theme-border">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Azione sui contatti selezionati:
              </div>
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg border theme-border surface-subtle cursor-pointer text-xs">
                <input
                  type="radio"
                  name="delete-failed-mode"
                  checked={deleteFailedMode === 'dismiss_to_side'}
                  onChange={() => setDeleteFailedMode('dismiss_to_side')}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                    Sposta in Scartati Sales (consigliato · non elimina)
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Toglie i contatti dalle Sales e li sposta nella categoria accanto a Bozze, ripristinabili in qualsiasi momento.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg border theme-border surface-subtle cursor-pointer text-xs">
                <input
                  type="radio"
                  name="delete-failed-mode"
                  checked={deleteFailedMode === 'archive_business'}
                  onChange={() => setDeleteFailedMode('archive_business')}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                    Rimuovi aziende dalle Sales (Lista Eliminate)
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Toglie subito i contatti falliti dalle Sales e li archivia in Database → Eliminate.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg border theme-border surface-subtle cursor-pointer text-xs">
                <input
                  type="radio"
                  name="delete-failed-mode"
                  checked={deleteFailedMode === 'clear_call_record'}
                  onChange={() => setDeleteFailedMode('clear_call_record')}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                    Cancella solo lo storico chiamata
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Mantiene le aziende in archivio e le riporta nello stato &quot;Da chiamare&quot;.
                  </span>
                </span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t theme-border">
              <button
                type="button"
                onClick={() => setShowDeleteFailedModal(false)}
                disabled={deletingFailed}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium border theme-border rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={handleDeleteFailedCalls}
                disabled={deletingFailed || selectedFailedTotal === 0}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-lg shadow-sm whitespace-nowrap disabled:opacity-50 ${
                  deleteFailedMode === 'dismiss_to_side'
                    ? 'theme-accent-btn'
                    : 'bg-red-600 hover:bg-red-700 text-white'
                }`}
              >
                {deleteFailedMode === 'dismiss_to_side' ? (
                  <Archive className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                )}
                {deletingFailed
                  ? 'Elaborazione...'
                  : deleteFailedMode === 'dismiss_to_side'
                    ? `Sposta in Scartati (${selectedFailedTotal})`
                    : `Elimina (${selectedFailedTotal})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
