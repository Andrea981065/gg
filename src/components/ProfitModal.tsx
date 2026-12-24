import React, { useEffect, useState } from 'react';
import { CheckCircle2, History, Minus, Plus, Target, TrendingUp, X } from 'lucide-react';
import type { ProfitStateResponse } from '../types';
import { formatEur } from '../utils/timeTheme';

interface ProfitModalProps {
  open: boolean;
  profitState: ProfitStateResponse;
  onClose: () => void;
  onSave: (payload: { amountEur: number; goalEur: number; note?: string }) => Promise<{ ok: boolean; error?: string }>;
}

export const ProfitModal: React.FC<ProfitModalProps> = ({
  open,
  profitState,
  onClose,
  onSave,
}) => {
  const [amountInput, setAmountInput] = useState(String(profitState.amountEur));
  const [goalInput, setGoalInput] = useState(String(profitState.goalEur));
  const [noteInput, setNoteInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setAmountInput(String(profitState.amountEur));
    setGoalInput(String(profitState.goalEur));
    setNoteInput('');
    setError('');
    setSavedMsg('');
  }, [open, profitState.amountEur, profitState.goalEur]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const parsedAmount = Number(amountInput.replace(',', '.'));
  const parsedGoal = Number(goalInput.replace(',', '.'));
  const liveAmount = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : profitState.amountEur;
  const liveGoal = Number.isFinite(parsedGoal) && parsedGoal >= 1 ? parsedGoal : profitState.goalEur;

  const livePct = liveGoal > 0 ? Math.min(100, Math.max(0, Math.round((liveAmount / liveGoal) * 1000) / 10)) : 0;
  const liveRemaining = Math.max(0, Math.round((liveGoal - liveAmount) * 100) / 100);
  const goalReached = liveAmount >= liveGoal;

  // SVG Circular Gauge Geometry
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (livePct / 100) * circumference;

  const adjustAmount = (delta: number) => {
    const base = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : profitState.amountEur;
    const next = Math.max(0, Math.round((base + delta) * 100) / 100);
    setAmountInput(String(next));
    setSavedMsg('');
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedMsg('');

    if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || parsedAmount > 1_000_000_000) {
      setError('Inserisci un importo di profitto valido (maggiore o uguale a 0 €).');
      return;
    }
    if (!Number.isFinite(parsedGoal) || parsedGoal < 1 || parsedGoal > 1_000_000_000) {
      setError('Inserisci un obiettivo di guadagno valido (almeno 1 €).');
      return;
    }

    setSaving(true);
    try {
      const res = await onSave({
        amountEur: Math.round(parsedAmount * 100) / 100,
        goalEur: Math.round(parsedGoal * 100) / 100,
        note: noteInput.trim(),
      });
      if (res.ok) {
        setNoteInput('');
        setSavedMsg('Profitto e obiettivo salvati su database.');
      } else {
        setError(res.error || 'Impossibile salvare il profitto.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-sm sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="profit-modal-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl max-h-[92vh] sm:max-h-[88vh] flex flex-col surface-card theme-border border rounded-t-2xl sm:rounded-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 surface-header border-b theme-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl theme-accent-soft border flex items-center justify-center shrink-0">
              <TrendingUp className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="profit-modal-title"
                className="text-base font-bold font-display text-slate-900 dark:text-slate-100 truncate"
              >
                Profitto &amp; Obiettivo di Guadagno
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                Modifica il profitto realizzato e segui il traguardo su database locale
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi finestra profitto"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Circle Gauge (Cerchio) + Linear Progress Bar (Barra) */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center p-4 rounded-xl surface-subtle theme-border border">
            {/* Circular Progress Ring (Cerchio) */}
            <div className="sm:col-span-5 flex flex-col items-center justify-center">
              <div className="relative w-36 h-36 flex items-center justify-center">
                <svg className="w-36 h-36 -rotate-90" viewBox="0 0 140 140" aria-hidden="true">
                  <defs>
                    <linearGradient id="profitRingGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="var(--accent-primary)" />
                      <stop offset="100%" stopColor="var(--accent-secondary)" />
                    </linearGradient>
                  </defs>
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="12"
                    className="text-slate-200 dark:text-slate-800"
                  />
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke="url(#profitRingGradient)"
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                    style={{ transition: 'stroke-dashoffset 400ms ease' }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
                  <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {livePct.toLocaleString('it-IT', { maximumFractionDigits: 1 })}%
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    dell&apos;obiettivo
                  </span>
                </div>
              </div>
            </div>

            {/* Linear Progress Bar (Barra) + Summary Numbers */}
            <div className="sm:col-span-7 space-y-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Profitto attuale
                  </div>
                  <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums theme-accent-text">
                    {formatEur(liveAmount)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                    <Target className="w-3 h-3" />
                    <span>Obiettivo totale</span>
                  </div>
                  <div className="text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatEur(liveGoal)}
                  </div>
                </div>
              </div>

              {/* Barra Obiettivo */}
              <div className="space-y-1.5">
                <div className="w-full h-3.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden relative shadow-inner">
                  <div
                    className="h-full rounded-full transition-all duration-400 ease-out"
                    style={{
                      width: `${Math.max(liveAmount > 0 ? 3 : 0, livePct)}%`,
                      background: 'linear-gradient(90deg, var(--accent-primary) 0%, var(--accent-secondary) 100%)',
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                  <span>0 €</span>
                  <span>25%</span>
                  <span>50%</span>
                  <span>75%</span>
                  <span>{formatEur(liveGoal)}</span>
                </div>
              </div>

              <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                {goalReached ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Obiettivo raggiunto! (+{formatEur(liveAmount - liveGoal)})
                  </span>
                ) : (
                  <span className="text-slate-600 dark:text-slate-300">
                    Mancano{' '}
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatEur(liveRemaining)}
                    </span>{' '}
                    al traguardo
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Edit Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="profit-amount-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Modifica Profitto (€)
                </label>
                <input
                  id="profit-amount-input"
                  type="number"
                  step="0.01"
                  min={0}
                  max={1000000000}
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setSavedMsg('');
                    setError('');
                  }}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono tabular-nums surface-input theme-border border rounded-lg theme-ring-focus"
                />
              </div>

              <div>
                <label
                  htmlFor="profit-goal-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Obiettivo di Guadagno Totale (€)
                </label>
                <input
                  id="profit-goal-input"
                  type="number"
                  step="1"
                  min={1}
                  max={1000000000}
                  value={goalInput}
                  onChange={(e) => {
                    setGoalInput(e.target.value);
                    setSavedMsg('');
                    setError('');
                  }}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono tabular-nums surface-input theme-border border rounded-lg theme-ring-focus"
                />
              </div>
            </div>

            {/* Quick Delta Adjustments */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                Variazione rapida:
              </span>
              {[250, 500, 1000, 2500].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => adjustAmount(val)}
                  className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums font-medium theme-accent-soft border rounded-lg whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3 h-3 shrink-0" />
                  {val.toLocaleString('it-IT')} €
                </button>
              ))}
              <button
                type="button"
                onClick={() => adjustAmount(-250)}
                className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Minus className="w-3 h-3 shrink-0" />
                250 €
              </button>
            </div>

            <div>
              <label
                htmlFor="profit-note-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Nota modifica (opzionale, es. cliente o contratto chiuso)
              </label>
              <input
                id="profit-note-input"
                type="text"
                maxLength={200}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Es. Chiuso sito web + automazione con Ristorante Da Marco"
                className="w-full min-h-[42px] px-3 py-2 text-xs surface-input theme-border border rounded-lg theme-ring-focus"
              />
            </div>

            {error && (
              <div className="p-2.5 text-xs bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 rounded-lg">
                {error}
              </div>
            )}
            {savedMsg && (
              <div className="p-2.5 text-xs bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg">
                {savedMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Chiudi
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2 text-xs font-semibold theme-accent-btn disabled:opacity-60 rounded-lg shadow-sm whitespace-nowrap shrink-0"
              >
                {saving ? 'Salvataggio...' : 'Salva Profitto & Obiettivo'}
              </button>
            </div>
          </form>

          {/* Change History (Storico Modifiche) */}
          <div className="pt-3 border-t theme-border space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                <History className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                Storico modifiche
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                {profitState.history.length} registrazioni
              </span>
            </div>

            {profitState.history.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-600 dark:text-slate-300 surface-subtle theme-border border rounded-lg">
                Nessuna modifica registrata ancora. Aggiorna il profitto sopra per avviare lo storico.
              </div>
            ) : (
              <div className="max-h-52 overflow-y-auto divide-y divide-black/10 dark:divide-white/10 theme-border border rounded-lg surface-subtle">
                {profitState.history.map((item) => {
                  const isPositive = item.delta_eur > 0;
                  const isNegative = item.delta_eur < 0;
                  const dateLabel = item.created_at
                    ? new Date(item.created_at).toLocaleString('it-IT', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '—';

                  return (
                    <div
                      key={item.id}
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {formatEur(item.new_amount_eur)}
                          </span>
                          {Math.abs(item.delta_eur) >= 0.01 && (
                            <span
                              className={`font-mono tabular-nums text-[11px] font-semibold ${
                                isPositive
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : isNegative
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {isPositive ? `+${formatEur(item.delta_eur)}` : formatEur(item.delta_eur)}
                            </span>
                          )}
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            · Obiettivo {formatEur(item.goal_eur)}
                          </span>
                        </div>
                        {item.note && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-md">
                            {item.note}
                          </div>
                        )}
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                        {dateLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
