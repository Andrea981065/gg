import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Database,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { BusinessRecord, SalesCallOutcome, SalesDismissedLeadItem } from '../types';
import { safeFetchJson } from '../utils/safeFetch';

interface SalesDismissedPanelProps {
  refreshSignal?: number;
  onSelectBusiness?: (b: BusinessRecord) => void;
  onCountChange?: (count: number) => void;
  onOpenSales?: () => void;
  onRefreshAll: () => void;
}

const OUTCOME_LABELS: Record<SalesCallOutcome, string> = {
  pending: 'Da chiamare',
  called: 'Chiamato',
  no_answer: 'Non risponde',
  callback: 'Richiamare',
  interested: 'Interessato',
  declined: 'Non interessato',
  do_not_contact: 'Bloccato GDPR',
};

function sanitizeTelHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

export const SalesDismissedPanel: React.FC<SalesDismissedPanelProps> = ({
  refreshSignal = 0,
  onSelectBusiness,
  onCountChange,
  onOpenSales,
  onRefreshAll,
}) => {
  const [leads, setLeads] = useState<SalesDismissedLeadItem[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [restoringAll, setRestoringAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadDismissed = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (debouncedQuery) qs.set('q', debouncedQuery);
      const { ok, data } = await safeFetchJson<{
        leads?: SalesDismissedLeadItem[];
        count?: number;
      }>(`/api/sales-calls/dismissed${qs.toString() ? `?${qs.toString()}` : ''}`);
      if (ok && data) {
        setLeads(data.leads || []);
        const nextCount = Number(data.count || 0);
        setTotalCount(nextCount);
        onCountChange?.(nextCount);
      }
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, onCountChange]);

  useEffect(() => {
    void loadDismissed();
  }, [loadDismissed, refreshSignal]);

  const handleRestoreOne = async (lead: SalesDismissedLeadItem) => {
    setBusyId(lead.id);
    setFeedback(null);
    try {
      const { ok, data, error } = await safeFetchJson<{
        ok?: boolean;
        dismissedCount?: number;
      }>('/api/sales-calls/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ business_id: lead.id }),
      });
      if (ok && data?.ok) {
        setLeads((prev) => prev.filter((item) => item.id !== lead.id));
        const nextCount = Number(data.dismissedCount ?? Math.max(0, totalCount - 1));
        setTotalCount(nextCount);
        onCountChange?.(nextCount);
        setFeedback({
          ok: true,
          text: `"${lead.name}" ripristinata in Chiamata Sales con tutte le note e lo storico intatti.`,
        });
        onRefreshAll();
      } else {
        setFeedback({ ok: false, text: error || 'Impossibile ripristinare il contatto.' });
      }
    } finally {
      setBusyId('');
    }
  };

  const handleRestoreAllVisible = async () => {
    if (leads.length === 0 || restoringAll) return;
    setRestoringAll(true);
    setFeedback(null);
    try {
      const { ok, data, error } = await safeFetchJson<{
        ok?: boolean;
        restoredCount?: number;
        dismissedCount?: number;
      }>('/api/sales-calls/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ business_ids: leads.map((l) => l.id) }),
      });
      if (ok && data?.ok) {
        setFeedback({
          ok: true,
          text: `Ripristinati ${data.restoredCount || 0} contatti nella lista attiva di Chiamata Sales.`,
        });
        await loadDismissed();
        onRefreshAll();
      } else {
        setFeedback({ ok: false, text: error || 'Impossibile ripristinare i contatti.' });
      }
    } finally {
      setRestoringAll(false);
    }
  };

  const handlePermanentDelete = async (lead: SalesDismissedLeadItem) => {
    setBusyId(lead.id);
    setFeedback(null);
    try {
      const { ok, error } = await safeFetchJson<{ ok?: boolean }>(`/api/businesses/${lead.id}`, {
        method: 'DELETE',
      });
      if (ok) {
        setConfirmDeleteId('');
        setFeedback({
          ok: true,
          text: `"${lead.name}" rimossa definitivamente dalle Sales e archiviata in Database → Eliminate.`,
        });
        await loadDismissed();
        onRefreshAll();
      } else {
        setFeedback({ ok: false, text: error || 'Errore durante l’eliminazione.' });
      }
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="space-y-4">
      <div className="surface-card theme-border border rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg theme-accent-soft border flex items-center justify-center shrink-0">
              <Archive className="w-4 h-4" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold font-display text-slate-900 dark:text-slate-100">
                  Scartati Sales
                </h3>
                <span className="font-mono tabular-nums text-xs font-semibold theme-accent-text">
                  {totalCount.toLocaleString('it-IT')} contatti salvati
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                I contatti spostati da Sales non vengono eliminati: restano qui con tutte le note, il telefono e lo storico
                chiamate, pronti per essere ripristinati quando vuoi.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadDismissed()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium surface-input theme-border border rounded-lg hover:bg-[var(--accent-soft)] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Aggiorna
            </button>

            {leads.length > 1 && (
              <button
                type="button"
                disabled={restoringAll}
                onClick={() => void handleRestoreAllVisible()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium theme-accent-soft border rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {restoringAll ? 'Ripristino...' : `Ripristina tutti (${leads.length})`}
              </button>
            )}

            {onOpenSales && (
              <button
                type="button"
                onClick={onOpenSales}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-semibold theme-accent-btn rounded-lg whitespace-nowrap"
              >
                <Phone className="w-3.5 h-3.5" />
                Torna a Sales
              </button>
            )}
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cerca azienda, città, telefono, motivo dello scarto o nota..."
            aria-label="Cerca tra i contatti scartati Sales"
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

        {feedback && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs ${
              feedback.ok
                ? 'theme-accent-soft'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      <div className="surface-card theme-border border rounded-xl overflow-hidden">
        {loading && leads.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Caricamento contatti spostati da Sales...
          </div>
        ) : leads.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-xs text-slate-500">
            <p className="font-medium text-slate-700 dark:text-slate-300">
              {debouncedQuery
                ? `Nessun contatto scartato corrisponde a "${debouncedQuery}".`
                : 'Nessun contatto spostato in Scartati Sales.'}
            </p>
            <p className="text-[11px] text-slate-400">
              Quando una chiamata Sales va male, usa il tasto &quot;Sposta in Scartati&quot;: il contatto verrà conservato qui senza essere eliminato davvero.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
            {leads.map((lead) => {
              const isBusy = busyId === lead.id;
              const isConfirmDelete = confirmDeleteId === lead.id;
              return (
                <div
                  key={lead.id}
                  className="p-4 sm:p-5 space-y-2.5 hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                          {lead.name}
                        </span>
                        <span
                          className={`font-mono tabular-nums text-[11px] font-bold ${
                            lead.is_a_plus ? 'text-amber-600 dark:text-amber-400' : 'theme-accent-text'
                          }`}
                        >
                          {lead.is_a_plus ? `A+ · ${lead.lead_score}` : `Cat. ${lead.presence_category} · ${lead.lead_score}`}
                        </span>
                        {lead.sales_dismissed_at && (
                          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                            · Spostato il {lead.sales_dismissed_at.slice(0, 10)}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                        <span>{lead.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {lead.city}
                          {lead.region ? `, ${lead.region}` : ''}
                        </span>
                        {lead.phone && (
                          <>
                            <span aria-hidden="true">·</span>
                            <a
                              href={sanitizeTelHref(lead.phone)}
                              className="font-mono tabular-nums text-slate-800 dark:text-slate-200 hover:underline"
                            >
                              {lead.phone}
                            </a>
                          </>
                        )}
                        {lead.email && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[11px] truncate max-w-[220px]">{lead.email}</span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                        {lead.sales_dismissed_reason && (
                          <span className="font-medium text-amber-800 dark:text-amber-300">
                            Motivo: {lead.sales_dismissed_reason}
                          </span>
                        )}
                        <span className="text-slate-500 dark:text-slate-400">
                          Esito precedente: {OUTCOME_LABELS[lead.call_outcome]}
                          {lead.call_date ? ` (${lead.call_date})` : ''}
                        </span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          Valore: {lead.price_min_eur.toLocaleString('it-IT')}–{lead.price_max_eur.toLocaleString('it-IT')} €
                        </span>
                      </div>

                      {lead.reply_notes && (
                        <div className="text-xs text-slate-700 dark:text-slate-300 surface-subtle theme-border border rounded-lg px-3 py-1.5">
                          Nota chiamata: {lead.reply_notes}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRestoreOne(lead)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-semibold theme-accent-btn disabled:opacity-50 rounded-lg whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        {isBusy ? 'Ripristino...' : 'Ripristina in Sales'}
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectBusiness?.(lead.business)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium theme-accent-outline border rounded-lg whitespace-nowrap"
                      >
                        <Database className="w-3.5 h-3.5 shrink-0" />
                        Scheda
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId((prev) => (prev === lead.id ? '' : lead.id))}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium border border-red-300 dark:border-red-800/80 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 rounded-lg whitespace-nowrap"
                        title="Elimina definitivamente spostando nella Lista Eliminate"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden sm:inline">Elimina davvero</span>
                      </button>
                    </div>
                  </div>

                  {isConfirmDelete && (
                    <div className="pt-2.5 border-t border-red-200/80 dark:border-red-900/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-red-700 dark:text-red-300 font-medium">
                        Confermi l&apos;eliminazione definitiva di <strong>{lead.name}</strong> (verrà archiviata in Database → Eliminate)?
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId('')}
                          disabled={isBusy}
                          className="min-h-[34px] px-3 py-1 text-xs font-medium border theme-border rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          Annulla
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePermanentDelete(lead)}
                          className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white rounded-lg whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          {isBusy ? 'Eliminazione...' : 'Conferma elimina'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
