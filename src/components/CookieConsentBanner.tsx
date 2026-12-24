import React, { useState } from 'react';
import { Check, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import { LEGAL_DOCUMENTS, LEGAL_OWNER, type LegalDocId } from '../data/legalDocs';

const CONSENT_STORAGE_KEY = 'leadatlas_cookie_consent_session_v1';

export interface CookieConsentRecord {
  version: string;
  necessary: true;
  preferences: boolean;
  choice: 'all' | 'necessary' | 'custom';
  decidedAt: string;
}

export function readSessionCookieConsent(): CookieConsentRecord | null {
  try {
    const raw = window.sessionStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CookieConsentRecord>;
    if (parsed && parsed.necessary === true && typeof parsed.decidedAt === 'string') {
      return {
        version: typeof parsed.version === 'string' ? parsed.version : '1.0',
        necessary: true,
        preferences: Boolean(parsed.preferences),
        choice:
          parsed.choice === 'all' || parsed.choice === 'necessary' || parsed.choice === 'custom'
            ? parsed.choice
            : 'necessary',
        decidedAt: parsed.decidedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSessionCookieConsent(record: CookieConsentRecord): void {
  try {
    window.sessionStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function clearSessionCookieConsent(): void {
  try {
    window.sessionStorage.removeItem(CONSENT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

interface CookieConsentBannerProps {
  onAccepted: (record: CookieConsentRecord) => void;
  onOpenLegalDoc: (docId: LegalDocId) => void;
  attention?: boolean;
}

export const CookieConsentBanner: React.FC<CookieConsentBannerProps> = ({
  onAccepted,
  onOpenLegalDoc,
  attention = false,
}) => {
  const [showCustomize, setShowCustomize] = useState(false);
  const [allowPreferences, setAllowPreferences] = useState(true);

  const commit = (choice: 'all' | 'necessary' | 'custom', preferences: boolean) => {
    const record: CookieConsentRecord = {
      version: '1.0',
      necessary: true,
      preferences,
      choice,
      decidedAt: new Date().toISOString(),
    };
    saveSessionCookieConsent(record);
    onAccepted(record);
  };

  return (
    <aside
      role="dialog"
      aria-live="polite"
      aria-labelledby="cookie-consent-title"
      className={`fixed bottom-4 left-4 right-4 sm:right-auto sm:w-[390px] z-[60] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md text-slate-900 dark:text-slate-100 rounded-2xl shadow-2xl overflow-hidden border transition-all duration-200 ${
        attention
          ? 'border-sky-500 ring-2 ring-sky-500/40 -translate-y-0.5'
          : 'border-sky-200/80 dark:border-sky-900/70'
      }`}
    >
      <div className="h-1 bg-gradient-to-r from-sky-600 via-blue-600 to-cyan-500" aria-hidden="true" />

      <div className="p-4 space-y-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/70 border border-sky-200 dark:border-sky-800/70 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <h2 id="cookie-consent-title" className="text-sm font-bold font-display tracking-tight">
              Cookie e Privacy
            </h2>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              Accetta per entrare in {LEGAL_OWNER.product}. Usiamo solo cookie tecnici e preferenze di interfaccia, nessun tracciamento pubblicitario.
            </p>
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowCustomize((prev) => !prev)}
            className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-50/80 dark:bg-slate-950/40 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors"
          >
            <span>Personalizza preferenze</span>
            {showCustomize ? (
              <ChevronUp className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>

          {showCustomize && (
            <div className="p-3 space-y-2.5 text-[11px] border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">Tecnici essenziali</div>
                  <p className="text-slate-500 dark:text-slate-400 leading-snug">
                    Sessione e protezione anti-bot.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
                  <Check className="w-3 h-3" />
                  Attivi
                </span>
              </div>

              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-start justify-between gap-3">
                <label htmlFor="cookie-pref-toggle" className="space-y-0.5 cursor-pointer">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">Preferenze tema</div>
                  <p className="text-slate-500 dark:text-slate-400 leading-snug">
                    Salva il colore scelto.
                  </p>
                </label>
                <input
                  id="cookie-pref-toggle"
                  type="checkbox"
                  checked={allowPreferences}
                  onChange={(e) => setAllowPreferences(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-sky-600 cursor-pointer shrink-0"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-slate-500 dark:text-slate-400">
          {LEGAL_DOCUMENTS.map((doc, idx) => (
            <React.Fragment key={doc.id}>
              <button
                type="button"
                onClick={() => onOpenLegalDoc(doc.id)}
                className="text-sky-700 dark:text-sky-400 hover:underline font-medium whitespace-nowrap"
              >
                {doc.shortLabel}
              </button>
              {idx < LEGAL_DOCUMENTS.length - 1 && <span aria-hidden="true">·</span>}
            </React.Fragment>
          ))}
        </div>

        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => commit('all', true)}
            className="flex-1 min-h-[38px] px-3 py-2 text-xs font-semibold rounded-xl bg-sky-600 hover:bg-sky-700 text-white transition-colors whitespace-nowrap"
          >
            Accetta tutti
          </button>
          {showCustomize ? (
            <button
              type="button"
              onClick={() => commit('custom', allowPreferences)}
              className="flex-1 min-h-[38px] px-3 py-2 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Salva scelte
            </button>
          ) : (
            <button
              type="button"
              onClick={() => commit('necessary', false)}
              className="flex-1 min-h-[38px] px-3 py-2 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Solo essenziali
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
