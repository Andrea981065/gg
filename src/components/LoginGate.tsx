import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Clock, Eye, EyeOff, KeyRound, Lock, ShieldAlert, User } from 'lucide-react';
import type { AuthStatusInfo, LockoutStatusInfo, ThemePreference, TimeOfDayPhase } from '../types';
import { LEGAL_DOCUMENTS, LEGAL_OWNER, type LegalDocId } from '../data/legalDocs';
import { safeFetchJson } from '../utils/safeFetch';
import { ThemeColorPicker } from './ThemeColorPicker';

interface LoginGateProps {
  themePreference: ThemePreference;
  activePhase: TimeOfDayPhase;
  autoPhase: TimeOfDayPhase;
  onChangeThemePreference: (pref: ThemePreference) => void;
  onAuthenticated: (token: string, username: string, role: 'private' | 'demo') => void;
  onBackToHome?: () => void;
  onOpenLegalDoc?: (docId: LegalDocId) => void;
  onResetCookieConsent?: () => void;
}

interface AuthResponsePayload {
  ok?: boolean;
  token?: string;
  username?: string;
  role?: 'private' | 'demo';
  error?: string;
  lockout?: LockoutStatusInfo;
  status?: AuthStatusInfo;
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

function formatUnlockClock(lockedUntilIso: string): string {
  if (!lockedUntilIso) return '';
  const ts = Date.parse(lockedUntilIso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const LoginGate: React.FC<LoginGateProps> = ({
  themePreference,
  activePhase,
  autoPhase,
  onChangeThemePreference,
  onAuthenticated,
  onBackToHome,
  onOpenLegalDoc,
  onResetCookieConsent,
}) => {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [demoMode, setDemoMode] = useState(true);
  const [emergencyUnlockAvailable, setEmergencyUnlockAvailable] = useState(false);
  const [lockout, setLockout] = useState<LockoutStatusInfo | null>(null);
  const [targetUnlockMs, setTargetUnlockMs] = useState<number>(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  const [checkingStatus, setCheckingStatus] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [recoverySecret, setRecoverySecret] = useState('');
  const [unlockingEmergency, setUnlockingEmergency] = useState(false);
  const [recoveryFeedback, setRecoveryFeedback] = useState('');

  const applyLockoutState = useCallback((nextLockout: LockoutStatusInfo | null | undefined) => {
    if (!nextLockout) return;
    setLockout(nextLockout);
    if (nextLockout.blocked && !nextLockout.isPermanent) {
      const parsedUntil = nextLockout.lockedUntil ? Date.parse(nextLockout.lockedUntil) : NaN;
      const deadline = Number.isFinite(parsedUntil)
        ? parsedUntil
        : Date.now() + Math.max(1, nextLockout.remainingSeconds) * 1000;
      setTargetUnlockMs(deadline);
      setRemainingSeconds(Math.max(1, Math.ceil((deadline - Date.now()) / 1000)));
    } else {
      setTargetUnlockMs(0);
      setRemainingSeconds(0);
    }
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    const { ok, data } = await safeFetchJson<AuthStatusInfo>('/api/auth/status');
    if (ok && data) {
      setNeedsSetup(Boolean(data.needsSetup));
      setDemoMode(Boolean(data.demoMode));
      setEmergencyUnlockAvailable(Boolean(data.emergencyUnlockAvailable));
      applyLockoutState(data.lockout);
    }
  }, [applyLockoutState]);

  useEffect(() => {
    let active = true;
    refreshAuthStatus().finally(() => {
      if (active) setCheckingStatus(false);
    });
    return () => {
      active = false;
    };
  }, [refreshAuthStatus]);

  useEffect(() => {
    if (!lockout?.blocked || lockout.isPermanent || !targetUnlockMs) return;

    const tick = () => {
      const secs = Math.max(0, Math.ceil((targetUnlockMs - Date.now()) / 1000));
      setRemainingSeconds(secs);
      if (secs <= 0) {
        void refreshAuthStatus();
      }
    };

    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [lockout?.blocked, lockout?.isPermanent, targetUnlockMs, refreshAuthStatus]);

  const isLocked = Boolean(lockout?.blocked && (lockout.isPermanent || remainingSeconds > 0));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    setError('');
    setRecoveryFeedback('');

    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setError('Inserisci sia il nome utente che la password.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const { ok, data, error: serverErr } = await safeFetchJson<AuthResponsePayload>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: trimmedUser, password }),
      });

      if (ok && data?.token) {
        setPassword('');
        onAuthenticated(data.token, data.username || trimmedUser, data.role === 'private' ? 'private' : 'demo');
        return;
      }

      if (data?.lockout) {
        applyLockoutState(data.lockout);
      }
      setError(serverErr || 'Accesso non riuscito. Verifica le credenziali.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmergencyUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoverySecret.trim()) {
      setRecoveryFeedback('Inserisci la chiave di sblocco configurata sul server.');
      return;
    }
    setUnlockingEmergency(true);
    setRecoveryFeedback('');
    try {
      const res = await safeFetchJson<AuthResponsePayload>('/api/auth/emergency-unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: recoverySecret, username: username.trim() }),
      });
      if (res.ok && res.data?.status) {
        setRecoverySecret('');
        setError('');
        setNeedsSetup(Boolean(res.data.status.needsSetup));
        setDemoMode(Boolean(res.data.status.demoMode));
        setEmergencyUnlockAvailable(Boolean(res.data.status.emergencyUnlockAvailable));
        applyLockoutState(res.data.status.lockout);
      } else {
        setRecoveryFeedback(res.error || 'Chiave di sblocco non valida.');
      }
    } finally {
      setUnlockingEmergency(false);
    }
  };

  return (
    <div className="min-h-screen surface-ambient text-slate-900 dark:text-slate-100 flex flex-col justify-between p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        {onBackToHome ? (
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg surface-card theme-border border text-slate-700 dark:text-slate-200 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            <span>Torna alla Home</span>
          </button>
        ) : (
          <div />
        )}
        <ThemeColorPicker
          preference={themePreference}
          activePhase={activePhase}
          autoPhase={autoPhase}
          onChangePreference={onChangeThemePreference}
        />
      </div>

      <div className="w-full max-w-[420px] mx-auto my-auto">
        <div className="surface-card theme-border border rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold font-display tracking-tight text-slate-900 dark:text-slate-100">
              LeadAtlas Zero
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {demoMode
                ? 'Modalità demo: inserisci qualsiasi nome utente e password che vuoi per entrare.'
                : needsSetup
                  ? 'Primo avvio: puoi scegliere liberamente il nome utente e la password che preferisci.'
                  : 'Inserisci nome utente e password per accedere alla dashboard.'}
            </p>
          </div>

          {checkingStatus ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Verifica stato sicurezza e accesso...
            </div>
          ) : (
            <div className="space-y-4">
              {lockout?.blocked && lockout.isPermanent && (
                <div
                  role="alert"
                  className="p-4 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-md space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs">
                      <div className="font-semibold text-red-800 dark:text-red-200">
                        Blocco permanente attivo (Livello 3)
                      </div>
                      <p className="text-red-700 dark:text-red-300 leading-relaxed">
                        {lockout.reason ||
                          'Accesso disabilitato in modo permanente dopo ripetuti tentativi errati.'}
                      </p>
                    </div>
                  </div>

                  {emergencyUnlockAvailable ? (
                    <form onSubmit={handleEmergencyUnlock} className="pt-2 border-t border-red-200 dark:border-red-800/70 space-y-2.5">
                      <label
                        htmlFor="emergency-unlock-key"
                        className="block text-[11px] font-medium text-red-800 dark:text-red-200"
                      >
                        Chiave di sblocco amministratore
                      </label>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="emergency-unlock-key"
                            type="password"
                            value={recoverySecret}
                            onChange={(e) => setRecoverySecret(e.target.value)}
                            placeholder="AUTH_UNLOCK_SECRET"
                            className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-red-300 dark:border-red-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-red-500"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={unlockingEmergency}
                          className="px-3 py-1.5 text-xs font-medium bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white rounded-md whitespace-nowrap shrink-0"
                        >
                          {unlockingEmergency ? 'Sblocco...' : 'Sblocca'}
                        </button>
                      </div>
                      {recoveryFeedback && (
                        <div className="text-[11px] text-red-700 dark:text-red-300">{recoveryFeedback}</div>
                      )}
                    </form>
                  ) : (
                    <div className="pt-2 border-t border-red-200 dark:border-red-800/70 text-[11px] text-red-700 dark:text-red-300 leading-relaxed">
                      Sblocca questa postazione da una sessione amministratore in <strong>Impostazioni → Sicurezza Accessi</strong> oppure configura <span className="font-mono">AUTH_UNLOCK_SECRET</span> nelle variabili d&apos;ambiente del server.
                    </div>
                  )}
                </div>
              )}

              {lockout?.blocked && !lockout.isPermanent && remainingSeconds > 0 && (
                <div
                  role="alert"
                  className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-md space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-200">
                      <Clock className="w-4 h-4 shrink-0" />
                      <span>
                        Sospensione Livello {lockout.stage} · {lockout.stage === 1 ? '1 ora' : '17 ore'}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-amber-700 dark:text-amber-300">
                      {lockout.stage === 1 ? 'Prossimo blocco: 17h' : 'Prossimo: permanente'}
                    </span>
                  </div>

                  <div className="font-mono tabular-nums text-2xl font-bold tracking-tight text-amber-900 dark:text-amber-100">
                    {formatCountdown(remainingSeconds)}
                  </div>

                  <div className="text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                    {lockout.reason}
                    {lockout.lockedUntil && (
                      <span className="block mt-0.5 font-mono tabular-nums">
                        Riattivazione prevista: {formatUnlockClock(lockout.lockedUntil)}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {!isLocked && lockout && (lockout.attemptsUsed > 0 || lockout.stage > 0) && (
                <div className="p-2.5 text-[11px] bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md flex items-center justify-between gap-2">
                  <span>
                    {lockout.stage === 1
                      ? 'Dopo la sospensione di 1 ora hai 3 tentativi disponibili.'
                      : lockout.stage === 2
                        ? 'Dopo la sospensione di 17 ore hai 3 tentativi prima del blocco permanente.'
                        : `Avviso: blocco da ${lockout.nextLockDurationLabel} dopo oltre 3 errori.`}
                  </span>
                  <span className="font-mono tabular-nums font-semibold shrink-0">
                    {lockout.attemptsRemaining}/{lockout.attemptsThreshold}
                  </span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {error && !isLocked && (
                  <div
                    role="alert"
                    className="p-2.5 text-xs bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 rounded-md"
                  >
                    {error}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="login-username"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Nome utente
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-username"
                      type="text"
                      autoFocus={!isLocked}
                      disabled={isLocked}
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Nome utente"
                      className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none theme-ring-focus disabled:opacity-50"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {demoMode
                      ? 'Puoi inserire qualsiasi nome utente vuoi (es. il tuo nome o "demo").'
                      : needsSetup
                        ? 'Puoi scrivere qualsiasi nome utente vuoi (da 2 a 64 caratteri): verrà salvato come tuo accesso personale.'
                        : 'Inserisci il tuo nome utente.'}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      disabled={isLocked}
                      autoComplete={needsSetup ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      className="w-full pl-9 pr-10 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none theme-ring-focus disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Nascondi password' : 'Mostra password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-50"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {demoMode
                      ? 'Puoi inserire qualsiasi password vuoi: l’accesso è in modalità demo e non viene memorizzata.'
                      : needsSetup
                        ? 'Puoi scegliere la password che preferisci (evita solo parole troppo comuni come "1234" o "password").'
                        : 'Inserisci la tua password.'}
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={submitting || isLocked}
                  className="w-full py-2.5 px-4 text-sm font-medium theme-accent-btn disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {isLocked
                    ? lockout?.isPermanent
                      ? 'Accesso bloccato'
                      : `Riprova tra ${formatCountdown(remainingSeconds)}`
                    : submitting
                      ? 'Verifica in corso...'
                      : needsSetup
                        ? 'Salva e Accedi'
                        : 'Accedi'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      <div className="text-center text-[11px] text-slate-500 dark:text-slate-400 space-y-1.5">
        <div>Protezione progressiva (1h · 17h · permanente) e filtro anti-bot attivi</div>
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span>{LEGAL_OWNER.brand}</span>
          <span aria-hidden="true">·</span>
          {onOpenLegalDoc &&
            LEGAL_DOCUMENTS.map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => onOpenLegalDoc(doc.id)}
                className="hover:underline whitespace-nowrap"
              >
                {doc.shortLabel}
              </button>
            ))}
          {onResetCookieConsent && (
            <button
              type="button"
              onClick={onResetCookieConsent}
              className="hover:underline font-medium whitespace-nowrap"
            >
              Preferenze cookie
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
