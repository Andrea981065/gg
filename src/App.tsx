import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Search,
  Database,
  Mail,
  Kanban,
  FileText,
  ShieldCheck,
  Settings,
  Menu,
  X,
  Play,
  Square,
  LogOut,
  Phone,
  MoreHorizontal,
} from 'lucide-react';
import type {
  AutopilotStatus,
  AutopilotTargetScope,
  BusinessRecord,
  DashboardStats,
  LeadsNavigationFilter,
  OutreachWorkspaceMode,
  ProfitStateResponse,
  SalesCallFilter,
  ThemePreference,
  TimeOfDayPhase,
} from './types';
import { DashboardView } from './views/DashboardView';
import { SearchView } from './views/SearchView';
import { LeadsDatabaseView } from './views/LeadsDatabaseView';
import { OutreachView } from './views/OutreachView';
import { CRMView } from './views/CRMView';
import { ProposalsView } from './views/ProposalsView';
import { ZeroCostMonitorView } from './views/ZeroCostMonitorView';
import { SettingsView } from './views/SettingsView';
import { BusinessDetailDrawer } from './components/BusinessDetailDrawer';
import {
  clearSessionCookieConsent,
  CookieConsentBanner,
  type CookieConsentRecord,
} from './components/CookieConsentBanner';
import { LandingHome } from './components/LandingHome';
import { LegalDocsModal } from './components/LegalDocsModal';
import { LocalSaveMenu } from './components/LocalSaveMenu';
import { LoginGate } from './components/LoginGate';
import { ProfitModal } from './components/ProfitModal';
import { ThemeColorPicker } from './components/ThemeColorPicker';
import type { LegalDocId } from './data/legalDocs';
import { useBackupManager } from './hooks/useBackupManager';
import { apiFetch, setInMemoryAuthToken, setUnauthorizedHandler } from './utils/authClient';
import {
  formatEur,
  getTimeOfDayPhase,
  readStoredThemePreference,
  resolveThemePhase,
  saveStoredThemePreference,
  TIME_PHASE_META,
} from './utils/timeTheme';

type NavTab =
  | 'dashboard'
  | 'search'
  | 'leads'
  | 'outreach'
  | 'crm'
  | 'proposals'
  | 'zero_cost'
  | 'settings';

const NAV_ITEMS: Array<{
  id: NavTab;
  labelIt: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', labelIt: 'Dashboard', labelEn: 'Dashboard', icon: LayoutDashboard },
  { id: 'search', labelIt: 'Ricerca Aziende', labelEn: 'Search Businesses', icon: Search },
  { id: 'leads', labelIt: 'Database & Audit Siti', labelEn: 'Leads & Site Audit', icon: Database },
  { id: 'outreach', labelIt: 'Messaggi & Contatti', labelEn: 'Outreach', icon: Mail },
  { id: 'crm', labelIt: 'CRM Pipeline', labelEn: 'CRM Pipeline', icon: Kanban },
  { id: 'proposals', labelIt: 'Proposte & PDF', labelEn: 'Proposals & PDF', icon: FileText },
  { id: 'zero_cost', labelIt: 'Zero-Cost Monitor', labelEn: 'Zero-Cost Monitor', icon: ShieldCheck },
  { id: 'settings', labelIt: 'Impostazioni', labelEn: 'Settings', icon: Settings },
];

const DEFAULT_PROFIT_STATE: ProfitStateResponse = {
  amountEur: 0,
  goalEur: 10000,
  percentage: 0,
  remainingEur: 10000,
  history: [],
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [autoTimePhase, setAutoTimePhase] = useState<TimeOfDayPhase>(() => getTimeOfDayPhase());
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    readStoredThemePreference()
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [language, setLanguage] = useState<'it' | 'en'>('it');
  const [globalQuery, setGlobalQuery] = useState('');

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [businesses, setBusinesses] = useState<BusinessRecord[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  const [profitState, setProfitState] = useState<ProfitStateResponse>(DEFAULT_PROFIT_STATE);
  const [profitModalOpen, setProfitModalOpen] = useState(false);

  const [selectedBusiness, setSelectedBusiness] = useState<BusinessRecord | null>(null);
  const [leadsNavFilter, setLeadsNavFilter] = useState<LeadsNavigationFilter>({
    scope: 'all',
    country: 'all',
    minScore: 0,
  });
  const [preselectedBizId, setPreselectedBizId] = useState<string>('');
  const [outreachMode, setOutreachMode] = useState<OutreachWorkspaceMode>('drafts');
  const [returnFromSalesTab, setReturnFromSalesTab] = useState<NavTab>('dashboard');
  const [salesCallFilter, setSalesCallFilter] = useState<SalesCallFilter>('with_phone');
  const [dataVersion, setDataVersion] = useState(0);
  const [autopilot, setAutopilot] = useState<AutopilotStatus | null>(null);
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<string>('');
  const [authRole, setAuthRole] = useState<'private' | 'demo'>('demo');
  const [showPrivateWelcome, setShowPrivateWelcome] = useState(false);
  const [entryScreen, setEntryScreen] = useState<'home' | 'login'>('home');
  const [cookieConsent, setCookieConsent] = useState<CookieConsentRecord | null>(null);
  const [cookieAttention, setCookieAttention] = useState(false);
  const [legalModalDoc, setLegalModalDoc] = useState<LegalDocId | null>(null);

  const handleResetCookieConsent = useCallback(() => {
    clearSessionCookieConsent();
    setCookieConsent(null);
    setCookieAttention(false);
  }, []);

  const handleEnterLogin = useCallback(() => {
    if (!cookieConsent) {
      setCookieAttention(true);
      window.setTimeout(() => setCookieAttention(false), 1200);
      return;
    }
    setEntryScreen('login');
  }, [cookieConsent]);

  const activeTimePhase = resolveThemePhase(themePreference, autoTimePhase);
  const phaseMeta = TIME_PHASE_META[activeTimePhase];
  const darkMode = phaseMeta.shouldUseDark;

  const handleChangeThemePreference = useCallback((nextPref: ThemePreference) => {
    setThemePreference(nextPref);
    saveStoredThemePreference(nextPref);
  }, []);

  useEffect(() => {
    const refreshPhase = () => setAutoTimePhase(getTimeOfDayPhase());
    refreshPhase();
    const id = window.setInterval(refreshPhase, 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    document.documentElement.setAttribute('data-time-phase', activeTimePhase);
  }, [darkMode, activeTimePhase]);

  const safeReadJson = async <T,>(res: Response): Promise<T | null> => {
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    try {
      return (await res.json()) as T;
    } catch {
      return null;
    }
  };

  const fetchAutopilotStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/autopilot/status');
      const data = await safeReadJson<AutopilotStatus>(res);
      if (data) setAutopilot(data);
    } catch {
      // ignore transient network errors
    }
  }, []);

  const fetchAllData = useCallback(async () => {
    try {
      const [dashRes, bizRes, autoRes, profitRes] = await Promise.all([
        apiFetch('/api/dashboard'),
        apiFetch('/api/businesses'),
        apiFetch('/api/autopilot/status'),
        apiFetch('/api/profit'),
      ]);
      const [dashData, bizData, autoData, profitData] = await Promise.all([
        safeReadJson<DashboardStats>(dashRes),
        safeReadJson<{ businesses?: BusinessRecord[] }>(bizRes),
        safeReadJson<AutopilotStatus>(autoRes),
        safeReadJson<ProfitStateResponse>(profitRes),
      ]);
      if (dashData) setStats(dashData);
      if (bizData?.businesses) setBusinesses(bizData.businesses);
      if (autoData) setAutopilot(autoData);
      if (profitData) setProfitState(profitData);
      setDataVersion((v) => v + 1);
    } catch {
      // ignore transient gateway or restart HTML responses
    } finally {
      setLoadingData(false);
    }
  }, []);

  const handleSaveProfit = useCallback(
    async (payload: {
      amountEur: number;
      goalEur: number;
      note?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await apiFetch('/api/profit', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const ct = res.headers.get('content-type') || '';
        const json = ct.includes('application/json') ? await res.json() : null;
        if (res.ok && json) {
          setProfitState(json as ProfitStateResponse);
          return { ok: true };
        }
        return { ok: false, error: (json?.error as string) || 'Errore durante il salvataggio del profitto.' };
      } catch {
        return { ok: false, error: 'Connessione non disponibile.' };
      }
    },
    []
  );

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setInMemoryAuthToken(null);
      setAuthToken(null);
      setAuthUser('');
      setAuthRole('demo');
      setShowPrivateWelcome(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const handleAuthenticated = useCallback((token: string, username: string, role: 'private' | 'demo') => {
    setInMemoryAuthToken(token);
    setAuthToken(token);
    setAuthUser(username);
    setAuthRole(role);
    if (role === 'private') {
      setShowPrivateWelcome(true);
    }
  }, []);

  useEffect(() => {
    if (!showPrivateWelcome) return;
    const timer = window.setTimeout(() => setShowPrivateWelcome(false), 2300);
    return () => window.clearTimeout(timer);
  }, [showPrivateWelcome]);

  const handleLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    } finally {
      setInMemoryAuthToken(null);
      setAuthToken(null);
      setAuthUser('');
      setAuthRole('demo');
      setShowPrivateWelcome(false);
      setSelectedBusiness(null);
      setProfitModalOpen(false);
      setMobileMoreOpen(false);
    }
  }, []);

  useEffect(() => {
    if (!authToken) return;
    fetchAllData();
  }, [authToken, fetchAllData]);

  const backupManager = useBackupManager(fetchAllData);

  useEffect(() => {
    if (!authToken) return;
    if (!autopilot?.enabled && !autopilot?.running) return;
    let tick = 0;
    const id = setInterval(() => {
      tick += 1;
      fetchAutopilotStatus();
      if (tick % 2 === 0) {
        fetchAllData();
      }
    }, 2500);
    return () => clearInterval(id);
  }, [authToken, autopilot?.enabled, autopilot?.running, fetchAutopilotStatus, fetchAllData]);

  const isDemoSession = authRole !== 'private';

  const handleAutopilotAction = useCallback(
    async (action: 'start' | 'stop' | 'skip') => {
      if (isDemoSession) return;
      setAutopilotBusy(true);
      try {
        const res = await apiFetch(`/api/autopilot/${action}`, { method: 'POST' });
        const data = await safeReadJson<AutopilotStatus>(res);
        if (data) setAutopilot(data);
        await fetchAllData();
      } catch {
        // ignore transient errors
      } finally {
        setAutopilotBusy(false);
      }
    },
    [fetchAllData, isDemoSession]
  );

  const handleUpdateAutopilotScope = useCallback(
    async (nextScope: Partial<AutopilotTargetScope> & { parallelWorkers?: number }) => {
      if (isDemoSession) return;
      try {
        const res = await apiFetch('/api/autopilot/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(nextScope),
        });
        const data = await safeReadJson<AutopilotStatus & { status?: AutopilotStatus; error?: string }>(res);
        if (res.ok && data) {
          setAutopilot(data);
        } else if (data?.status) {
          setAutopilot(data.status);
        }
      } catch {
        // ignore transient errors
      }
    },
    [isDemoSession]
  );

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab)!;

  const openSalesFullscreen = useCallback(
    (filter: SalesCallFilter = 'with_phone', sourceTab?: NavTab) => {
      setReturnFromSalesTab(sourceTab ?? (activeTab === 'outreach' ? 'outreach' : activeTab));
      setSalesCallFilter(filter);
      setOutreachMode('sales_calls');
      setActiveTab('outreach');
      setMobileNavOpen(false);
      setMobileMoreOpen(false);
    },
    [activeTab]
  );

  const exitSalesFullscreen = useCallback(() => {
    setOutreachMode('drafts');
    if (returnFromSalesTab !== 'outreach') {
      setActiveTab(returnFromSalesTab);
    }
  }, [returnFromSalesTab]);

  const handleGoToLeads = (filter?: LeadsNavigationFilter) => {
    setLeadsNavFilter({
      scope: filter?.scope || 'all',
      country: filter?.country || 'all',
      minScore: filter?.minScore || 0,
      label: filter?.label,
    });
    setActiveTab('leads');
    setMobileMoreOpen(false);
  };

  const handleBusinessUpdated = (updated: BusinessRecord) => {
    setBusinesses((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    setSelectedBusiness(updated);
    fetchAllData();
  };

  const handleBusinessDeleted = (id: string) => {
    setBusinesses((prev) => prev.filter((b) => b.id !== id));
    setSelectedBusiness(null);
    fetchAllData();
  };

  if (!authToken) {
    return (
      <>
        {entryScreen === 'home' ? (
          <LandingHome
            themePreference={themePreference}
            activePhase={activeTimePhase}
            autoPhase={autoTimePhase}
            onChangeThemePreference={handleChangeThemePreference}
            onEnterLogin={handleEnterLogin}
            onOpenLegalDoc={(docId) => setLegalModalDoc(docId)}
            onResetCookieConsent={handleResetCookieConsent}
          />
        ) : (
          <LoginGate
            themePreference={themePreference}
            activePhase={activeTimePhase}
            autoPhase={autoTimePhase}
            onChangeThemePreference={handleChangeThemePreference}
            onAuthenticated={handleAuthenticated}
            onBackToHome={() => setEntryScreen('home')}
            onOpenLegalDoc={(docId) => setLegalModalDoc(docId)}
            onResetCookieConsent={handleResetCookieConsent}
          />
        )}

        {!cookieConsent && (
          <CookieConsentBanner
            attention={cookieAttention}
            onAccepted={(record) => {
              setCookieAttention(false);
              setCookieConsent(record);
            }}
            onOpenLegalDoc={(docId) => setLegalModalDoc(docId)}
          />
        )}

        <LegalDocsModal
          open={legalModalDoc !== null}
          initialDocId={legalModalDoc ?? 'privacy'}
          onClose={() => setLegalModalDoc(null)}
        />
      </>
    );
  }

  if (showPrivateWelcome) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => setShowPrivateWelcome(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
            setShowPrivateWelcome(false);
          }
        }}
        className="fixed inset-0 z-[90] bg-black text-white flex flex-col items-center justify-center p-6 text-center cursor-pointer select-none"
      >
        <h1
          className="font-display font-bold tracking-tight text-balance"
          style={{ fontSize: 'clamp(1.75rem, 4.5vw, 3.25rem)' }}
        >
          Benvenuto nella sezione privata
        </h1>
        <p className="mt-4 text-xs sm:text-sm text-white/50">
          Premi un punto qualsiasi per continuare
        </p>
      </div>
    );
  }

  const isSalesFullScreen = activeTab === 'outreach' && outreachMode === 'sales_calls';
  const profitRingR = 8;
  const profitRingC = 2 * Math.PI * profitRingR;
  const profitRingOffset = profitRingC - (Math.min(100, profitState.percentage) / 100) * profitRingC;

  return (
    <div className="min-h-screen surface-ambient text-slate-900 dark:text-slate-100 flex">
      {/* Tablet/Mobile Slide-Over Sidebar Overlay */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar (Desktop sticky 256px + Tablet drawer) */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 shrink-0 surface-panel border-r theme-border flex flex-col transition-transform duration-200 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-14 px-5 border-b theme-border flex items-center justify-between">
          <button
            onClick={() => {
              setActiveTab('dashboard');
              setMobileNavOpen(false);
            }}
            className="text-base font-bold font-display tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            LeadAtlas Zero
          </button>
          <button
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
            aria-label="Chiudi menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  if (item.id === 'outreach') {
                    setOutreachMode('drafts');
                  }
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 text-sm rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'theme-nav-active'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{language === 'it' ? item.labelIt : item.labelEn}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => openSalesFullscreen('with_phone')}
            className="w-full flex items-center gap-3 px-3 py-2 text-sm rounded-lg transition-colors whitespace-nowrap theme-accent-text hover:bg-[var(--accent-soft)] font-medium"
          >
            <Phone className="w-4 h-4 shrink-0" />
            <span className="truncate">Postazione Sales</span>
          </button>
        </nav>

        <div className="p-4 border-t theme-border text-xs text-slate-600 dark:text-slate-300 space-y-2">
          <div className="flex items-center justify-between">
            <span>Budget speso</span>
            <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
              0,00 €
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Database SQLite</span>
            <span className="font-mono tabular-nums">{businesses.length} lead</span>
          </div>

          <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">Autopilot Globale</span>
              <span
                className={`font-mono text-[11px] ${
                  isDemoSession
                    ? 'text-slate-400 dark:text-slate-500'
                    : autopilot?.quotaPaused
                      ? 'text-amber-600 dark:text-amber-400'
                      : autopilot?.enabled
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isDemoSession
                  ? 'Disattivato'
                  : autopilot?.quotaPaused
                    ? 'Pausa quota'
                    : autopilot?.enabled
                      ? 'Attivo'
                      : 'Fermo'}
              </span>
            </div>

            {!isDemoSession && autopilot?.enabled && autopilot.currentTarget && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
                <div className="truncate">
                  {autopilot.activeTargets && autopilot.activeTargets.length > 1
                    ? `${autopilot.activeTargets.length} ricerche parallele (${autopilot.activeTargets[0].city} + ${autopilot.activeTargets.length - 1})`
                    : `${autopilot.currentTarget.city} · ${autopilot.currentTarget.categoryLabel}`}
                </div>
                <div className="font-mono tabular-nums">
                  {autopilot.cyclesCompleted} cicli · +{autopilot.totalDiscovered} lead
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={autopilotBusy || isDemoSession}
              onClick={() => handleAutopilotAction(autopilot?.enabled ? 'stop' : 'start')}
              title={isDemoSession ? 'Disponibile solo nella sezione privata' : undefined}
              className={`w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                isDemoSession
                  ? 'bg-slate-200/80 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border border-slate-300/70 dark:border-slate-700 cursor-not-allowed opacity-70'
                  : autopilot?.enabled
                    ? 'bg-red-600 hover:bg-red-700 text-white disabled:opacity-60'
                    : 'theme-accent-btn disabled:opacity-60'
              }`}
            >
              {isDemoSession ? (
                <>
                  <Play className="w-3.5 h-3.5 shrink-0" />
                  <span>Autopilot (Demo)</span>
                </>
              ) : autopilot?.enabled ? (
                <>
                  <Square className="w-3.5 h-3.5 shrink-0" />
                  <span>Stop Autopilot</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 shrink-0" />
                  <span>Avvia Autopilot</span>
                </>
              )}
            </button>
          </div>

          <LocalSaveMenu variant="sidebar" language={language} backup={backupManager} />

          <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Utente: <span className="font-medium text-slate-800 dark:text-slate-200">{authUser}</span>
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3 h-3 shrink-0" />
              <span>Esci</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => setLegalModalDoc('privacy')}
              className="hover:underline whitespace-nowrap"
            >
              Privacy &amp; Legale
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={handleResetCookieConsent}
              className="hover:underline whitespace-nowrap"
            >
              Cookie
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar: Clean Title + Global Search + Color Theme Picker + Profitto Button */}
        <header className="sticky top-0 z-30 h-13 md:h-14 surface-header border-b theme-border px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="hidden md:inline-flex lg:hidden p-2 text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 rounded-lg"
              aria-label="Apri menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm font-bold font-display text-slate-900 dark:text-slate-100 truncate">
              {language === 'it' ? currentNav.labelIt : currentNav.labelEn}
            </h1>
          </div>

          {/* Global Search Input */}
          <div className="flex-1 max-w-md hidden sm:block">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={globalQuery}
                onChange={(e) => {
                  setGlobalQuery(e.target.value);
                  if (e.target.value && activeTab === 'dashboard') {
                    setActiveTab('leads');
                  }
                }}
                placeholder={
                  language === 'it'
                    ? 'Cerca azienda, città, dominio o email...'
                    : 'Search company, city, domain or email...'
                }
                className="w-full pl-8 pr-3 py-1.5 text-xs surface-input theme-border border rounded-lg theme-ring-focus"
              />
            </div>
          </div>

          {/* Right Side: Time-of-Day Color Picker + Profitto Button */}
          <div className="flex items-center gap-2 shrink-0">
            <ThemeColorPicker
              preference={themePreference}
              activePhase={activeTimePhase}
              autoPhase={autoTimePhase}
              language={language}
              onChangePreference={handleChangeThemePreference}
            />

            <button
              type="button"
              onClick={() => setProfitModalOpen(true)}
              aria-label="Apri e modifica Profitto e Obiettivo"
              className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 text-xs theme-accent-btn rounded-lg shadow-sm whitespace-nowrap shrink-0"
            >
              <svg className="w-5 h-5 -rotate-90 shrink-0" viewBox="0 0 20 20" aria-hidden="true">
                <circle
                  cx="10"
                  cy="10"
                  r={profitRingR}
                  fill="none"
                  stroke="rgba(255,255,255,0.28)"
                  strokeWidth="2.5"
                />
                <circle
                  cx="10"
                  cy="10"
                  r={profitRingR}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={profitRingC}
                  strokeDashoffset={profitRingOffset}
                />
              </svg>
              <span className="font-semibold">Profitto</span>
              <span className="font-mono tabular-nums font-bold opacity-95">
                {formatEur(profitState.amountEur)}
              </span>
            </button>
          </div>
        </header>

        {/* Viewport (bottom padding reserves space for fixed mobile bar) */}
        <main className="flex-1 p-3 sm:p-4 lg:p-6 pb-20 md:pb-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              stats={stats}
              businesses={businesses}
              loading={loadingData}
              autopilotActive={Boolean(autopilot?.enabled)}
              activePhase={activeTimePhase}
              onGoToSearch={() => setActiveTab('search')}
              onGoToLeads={handleGoToLeads}
              onGoToOutreach={() => {
                setOutreachMode('drafts');
                setActiveTab('outreach');
              }}
              onGoToSalesCalls={(filter = 'with_phone') => openSalesFullscreen(filter, 'dashboard')}
              onSelectBusiness={(b) => setSelectedBusiness(b)}
              onNavigateOutreach={(id) => {
                setPreselectedBizId(id);
                setOutreachMode('drafts');
                setActiveTab('outreach');
              }}
              onNavigateProposal={(id) => {
                setPreselectedBizId(id);
                setActiveTab('proposals');
              }}
            />
          )}

          {activeTab === 'search' && (
            <SearchView
              autopilot={autopilot}
              autopilotBusy={autopilotBusy}
              autopilotDisabled={isDemoSession}
              onAutopilotAction={handleAutopilotAction}
              onUpdateAutopilotScope={handleUpdateAutopilotScope}
              onJobsUpdated={fetchAllData}
              onViewLeads={() => handleGoToLeads({ scope: 'all' })}
            />
          )}

          {activeTab === 'leads' && (
            <LeadsDatabaseView
              businesses={businesses}
              loading={loadingData}
              navigationFilter={leadsNavFilter}
              globalQuery={globalQuery}
              onSelectBusiness={(b) => setSelectedBusiness(b)}
              onRefresh={fetchAllData}
              onGoToSearch={() => setActiveTab('search')}
              onGoToOutreach={() => {
                setOutreachMode('drafts');
                setActiveTab('outreach');
              }}
              onGoToSalesCalls={(filter = 'a_plus') => openSalesFullscreen(filter, 'leads')}
              onImportFile={backupManager.importBackupFile}
              onImportFiles={backupManager.importBackupFiles}
              importingBackup={backupManager.importing}
            />
          )}

          {activeTab === 'outreach' && (
            <OutreachView
              businesses={businesses}
              preselectedBusinessId={preselectedBizId}
              initialMode={outreachMode}
              initialSalesFilter={salesCallFilter}
              refreshSignal={dataVersion}
              themePreference={themePreference}
              activePhase={activeTimePhase}
              autoPhase={autoTimePhase}
              onChangeThemePreference={handleChangeThemePreference}
              onSelectBusiness={(b) => setSelectedBusiness(b)}
              onModeChange={(nextMode) => {
                if (nextMode === 'sales_calls') {
                  setReturnFromSalesTab('outreach');
                }
                setOutreachMode(nextMode);
              }}
              onExitSalesFullScreen={exitSalesFullscreen}
              onRefreshAll={fetchAllData}
            />
          )}

          {activeTab === 'crm' && (
            <CRMView
              businesses={businesses}
              onSelectBusiness={(b) => setSelectedBusiness(b)}
              onRefresh={fetchAllData}
            />
          )}

          {activeTab === 'proposals' && (
            <ProposalsView
              businesses={businesses}
              preselectedBusinessId={preselectedBizId}
            />
          )}

          {activeTab === 'zero_cost' && <ZeroCostMonitorView />}

          {activeTab === 'settings' && (
            <SettingsView language={language} onLanguageChange={setLanguage} />
          )}
        </main>
      </div>

      {/* Fixed Phone Bottom Thumb Navigation (< 768px) — hidden while Sales Full Screen is open */}
      {!isSalesFullScreen && (
        <nav
          aria-label="Navigazione mobile principale"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 pb-safe surface-header border-t theme-border grid grid-cols-4 items-center px-1"
        >
          <button
            type="button"
            onClick={() => {
              setActiveTab('dashboard');
              setMobileMoreOpen(false);
            }}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium rounded-lg ${
              activeTab === 'dashboard' && !mobileMoreOpen
                ? 'theme-nav-active'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            <LayoutDashboard className="w-4.5 h-4.5 shrink-0" />
            <span>Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('leads');
              setMobileMoreOpen(false);
            }}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium rounded-lg ${
              activeTab === 'leads' && !mobileMoreOpen
                ? 'theme-nav-active'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            <Database className="w-4.5 h-4.5 shrink-0" />
            <span>Lead</span>
          </button>

          <button
            type="button"
            onClick={() => openSalesFullscreen('with_phone')}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold rounded-lg theme-accent-text hover:bg-[var(--accent-soft)]"
          >
            <Phone className="w-4.5 h-4.5 shrink-0" />
            <span>Sales</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMoreOpen((prev) => !prev)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium rounded-lg ${
              mobileMoreOpen ||
              ['search', 'outreach', 'crm', 'proposals', 'zero_cost', 'settings'].includes(activeTab)
                ? 'theme-nav-active'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            <MoreHorizontal className="w-4.5 h-4.5 shrink-0" />
            <span>Altro</span>
          </button>
        </nav>
      )}

      {/* Mobile "Altro" Bottom Drawer Sheet */}
      {mobileMoreOpen && !isSalesFullScreen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-xs flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[82vh] overflow-y-auto surface-card theme-border border-t rounded-t-2xl p-4 pb-safe space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold font-display text-slate-900 dark:text-slate-100">
                Menu Completo &amp; Salvataggio
              </div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Chiudi menu altro"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {NAV_ITEMS.filter((i) => i.id !== 'dashboard' && i.id !== 'leads').map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'outreach') setOutreachMode('drafts');
                      setActiveTab(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className={`min-h-[44px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl border text-left transition-colors ${
                      active
                        ? 'theme-nav-active border-current'
                        : 'surface-subtle theme-border text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{language === 'it' ? item.labelIt : item.labelEn}</span>
                  </button>
                );
              })}
            </div>

            {/* Mobile Color & Time-of-Day Theme Picker */}
            <ThemeColorPicker
              variant="sheet"
              preference={themePreference}
              activePhase={activeTimePhase}
              autoPhase={autoTimePhase}
              language={language}
              onChangePreference={handleChangeThemePreference}
            />

            {/* Mobile Global Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={globalQuery}
                onChange={(e) => {
                  setGlobalQuery(e.target.value);
                  if (e.target.value) {
                    setActiveTab('leads');
                  }
                }}
                placeholder="Cerca azienda, città o dominio..."
                className="w-full min-h-[42px] pl-8 pr-3 py-1.5 text-xs surface-input theme-border border rounded-xl theme-ring-focus"
              />
            </div>

            {/* Autopilot Quick Control */}
            <div className="p-3 rounded-xl surface-subtle theme-border border flex items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-semibold text-slate-900 dark:text-slate-100">Autopilot Globale</div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                  {isDemoSession
                    ? 'Disattivato (Demo)'
                    : autopilot?.enabled
                      ? `Attivo · ${autopilot.cyclesCompleted} cicli`
                      : 'Fermo'}
                </div>
              </div>
              <button
                type="button"
                disabled={autopilotBusy || isDemoSession}
                onClick={() => handleAutopilotAction(autopilot?.enabled ? 'stop' : 'start')}
                className={`min-h-[40px] px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 ${
                  isDemoSession
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed opacity-75'
                    : autopilot?.enabled
                      ? 'bg-red-600 text-white'
                      : 'theme-accent-btn text-white'
                }`}
              >
                {isDemoSession ? 'Disattivato' : autopilot?.enabled ? 'Stop Autopilot' : 'Avvia Autopilot'}
              </button>
            </div>

            {/* Backup & Save Menu */}
            <LocalSaveMenu variant="sidebar" language={language} backup={backupManager} />

            <div className="pt-2 border-t theme-border flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400 truncate">
                Utente: <span className="font-semibold text-slate-800 dark:text-slate-200">{authUser}</span>
              </span>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                Esci
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Profit & Goal Interactive Modal (Circle Gauge + Linear Bar + History) */}
      <ProfitModal
        open={profitModalOpen}
        profitState={profitState}
        onClose={() => setProfitModalOpen(false)}
        onSave={handleSaveProfit}
      />

      {/* Business Slide-Over Detail Drawer */}
      {selectedBusiness && (
        <BusinessDetailDrawer
          business={selectedBusiness}
          onClose={() => setSelectedBusiness(null)}
          onUpdated={handleBusinessUpdated}
          onDeleted={handleBusinessDeleted}
          onNavigateOutreach={(id) => {
            setPreselectedBizId(id);
            setOutreachMode('drafts');
            setSelectedBusiness(null);
            setActiveTab('outreach');
          }}
          onNavigateProposal={(id) => {
            setPreselectedBizId(id);
            setSelectedBusiness(null);
            setActiveTab('proposals');
          }}
          onNavigateSalesCall={(id, filter = 'a_plus') => {
            setPreselectedBizId(id);
            setSelectedBusiness(null);
            openSalesFullscreen(filter);
          }}
        />
      )}

      {!cookieConsent && (
        <CookieConsentBanner
          attention={cookieAttention}
          onAccepted={(record) => {
            setCookieAttention(false);
            setCookieConsent(record);
          }}
          onOpenLegalDoc={(docId) => setLegalModalDoc(docId)}
        />
      )}

      <LegalDocsModal
        open={legalModalDoc !== null}
        initialDocId={legalModalDoc ?? 'privacy'}
        onClose={() => setLegalModalDoc(null)}
      />
    </div>
  );
}
