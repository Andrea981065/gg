import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Save, CheckCircle2, AlertCircle, Mail, Globe, Shield, Unlock } from 'lucide-react';
import type {
  AppSettings,
  MissingWebsiteSweepStatus,
  OperationLog,
  SecurityOverviewResponse,
  SmtpStatusInfo,
} from '../types';
import { safeFetchJson } from '../utils/safeFetch';
import { downloadProtectedFile } from '../utils/authClient';

interface SettingsViewProps {
  language: 'it' | 'en';
  onLanguageChange: (lang: 'it' | 'en') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ language, onLanguageChange }) => {
  const [settings, setSettings] = useState<AppSettings>({
    language,
    auto_send_enabled: false,
    smtp_warmup_enabled: true,
    ollama_url: 'http://127.0.0.1:11434',
    ollama_model: 'llama3.2',
    sender_name: '',
    sender_company: '',
    sender_email: '',
    sender_phone: '324 543 6327',
    gdpr_default_basis: '',
  });
  const [ollamaStatus, setOllamaStatus] = useState<{
    available: boolean;
    models: string[];
    error?: string;
  } | null>(null);
  const [smtpStatus, setSmtpStatus] = useState<SmtpStatusInfo | null>(null);
  const [webVerifyStatus, setWebVerifyStatus] = useState<MissingWebsiteSweepStatus | null>(null);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpTestMsg, setSmtpTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [logs, setLogs] = useState<OperationLog[]>([]);
  const [securityOverview, setSecurityOverview] = useState<SecurityOverviewResponse | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityFeedback, setSecurityFeedback] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  const loadAll = async () => {
    const [sRes, lRes, smtpRes, webRes, secRes] = await Promise.all([
      safeFetchJson<AppSettings>('/api/settings'),
      safeFetchJson<{ logs?: OperationLog[] }>('/api/logs'),
      safeFetchJson<SmtpStatusInfo>('/api/outreach/smtp-status'),
      safeFetchJson<MissingWebsiteSweepStatus>('/api/missing-websites-sweep/status'),
      safeFetchJson<SecurityOverviewResponse>('/api/security/overview'),
    ]);
    if (sRes.ok && sRes.data) {
      setSettings(sRes.data);
    }
    if (lRes.ok && lRes.data) {
      setLogs(lRes.data.logs || []);
    }
    if (smtpRes.ok && smtpRes.data) {
      setSmtpStatus(smtpRes.data);
    }
    if (webRes.ok && webRes.data) {
      setWebVerifyStatus(webRes.data);
    }
    if (secRes.ok && secRes.data) {
      setSecurityOverview(secRes.data);
    }
  };

  const handleUnlockLogin = async (lockKey: string) => {
    setSecurityBusy(true);
    setSecurityFeedback('');
    try {
      const res = await safeFetchJson('/api/security/lockouts/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lock_key: lockKey }),
      });
      if (res.ok) {
        setSecurityFeedback(`Blocco rimosso per ${lockKey}.`);
        await loadAll();
      } else {
        setSecurityFeedback(res.error || 'Errore durante lo sblocco.');
      }
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleUnlockAllLogins = async () => {
    setSecurityBusy(true);
    setSecurityFeedback('');
    try {
      const res = await safeFetchJson<{ unlockedCount?: number }>('/api/security/lockouts/unlock-all', {
        method: 'POST',
      });
      if (res.ok) {
        setSecurityFeedback(`Sbloccate ${res.data?.unlockedCount ?? 0} voci di accesso.`);
        await loadAll();
      } else {
        setSecurityFeedback(res.error || 'Errore durante lo sblocco globale.');
      }
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleUnblockBotIp = async (ip: string) => {
    setSecurityBusy(true);
    setSecurityFeedback('');
    try {
      const res = await safeFetchJson('/api/security/bots/unblock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip }),
      });
      if (res.ok) {
        setSecurityFeedback(`IP ${ip} rimosso dal blocco anti-bot.`);
        await loadAll();
      } else {
        setSecurityFeedback(res.error || 'Errore durante la rimozione ban IP.');
      }
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleClearBotBlocks = async () => {
    setSecurityBusy(true);
    setSecurityFeedback('');
    try {
      const res = await safeFetchJson<{ clearedCount?: number }>('/api/security/bots/clear-all', {
        method: 'POST',
      });
      if (res.ok) {
        setSecurityFeedback(`Rimossi ${res.data?.clearedCount ?? 0} blocchi IP anti-bot.`);
        await loadAll();
      } else {
        setSecurityFeedback(res.error || 'Errore durante la pulizia blocchi IP.');
      }
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleRevokeOtherSessions = async () => {
    setSecurityBusy(true);
    setSecurityFeedback('');
    try {
      const res = await safeFetchJson<{ revokedCount?: number }>('/api/security/sessions/revoke-others', {
        method: 'POST',
      });
      if (res.ok) {
        setSecurityFeedback(`Disconnesse ${res.data?.revokedCount ?? 0} altre sessioni attive.`);
        await loadAll();
      } else {
        setSecurityFeedback(res.error || 'Errore durante la revoca delle sessioni.');
      }
    } finally {
      setSecurityBusy(false);
    }
  };

  const testOllama = async () => {
    const res = await safeFetchJson<{ available: boolean; models: string[]; error?: string }>('/api/ollama/status');
    if (res.ok && res.data) setOllamaStatus(res.data);
  };

  useEffect(() => {
    void loadAll();
    void testOllama();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback('');
    try {
      const res = await safeFetchJson<{ error?: string }>('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      if (res.ok) {
        onLanguageChange(settings.language);
        setFeedback('Impostazioni salvate nel database SQLite.');
        await Promise.all([testOllama(), loadAll()]);
      } else {
        setFeedback(res.error || res.data?.error || 'Errore salvataggio');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleWarmup = async (nextVal: boolean) => {
    setSettings((prev) => ({ ...prev, smtp_warmup_enabled: nextVal }));
    const res = await safeFetchJson('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ smtp_warmup_enabled: nextVal }),
    });
    if (!res.ok) {
      setFeedback(res.error || 'Errore aggiornamento warm-up SMTP.');
      return;
    }
    await loadAll();
    setFeedback(
      nextVal
        ? 'Warm-up progressivo attivo: ogni nuovo mittente parte da 40 email/giorno e sale gradualmente.'
        : 'Warm-up progressivo disattivato: applicato subito il limite massimo sicuro del provider.'
    );
  };

  const handleTestSmtp = async () => {
    setSmtpTesting(true);
    setSmtpTestMsg(null);
    try {
      const res = await safeFetchJson<{ ok: boolean; message: string }>('/api/outreach/smtp-test', {
        method: 'POST',
      });
      if (res.ok && res.data) {
        setSmtpTestMsg({ ok: res.data.ok, text: res.data.message });
      } else {
        setSmtpTestMsg({ ok: false, text: res.error || 'Impossibile verificare connessione SMTP.' });
      }
      await loadAll();
    } finally {
      setSmtpTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSave}
          className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Configurazione AI Locale, Mittente & GDPR
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Nessuna chiave API a pagamento richiesta. Ollama opera in locale a 0 € con fallback automatico.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void downloadProtectedFile('/api/backup', 'leadatlas-zero-backup.json')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Backup DB (JSON)
            </button>
          </div>

          {feedback && (
            <div className="p-2.5 text-xs theme-accent-soft border rounded-md">
              {feedback}
            </div>
          )}

          {/* Ollama Status Banner */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              {ollamaStatus?.available ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  {ollamaStatus?.available
                    ? `Ollama Locale Attivo (${ollamaStatus.models.length} modelli trovati)`
                    : 'Ollama Locale non rilevato — Motore deterministico attivo (0 €)'}
                </div>
                {ollamaStatus?.error && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{ollamaStatus.error}</div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={testOllama}
              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-900 whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" />
              Verifica
            </button>
          </div>

          {/* Server-Side Multi-Sender SMTP Pool Banner & Anti-Gmail-Block Guide (Read-Only, Zero Secret Exposure) */}
          <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md space-y-3 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Mail className={`w-4 h-4 shrink-0 mt-0.5 ${smtpStatus?.configured ? 'text-emerald-600' : 'theme-accent-text'}`} />
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {smtpStatus?.configured
                      ? `Bot Email Attivo: ${smtpStatus.botEmail || settings.sender_email || 'catoenterprise1o@gmail.com'} (${smtpStatus.poolCount || 1} server SMTP)`
                      : `Bot Email collegato: ${smtpStatus?.botEmail || settings.sender_email || 'catoenterprise1o@gmail.com'} (Gmail 1-Clic attivo · SMTP in attesa di Secret)`}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {smtpStatus?.configured
                      ? `Capienza sicura oggi: ${smtpStatus.totalSentToday || 0} / ${smtpStatus.totalDailyCapacity || 0} email · Residue: ${smtpStatus.totalRemainingToday || 0} · Failover automatico attivo.`
                      : `Gmail 1-Clic apre già l'account ${smtpStatus?.botEmail || settings.sender_email || 'catoenterprise1o@gmail.com'}. Per inviare automaticamente dal server via SMTP, imposta la App Password Google di ${smtpStatus?.botEmail || 'catoenterprise1o@gmail.com'} nel Secret server SMTP_PASS.`}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {smtpStatus?.configured && (
                  <span className="font-mono tabular-nums text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    {(smtpStatus.totalDailyCapacity || 0) >= 1000 ? '1.000+/g Attivo' : `${smtpStatus.totalDailyCapacity}/g`}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleTestSmtp}
                  disabled={smtpTesting}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${smtpTesting ? 'animate-spin' : ''}`} />
                  {smtpTesting ? 'Verifica...' : 'Verifica Bot'}
                </button>
              </div>
            </div>

            {smtpTestMsg && (
              <div
                className={`p-2.5 rounded border text-[11px] ${
                  smtpTestMsg.ok
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-white dark:bg-slate-900 border-amber-300 dark:border-amber-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {smtpTestMsg.text}
              </div>
            )}

            <div className="p-2.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Warm-up Progressivo Automatico (Consigliato: parte da 40/giorno)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Giorni 1–3: 40/g → Giorni 4–6: 65/g → Giorni 7–9: 95/g → Giorni 10–13: 120/g → Giorno 14+: regime sicuro completo.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.smtp_warmup_enabled !== false}
                onClick={() => void handleToggleWarmup(settings.smtp_warmup_enabled === false)}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                  settings.smtp_warmup_enabled !== false
                    ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)]'
                    : 'bg-slate-300 dark:bg-slate-700 border-slate-300 dark:border-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    settings.smtp_warmup_enabled !== false ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {smtpStatus?.accounts && smtpStatus.accounts.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900">
                <table className="w-full text-[11px] text-left">
                  <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="px-2.5 py-1.5 font-medium">Mittente</th>
                      <th className="px-2.5 py-1.5 font-medium">Fase Warm-up</th>
                      <th className="px-2.5 py-1.5 font-medium text-right">Inviate / Limite Oggi</th>
                      <th className="px-2.5 py-1.5 font-medium text-right">Stato</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {smtpStatus.accounts.map((acc) => (
                      <tr key={acc.id}>
                        <td className="px-2.5 py-1.5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{acc.user}</div>
                          <div className="font-mono text-[10px] text-slate-400">{acc.host}</div>
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-300">
                          {acc.warmupStageLabel}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono tabular-nums text-right">
                          {acc.sentToday} / {acc.dailyLimit}
                          {acc.dailyLimit < acc.maxSafeLimit && (
                            <span className="text-[10px] text-slate-400"> (max {acc.maxSafeLimit})</span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono">
                          {acc.inCooldown ? (
                            <span className="text-amber-600 dark:text-amber-400">Cooldown</span>
                          ) : acc.remainingToday <= 0 ? (
                            <span className="text-slate-500">Limite oggi</span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400">Pronto</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Strategia 0 € integrata per 1.000+ email/giorno senza blocco Gmail:
              </div>
              <p>
                • <strong>Non usare 1 solo Gmail</strong>: Google ferma i burst oltre 100–500/giorno. Con il warm-up attivo ogni casella parte da <strong>40/giorno</strong> e sale progressivamente fino a <strong>140/g</strong> con switch automatico su errore quota (`421`/`550`).
              </p>
              <p>
                • <strong>Combina Relay Gratuiti + Multi-Casella (0 €)</strong>: imposta nei Secrets server `SMTP_HOST_1`..`SMTP_HOST_10` (es. <strong>Brevo Free</strong> 280/g + <strong>Mailjet Free</strong> 190/g + <strong>SMTP2GO/MailerSend</strong> 100/g + <strong>4–5 caselle Gmail/Outlook/Zoho secondarie</strong>).
              </p>
            </div>
          </div>

          {/* Read-only Google CSE & 0 EUR Website Verification Status */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5">
              <Globe className={`w-4 h-4 shrink-0 mt-0.5 ${webVerifyStatus?.googleCseConfigured ? 'text-emerald-600' : 'theme-accent-text'}`} />
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {webVerifyStatus?.googleCseConfigured
                    ? 'Verifica Siti Web Ibrida: Google Custom Search (Buffer 90/g) + Motori 0 €'
                    : 'Verifica Siti Web Ibrida: Motori Pubblici 0 € Attivi (DuckDuckGo + SearXNG + Domini)'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {webVerifyStatus?.googleCseConfigured
                    ? `Google CSE configurato lato server con arresto automatico a ${webVerifyStatus.googleCseDailyLimit ?? 90}/100 query al giorno, poi prosecuzione automatica sui motori gratuiti illimitati.`
                    : 'Funziona già a 0 € senza chiavi. Per affiancare Google Custom Search ufficiale (max 90/g gratis), imposta GOOGLE_CSE_API_KEY e GOOGLE_CSE_CX nei Secrets lato server.'}
                </div>
              </div>
            </div>
            {webVerifyStatus?.googleCseConfigured && (
              <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                {webVerifyStatus.googleCseUsedToday ?? 0} / {webVerifyStatus.googleCseDailyLimit ?? 90} oggi
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Endpoint Ollama Locale</label>
              <input
                type="url"
                value={settings.ollama_url}
                onChange={(e) => setSettings({ ...settings, ollama_url: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Modello Open-Source</label>
              <input
                type="text"
                value={settings.ollama_model}
                onChange={(e) => setSettings({ ...settings, ollama_model: e.target.value })}
                placeholder="llama3.2, mistral, qwen2.5..."
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Nome Mittente (Email/Proposte)</label>
              <input
                type="text"
                value={settings.sender_name}
                onChange={(e) => setSettings({ ...settings, sender_name: e.target.value })}
                placeholder="Cato Enterprise"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Studio / Azienda</label>
              <input
                type="text"
                value={settings.sender_company}
                onChange={(e) => setSettings({ ...settings, sender_company: e.target.value })}
                placeholder="Studio Web Digitale"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Account Gmail / Email Bot Mittente
              </label>
              <input
                type="email"
                value={settings.sender_email}
                onChange={(e) => setSettings({ ...settings, sender_email: e.target.value })}
                placeholder="catoenterprise1o@gmail.com"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Telefono Contatto (nelle Email)
              </label>
              <input
                type="text"
                value={settings.sender_phone || ''}
                onChange={(e) => setSettings({ ...settings, sender_phone: e.target.value })}
                placeholder="324 543 6327"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Lingua predefinita</label>
              <select
                value={settings.language}
                onChange={(e) => setSettings({ ...settings, language: e.target.value as 'it' | 'en' })}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              >
                <option value="it">Italiano</option>
                <option value="en">English</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Base Giuridica GDPR</label>
              <input
                type="text"
                value={settings.gdpr_default_basis}
                onChange={(e) => setSettings({ ...settings, gdpr_default_basis: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Invio automatico: <strong>Disattivato</strong> (approvazione manuale obbligatoria)
            </span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Salvataggio...' : 'Salva Impostazioni'}
            </button>
          </div>
        </form>

        {/* Operation Audit Log */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Log Operazioni & Sicurezza</h3>
            <button onClick={loadAll} className="text-xs theme-accent-text hover:underline">
              Aggiorna
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[460px] overflow-y-auto text-xs">
            {logs.length === 0 ? (
              <div className="p-6 text-center text-slate-500">Nessuna operazione registrata.</div>
            ) : (
              logs.map((log) => (
                <div key={log.id} className="p-3.5 space-y-0.5">
                  <div className="flex items-center justify-between font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{log.action_type}</span>
                    <span>{log.created_at.replace('T', ' ').slice(0, 19)}</span>
                  </div>
                  <div className="text-slate-800 dark:text-slate-200">{log.summary}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Security & Anti-Bot Management Section */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Shield className="w-4 h-4 theme-accent-text shrink-0" />
              <span>Sicurezza Accessi, Blocchi Progressivi & Scudo Anti-Bot</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Blocchi login: {securityOverview?.lockouts.filter((l) => l.is_currently_locked).length ?? 0} attivi · IP bot/scanner: {securityOverview?.botBlocks.length ?? 0} · Sessioni attive: {securityOverview?.activeSessions ?? 1}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={securityBusy}
              onClick={() => void handleRevokeOtherSessions()}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              Disconnetti altre sessioni
            </button>
            <button
              type="button"
              disabled={securityBusy}
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Aggiorna
            </button>
          </div>
        </div>

        {securityFeedback && (
          <div className="px-6 py-2.5 text-xs theme-accent-soft border-b">
            {securityFeedback}
          </div>
        )}

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {/* Login Lockouts */}
          <div className="p-6 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Blocchi Login Progressivi (1h → 17h → Permanente)
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Persistiti su SQLite per IP e nome utente. I blocchi permanenti richiedono sblocco esplicito.
                </p>
              </div>
              {(securityOverview?.lockouts.length ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={securityBusy}
                  onClick={() => void handleUnlockAllLogins()}
                  className="px-2.5 py-1 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Sblocca tutti
                </button>
              )}
            </div>

            {!securityOverview || securityOverview.lockouts.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
                Nessun tentativo fallito o blocco login attivo registrato.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2 font-medium">Chiave / Utente</th>
                      <th className="px-3 py-2 font-medium">Stato & Livello</th>
                      <th className="px-3 py-2 font-medium text-right">Errori / Residuo</th>
                      <th className="px-3 py-2 font-medium text-right">Azione</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {securityOverview.lockouts.map((item) => (
                      <tr key={item.lock_key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-3 py-2">
                          <div className="font-mono text-slate-900 dark:text-slate-100">{item.lock_key}</div>
                          {item.last_username && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Ultimo utente: {item.last_username} · IP {item.last_ip || 'n/d'}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`font-medium ${
                              item.is_permanent
                                ? 'text-red-600 dark:text-red-400'
                                : item.is_currently_locked
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {item.is_permanent
                              ? 'Blocco permanente (Livello 3)'
                              : item.is_currently_locked
                                ? `Sospeso ${item.lock_stage === 1 ? '1h' : '17h'} (Livello ${item.lock_stage})`
                                : `Monitoraggio Livello ${item.lock_stage}`}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {item.is_permanent
                            ? 'Richiede sblocco'
                            : item.is_currently_locked
                              ? `${Math.ceil(item.remaining_seconds / 60)} min residui`
                              : `${item.fail_count} errori`}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            disabled={securityBusy}
                            onClick={() => void handleUnlockLogin(item.lock_key)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium theme-accent-soft border rounded whitespace-nowrap shrink-0"
                          >
                            <Unlock className="w-3 h-3" />
                            Sblocca
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Anti-Bot & Scanner Blocks */}
          <div className="p-6 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  IP Bloccati da Scudo Anti-Bot & Trappole Scanner
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Client HTTP automatici, crawler invasivi, probe di vulnerabilità e flood vengono respinti prima delle API.
                </p>
              </div>
              {(securityOverview?.botBlocks.length ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={securityBusy}
                  onClick={() => void handleClearBotBlocks()}
                  className="px-2.5 py-1 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Azzera blacklist
                </button>
              )}
            </div>

            {!securityOverview || securityOverview.botBlocks.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
                Nessun bot o scanner bloccato al momento.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2 font-medium">IP</th>
                      <th className="px-3 py-2 font-medium">Motivo & Percorso</th>
                      <th className="px-3 py-2 font-medium text-right">Hit / Scadenza</th>
                      <th className="px-3 py-2 font-medium text-right">Azione</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {securityOverview.botBlocks.map((b) => (
                      <tr key={b.ip} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-3 py-2 font-mono text-slate-900 dark:text-slate-100">{b.ip}</td>
                        <td className="px-3 py-2">
                          <div className="text-slate-800 dark:text-slate-200">{b.reason}</div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[360px]">
                            {b.category} · {b.last_path || '/'}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {b.hits} hit · {b.is_permanent ? 'Permanente' : b.ban_until.replace('T', ' ').slice(0, 16)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            disabled={securityBusy}
                            onClick={() => void handleUnblockBotIp(b.ip)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                          >
                            Rimuovi ban
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Security Events Audit Trail */}
          {securityOverview && securityOverview.events.length > 0 && (
            <div className="p-6 space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Ultimi Eventi di Sicurezza Rilevati
              </h4>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md text-xs">
                {securityOverview.events.slice(0, 25).map((ev) => (
                  <div key={ev.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span
                        className={`font-mono text-[11px] font-semibold mr-2 ${
                          ev.severity === 'critical'
                            ? 'text-red-600 dark:text-red-400'
                            : ev.severity === 'warn'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {ev.event_type}
                      </span>
                      <span className="text-slate-800 dark:text-slate-200">{ev.summary}</span>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                      {ev.ip} · {ev.created_at.replace('T', ' ').slice(0, 19)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
