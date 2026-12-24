import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  CheckCircle2,
  Mail,
  ShieldCheck,
  AlertTriangle,
  Send,
  Download,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Eye,
  X,
  Phone,
  Play,
  Pause,
  Square,
  RotateCcw,
  Search,
  Globe,
  Archive,
} from 'lucide-react';
import type {
  AutoDraftQueueStatus,
  BusinessRecord,
  OutreachLanguageOption,
  OutreachMessage,
  OutreachPriceMode,
  OutreachWorkspaceMode,
  SalesCallFilter,
  SmtpStatusInfo,
  ThemePreference,
  TimeOfDayPhase,
  WarmupBatchPlan,
} from '../types';
import { safeFetchJson } from '../utils/safeFetch';
import { downloadProtectedFile } from '../utils/authClient';
import { SalesCallPanel } from '../components/SalesCallPanel';
import { SalesDismissedPanel } from '../components/SalesDismissedPanel';

interface OutreachViewProps {
  businesses: BusinessRecord[];
  preselectedBusinessId?: string;
  initialMode?: OutreachWorkspaceMode;
  initialSalesFilter?: SalesCallFilter;
  refreshSignal?: number;
  themePreference?: ThemePreference;
  activePhase?: TimeOfDayPhase;
  autoPhase?: TimeOfDayPhase;
  onChangeThemePreference?: (pref: ThemePreference) => void;
  onSelectBusiness?: (b: BusinessRecord) => void;
  onModeChange?: (mode: OutreachWorkspaceMode) => void;
  onExitSalesFullScreen?: () => void;
  onRefreshAll: () => void;
}

type MsgFilterTab = 'all' | 'pending_approval' | 'approved' | 'queued_or_sent' | 'error';

interface OutreachServerCounts {
  total: number;
  pending_approval: number;
  approved: number;
  queued_or_sent: number;
  error: number;
}

interface OutreachCountryOption {
  value: string;
  code?: string;
  count: number;
}

interface ExactLeadOption {
  id: string;
  name: string;
  city: string;
  country: string;
  country_code: string;
  email: string;
  phone: string;
  category: string;
  presence_category: string;
  lead_score: number;
  message_id?: string;
  message_status?: string;
}

const CLIENT_COUNTRY_GROUPS: Array<{ canonical: string; code: string; aliases: string[] }> = [
  { canonical: 'Italia', code: 'ITA', aliases: ['italia', 'italy', 'ita', 'it'] },
  {
    canonical: 'Stati Uniti',
    code: 'USA',
    aliases: ["stati uniti d'america", 'stati uniti', 'united states', 'united states of america', 'usa', 'us'],
  },
  { canonical: 'Germania', code: 'DEU', aliases: ['germania', 'germany', 'deutschland', 'deu', 'de'] },
  {
    canonical: 'Svizzera',
    code: 'CHE',
    aliases: ['svizzera', 'switzerland', 'schweiz', 'suisse', 'schweiz/suisse/svizzera/svizra', 'che', 'ch'],
  },
  { canonical: 'Canada', code: 'CAN', aliases: ['canada', 'can', 'ca'] },
  { canonical: 'Francia', code: 'FRA', aliases: ['francia', 'france', 'fra', 'fr'] },
  {
    canonical: 'Regno Unito',
    code: 'GBR',
    aliases: ['regno unito', 'united kingdom', 'great britain', 'uk', 'gb', 'gbr', 'inghilterra'],
  },
  { canonical: 'Paesi Bassi', code: 'NLD', aliases: ['paesi bassi', 'netherlands', 'nederland', 'olanda', 'nld', 'nl'] },
  { canonical: 'Irlanda', code: 'IRL', aliases: ['irlanda', 'ireland', 'éire / ireland', 'eire', 'irl', 'ie'] },
  {
    canonical: 'Belgio',
    code: 'BEL',
    aliases: ['belgio', 'belgium', 'belgië / belgique / belgien', 'belgie', 'belgique', 'bel', 'be'],
  },
  { canonical: 'Austria', code: 'AUT', aliases: ['austria', 'österreich', 'osterreich', 'aut', 'at'] },
  { canonical: 'Australia', code: 'AUS', aliases: ['australia', 'aus', 'au'] },
  { canonical: 'Svezia', code: 'SWE', aliases: ['svezia', 'sweden', 'sverige', 'swe', 'se'] },
  { canonical: 'Norvegia', code: 'NOR', aliases: ['norvegia', 'norway', 'norge', 'nor', 'no'] },
  { canonical: 'Finlandia', code: 'FIN', aliases: ['finlandia', 'finland', 'suomi', 'fin', 'fi'] },
  { canonical: 'Danimarca', code: 'DNK', aliases: ['danimarca', 'denmark', 'danmark', 'dnk', 'dk'] },
  { canonical: 'Nuova Zelanda', code: 'NZL', aliases: ['nuova zelanda', 'new zealand', 'new zealand / aotearoa', 'nzl', 'nz'] },
  { canonical: 'Lussemburgo', code: 'LUX', aliases: ['lussemburgo', 'luxembourg', 'lëtzebuerg', 'lux', 'lu'] },
  {
    canonical: 'Emirati Arabi Uniti',
    code: 'ARE',
    aliases: ['emirati arabi uniti', 'united arab emirates', 'uae', 'dubai', 'الإمارات العربية المتحدة', 'are', 'ae'],
  },
  { canonical: 'Singapore', code: 'SGP', aliases: ['singapore', 'sgp', 'sg'] },
  { canonical: 'Giappone', code: 'JPN', aliases: ['giappone', 'japan', '日本', 'jpn', 'jp'] },
  { canonical: 'Corea del Sud', code: 'KOR', aliases: ['corea del sud', 'south korea', '대한민국', 'korea', 'kor', 'kr'] },
  { canonical: 'Spagna', code: 'ESP', aliases: ['spagna', 'spain', 'españa', 'espana', 'esp', 'es'] },
];

const CLIENT_COUNTRY_MAP = new Map<string, { canonical: string; code: string }>();
for (const g of CLIENT_COUNTRY_GROUPS) {
  CLIENT_COUNTRY_MAP.set(g.canonical.toLowerCase(), { canonical: g.canonical, code: g.code });
  CLIENT_COUNTRY_MAP.set(g.code.toLowerCase(), { canonical: g.canonical, code: g.code });
  for (const a of g.aliases) {
    CLIENT_COUNTRY_MAP.set(a.toLowerCase(), { canonical: g.canonical, code: g.code });
  }
}

function normalizeCountryClient(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  return CLIENT_COUNTRY_MAP.get(clean.toLowerCase())?.canonical || clean;
}

function getCountryCodeClient(raw: string, explicitCode?: string): string {
  if (explicitCode && explicitCode.trim()) return explicitCode.trim().toUpperCase();
  const clean = String(raw || '').trim();
  if (!clean) return '';
  return (
    CLIENT_COUNTRY_MAP.get(clean.toLowerCase())?.code ||
    clean.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() ||
    'INT'
  );
}

function buildGmailComposeUrl(to: string, subject: string, body: string, authUser?: string): string {
  const params = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to: to.trim(),
    su: subject,
    body,
  });
  if (authUser && authUser.trim()) {
    params.set('authuser', authUser.trim());
  }
  return `https://mail.google.com/mail/?${params.toString()}`;
}

function buildMailtoUrl(to: string, subject: string, body: string): string {
  return `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export const OutreachView: React.FC<OutreachViewProps> = ({
  businesses,
  preselectedBusinessId,
  initialMode = 'drafts',
  initialSalesFilter,
  refreshSignal = 0,
  themePreference,
  activePhase,
  autoPhase,
  onChangeThemePreference,
  onSelectBusiness,
  onModeChange,
  onExitSalesFullScreen,
  onRefreshAll,
}) => {
  const [workspaceMode, setWorkspaceMode] = useState<OutreachWorkspaceMode>(initialMode);
  const [salesDismissedCount, setSalesDismissedCount] = useState<number>(0);
  const [messages, setMessages] = useState<OutreachMessage[]>([]);
  const [serverCounts, setServerCounts] = useState<OutreachServerCounts>({
    total: 0,
    pending_approval: 0,
    approved: 0,
    queued_or_sent: 0,
    error: 0,
  });
  const [smtpStatus, setSmtpStatus] = useState<SmtpStatusInfo | null>(null);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpTestResult, setSmtpTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [warmupPlan, setWarmupPlan] = useState<WarmupBatchPlan | null>(null);
  const [warmupBatchSize, setWarmupBatchSize] = useState<number>(10);
  const [warmupSizeEdited, setWarmupSizeEdited] = useState<boolean>(false);
  const [warmupMinScore, setWarmupMinScore] = useState<number>(0);
  const [warmupCategory, setWarmupCategory] = useState<string>('');
  const [warmupPresenceScope, setWarmupPresenceScope] = useState<string>('');
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [countryPickerExpanded, setCountryPickerExpanded] = useState<boolean>(false);
  const [outreachCountries, setOutreachCountries] = useState<OutreachCountryOption[]>([]);
  const [exactLeadQuery, setExactLeadQuery] = useState<string>('');
  const [debouncedExactLeadQuery, setDebouncedExactLeadQuery] = useState<string>('');
  const [leadSearchResults, setLeadSearchResults] = useState<ExactLeadOption[]>([]);
  const [leadSearchLoading, setLeadSearchLoading] = useState<boolean>(false);
  const [leadSearchOpen, setLeadSearchOpen] = useState<boolean>(false);
  const [generatingLeadId, setGeneratingLeadId] = useState<string>('');
  const [selectedExactLeads, setSelectedExactLeads] = useState<ExactLeadOption[]>([]);
  const [listSearchQuery, setListSearchQuery] = useState<string>('');
  const [debouncedListSearch, setDebouncedListSearch] = useState<string>('');
  const leadPickerRef = useRef<HTMLDivElement | null>(null);
  const [warmupGdprConfirm, setWarmupGdprConfirm] = useState<boolean>(false);
  const [warmupSending, setWarmupSending] = useState<boolean>(false);
  const [warmupFeedback, setWarmupFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [warmupPreviewQueue, setWarmupPreviewQueue] = useState<OutreachMessage[]>([]);
  const [warmupPreviewIndex, setWarmupPreviewIndex] = useState<number>(0);
  const [warmupPreviewSubject, setWarmupPreviewSubject] = useState<string>('');
  const [warmupPreviewBody, setWarmupPreviewBody] = useState<string>('');
  const [warmupPreviewBusy, setWarmupPreviewBusy] = useState<boolean>(false);
  const [warmupSentInBatch, setWarmupSentInBatch] = useState<number>(0);
  const [warmupSkippedInBatch, setWarmupSkippedInBatch] = useState<number>(0);
  const [autoDraftStatus, setAutoDraftStatus] = useState<AutoDraftQueueStatus | null>(null);
  const [autoDraftBusy, setAutoDraftBusy] = useState(false);

  const [selectedBizId, setSelectedBizId] = useState(preselectedBusinessId || '');
  const [language, setLanguage] = useState<OutreachLanguageOption>('auto');
  const [priceMode, setPriceMode] = useState<OutreachPriceMode>('auto');
  const [channel, setChannel] = useState<'email' | 'contact_form' | 'social'>('email');
  const [generating, setGenerating] = useState(false);

  // Bulk draft generation from filter
  const [bulkPreset, setBulkPreset] = useState<
    'a_plus' | 'all_uncontacted' | 'score_75' | 'score_60' | 'no_site_or_outdated'
  >('a_plus');
  const [bulkGenerating, setBulkGenerating] = useState(false);

  // Bulk message selection & approval/send
  const [msgFilter, setMsgFilter] = useState<MsgFilterTab>('all');
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(new Set());
  const [bulkGdprConfirm, setBulkGdprConfirm] = useState(false);
  const [bulkActionBusy, setBulkActionBusy] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState('');

  // Guided 1-click Gmail/Client queue when SMTP is not configured
  const [guidedQueue, setGuidedQueue] = useState<OutreachMessage[]>([]);
  const [guidedIndex, setGuidedIndex] = useState(0);
  const [guidedOrigin, setGuidedOrigin] = useState<'warmup' | 'bulk'>('warmup');

  // Single editor state
  const [activeMsg, setActiveMsg] = useState<OutreachMessage | null>(null);
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [gdprChecked, setGdprChecked] = useState(false);
  const [humanApproved, setHumanApproved] = useState(false);
  const [followUpDate, setFollowUpDate] = useState('');
  const [replyNotes, setReplyNotes] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    setWorkspaceMode(initialMode);
  }, [initialMode]);

  const eligibleBusinesses = useMemo(() => {
    const selectedSet = new Set(selectedCountries.map((c) => normalizeCountryClient(c).toLowerCase()));
    return businesses.filter((b) => {
      if (b.do_not_contact || b.crm_status === 'Da non ricontattare') return false;
      if (selectedSet.size > 0) {
        const bizCountry = normalizeCountryClient(b.country || '').toLowerCase();
        if (!selectedSet.has(bizCountry)) return false;
      }
      return true;
    });
  }, [businesses, selectedCountries]);

  const existingMsgBizIds = new Set(
    messages
      .filter((m) => ['draft', 'pending_approval', 'approved', 'queued', 'sent'].includes(m.status))
      .map((m) => m.business_id)
  );

  const bulkTargetBusinesses = eligibleBusinesses.filter((b) => {
    if (existingMsgBizIds.has(b.id)) return false;
    if (bulkPreset === 'a_plus') return b.lead_score > 95;
    if (bulkPreset === 'score_75') return b.lead_score >= 75;
    if (bulkPreset === 'score_60') return b.lead_score >= 60;
    if (bulkPreset === 'no_site_or_outdated') {
      return ['A', 'B', 'D', 'E', 'F', 'G'].includes(b.presence_category);
    }
    return true;
  });

  const filteredMessages = messages.filter((m) => {
    if (msgFilter === 'pending_approval') return m.status === 'pending_approval' || m.status === 'draft';
    if (msgFilter === 'approved') return m.status === 'approved';
    if (msgFilter === 'queued_or_sent') return m.status === 'queued' || m.status === 'sent' || m.status === 'replied';
    if (msgFilter === 'error') return m.status === 'error';
    return true;
  });

  const availableCountryOptions = useMemo<OutreachCountryOption[]>(() => {
    const source =
      (warmupPlan?.availableCountries && warmupPlan.availableCountries.length > 0
        ? warmupPlan.availableCountries
        : outreachCountries) || [];
    return source.map((item) => ({
      value: item.value,
      code: getCountryCodeClient(item.value, item.code),
      count: item.count,
    }));
  }, [warmupPlan?.availableCountries, outreachCountries]);

  const loadAutoDraftStatus = useCallback(async () => {
    const { ok, data } = await safeFetchJson<AutoDraftQueueStatus>('/api/outreach/auto-draft/status');
    if (ok && data) {
      setAutoDraftStatus(data);
    }
  }, []);

  const buildWarmupQueryString = useCallback(() => {
    const qs = new URLSearchParams();
    if (warmupMinScore > 0) qs.set('min_score', String(warmupMinScore));
    if (warmupCategory) qs.set('category', warmupCategory);
    if (warmupPresenceScope) qs.set('presence_scope', warmupPresenceScope);
    if (selectedCountries.length > 0) qs.set('countries', selectedCountries.join(','));
    if (selectedExactLeads.length > 0) {
      qs.set('business_ids', selectedExactLeads.map((l) => l.id).join(','));
    }
    const s = qs.toString();
    return s ? `?${s}` : '';
  }, [warmupMinScore, warmupCategory, warmupPresenceScope, selectedCountries, selectedExactLeads]);

  const loadWarmupPlanOnly = useCallback(async () => {
    const { ok, data } = await safeFetchJson<WarmupBatchPlan>(
      `/api/outreach/warmup-batch/plan${buildWarmupQueryString()}`
    );
    if (ok && data) {
      setWarmupPlan(data);
    }
  }, [buildWarmupQueryString]);

  const loadMessages = useCallback(
    async (filterOverride?: MsgFilterTab) => {
      const activeFilter = filterOverride ?? msgFilter;
      const listQs = new URLSearchParams({ limit: '500' });
      if (activeFilter !== 'all') listQs.set('status', activeFilter);
      if (selectedCountries.length > 0) listQs.set('countries', selectedCountries.join(','));
      if (debouncedListSearch.trim()) listQs.set('q', debouncedListSearch.trim());

      const [msgRes, smtpRes, autoRes, planRes, dismissedRes] = await Promise.all([
        safeFetchJson<{
          messages?: OutreachMessage[];
          counts?: OutreachServerCounts;
          availableCountries?: OutreachCountryOption[];
        }>(`/api/outreach?${listQs.toString()}`),
        safeFetchJson<SmtpStatusInfo>('/api/outreach/smtp-status'),
        safeFetchJson<AutoDraftQueueStatus>('/api/outreach/auto-draft/status'),
        safeFetchJson<WarmupBatchPlan>(`/api/outreach/warmup-batch/plan${buildWarmupQueryString()}`),
        safeFetchJson<{ count?: number }>('/api/sales-calls/dismissed'),
      ]);
      if (msgRes.ok && msgRes.data) {
        setMessages(msgRes.data.messages || []);
        if (msgRes.data.counts) {
          setServerCounts(msgRes.data.counts);
        }
        if (Array.isArray(msgRes.data.availableCountries)) {
          setOutreachCountries(msgRes.data.availableCountries);
        }
      }
      if (smtpRes.ok && smtpRes.data) {
        setSmtpStatus(smtpRes.data);
      }
      if (autoRes.ok && autoRes.data) {
        setAutoDraftStatus(autoRes.data);
      }
      if (planRes.ok && planRes.data) {
        setWarmupPlan(planRes.data);
        if (!warmupSizeEdited && planRes.data.recommendedBatchSize > 0) {
          setWarmupBatchSize(planRes.data.recommendedBatchSize);
        }
      }
      if (dismissedRes.ok && dismissedRes.data) {
        setSalesDismissedCount(Number(dismissedRes.data.count || 0));
      }
    },
    [msgFilter, selectedCountries, debouncedListSearch, warmupSizeEdited, buildWarmupQueryString]
  );

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedExactLeadQuery(exactLeadQuery.trim()), 200);
    return () => clearTimeout(timer);
  }, [exactLeadQuery]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedListSearch(listSearchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [listSearchQuery]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (leadPickerRef.current && !leadPickerRef.current.contains(e.target as Node)) {
        setLeadSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!leadSearchOpen && !debouncedExactLeadQuery) return;
    let cancelled = false;
    const runSearch = async () => {
      setLeadSearchLoading(true);
      try {
        const qs = new URLSearchParams({ limit: '30' });
        if (debouncedExactLeadQuery) qs.set('q', debouncedExactLeadQuery);
        if (selectedCountries.length > 0) qs.set('countries', selectedCountries.join(','));
        const { ok, data } = await safeFetchJson<{ leads?: ExactLeadOption[] }>(
          `/api/outreach/search-leads?${qs.toString()}`
        );
        if (!cancelled && ok && data) {
          setLeadSearchResults(data.leads || []);
        }
      } finally {
        if (!cancelled) setLeadSearchLoading(false);
      }
    };
    void runSearch();
    return () => {
      cancelled = true;
    };
  }, [leadSearchOpen, debouncedExactLeadQuery, selectedCountries]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    loadWarmupPlanOnly();
  }, [loadWarmupPlanOnly]);

  // Poll live while SMTP queue or Auto-Draft background preparation is active
  useEffect(() => {
    const hasQueued = messages.some((m) => m.status === 'queued');
    const autoRunning = Boolean(autoDraftStatus?.running);
    if (!hasQueued && !autoRunning) return;

    let ticks = 0;
    const id = setInterval(() => {
      ticks += 1;
      if (autoRunning) {
        loadAutoDraftStatus();
        if (ticks % 2 === 0) {
          loadMessages();
        }
      } else {
        loadMessages();
        onRefreshAll();
      }
    }, 2000);
    return () => clearInterval(id);
  }, [messages, autoDraftStatus?.running, loadAutoDraftStatus, loadMessages, onRefreshAll]);

  useEffect(() => {
    if (preselectedBusinessId) {
      setSelectedBizId(preselectedBusinessId);
    } else if (!selectedBizId && eligibleBusinesses.length > 0) {
      setSelectedBizId(eligibleBusinesses[0].id);
    }
  }, [preselectedBusinessId, eligibleBusinesses.length]);

  const handleAutoDraftAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    setAutoDraftBusy(true);
    try {
      const { ok, data } = await safeFetchJson<AutoDraftQueueStatus>(`/api/outreach/auto-draft/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: action === 'start' ? JSON.stringify({ language, price_mode: priceMode }) : undefined,
      });
      if (ok && data) {
        setAutoDraftStatus(data);
        await loadMessages();
        onRefreshAll();
      }
    } finally {
      setAutoDraftBusy(false);
    }
  };

  const selectMessage = (m: OutreachMessage) => {
    setActiveMsg(m);
    setEditSubject(m.subject);
    setEditBody(m.body);
    setGdprChecked(Boolean(m.gdpr_checked));
    setHumanApproved(Boolean(m.human_approved));
    setFollowUpDate(m.follow_up_date || '');
    setReplyNotes(m.reply_notes || '');
    setFeedback('');
  };

  const handleGenerateSingle = async () => {
    if (!selectedBizId) return;
    setGenerating(true);
    setFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{
        message?: OutreachMessage;
        languageUsed?: string;
        priceDecisionReason?: string;
      }>('/api/outreach/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ business_id: selectedBizId, language, channel, price_mode: priceMode }),
      });
      if (ok && data?.message) {
        await loadMessages();
        selectMessage(data.message);
        onRefreshAll();
        const langBadge = data.languageUsed ? `Lingua ${String(data.languageUsed).toUpperCase()}` : '';
        const priceNote = data.priceDecisionReason ? ` · ${data.priceDecisionReason}` : '';
        setFeedback(
          `Bozza generata (${langBadge}${priceNote}). Spunta verifica GDPR e approvazione per inviare.`
        );
      } else {
        setFeedback(error || 'Errore nella generazione');
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleBulkGenerateFiltered = async () => {
    if (bulkTargetBusinesses.length === 0) return;
    setBulkGenerating(true);
    setBulkFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{ createdCount?: number; skippedCount?: number }>(
        '/api/outreach/bulk-generate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            business_ids: bulkTargetBusinesses.slice(0, 1500).map((b) => b.id),
            language,
            channel,
            price_mode: priceMode,
          }),
        }
      );
      if (ok && data) {
        await loadMessages();
        onRefreshAll();
        setBulkFeedback(
          `Generate ${data.createdCount ?? 0} bozze personalizzate in blocco (${data.skippedCount ?? 0} saltate). Nessuna email inviata automaticamente: selezionale per approvare.`
        );
      } else {
        setBulkFeedback(error || 'Errore generazione in blocco');
      }
    } finally {
      setBulkGenerating(false);
    }
  };

  const toggleMsgSelect = (id: string) => {
    setSelectedMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredSelected =
    filteredMessages.length > 0 && filteredMessages.every((m) => selectedMsgIds.has(m.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedMsgIds(new Set());
    } else {
      setSelectedMsgIds(new Set(filteredMessages.map((m) => m.id)));
    }
  };

  const handleBulkApprove = async () => {
    if (selectedMsgIds.size === 0 || !bulkGdprConfirm) return;
    setBulkActionBusy(true);
    setBulkFeedback('');
    try {
      const { ok, data, error } = await safeFetchJson<{ approvedCount?: number }>('/api/outreach/bulk-approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message_ids: Array.from(selectedMsgIds),
          gdpr_checked: true,
        }),
      });
      if (ok && data) {
        await loadMessages();
        setBulkFeedback(
          smtpStatus?.configured
            ? `${data.approvedCount ?? 0} messaggi approvati. Clicca "Invia Selezionati" per spedire via SMTP.`
            : `${data.approvedCount ?? 0} messaggi approvati. Clicca "Invia Selezionati (Gmail 1-Clic)" per aprire e inviare rapidamente o esporta il CSV.`
        );
      } else {
        setBulkFeedback(error || 'Errore approvazione in blocco');
      }
    } finally {
      setBulkActionBusy(false);
    }
  };

  const handleUnifiedBulkSend = async () => {
    if (selectedMsgIds.size === 0) return;

    if (smtpStatus?.configured) {
      setBulkActionBusy(true);
      setBulkFeedback('');
      try {
        const { ok, data, error } = await safeFetchJson<{ queuedCount?: number; skippedCount?: number }>(
          '/api/outreach/bulk-send',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message_ids: Array.from(selectedMsgIds),
            }),
          }
        );
        if (ok && data) {
          await loadMessages();
          onRefreshAll();
          setBulkFeedback(
            `Accodati ${data.queuedCount ?? 0} invii email reali via SMTP (${data.skippedCount ?? 0} esclusi perché privi di email valida o approvazione).`
          );
          setSelectedMsgIds(new Set());
        } else {
          setBulkFeedback(error || 'Impossibile inviare via SMTP');
        }
      } finally {
        setBulkActionBusy(false);
      }
      return;
    }

    const selectedMsgs = messages.filter((m) => selectedMsgIds.has(m.id));
    const readyWithEmail = selectedMsgs.filter(
      (m) => Boolean(m.gdpr_checked) && Boolean(m.human_approved) && Boolean(m.business_email?.trim())
    );

    if (readyWithEmail.length === 0) {
      setBulkFeedback(
        'Nessuno dei messaggi selezionati è approvato con email destinatario valida. Approva prima i messaggi (o verifica che il lead abbia una email).'
      );
      return;
    }

    setGuidedQueue(readyWithEmail);
    setGuidedIndex(0);
    setGuidedOrigin('bulk');
    setBulkFeedback(
      `Coda rapida pronta per ${readyWithEmail.length} destinatari: clicca "Invia con Gmail" su ciascuno per spedire dalla tua casella senza configurare SMTP.`
    );
  };

  const handleMarkSentById = async (msg: OutreachMessage, customSubject?: string, customBody?: string) => {
    const { ok, data } = await safeFetchJson<{ message?: OutreachMessage }>(`/api/outreach/${msg.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: customSubject ?? msg.subject,
        body: customBody ?? msg.body,
        gdpr_checked: true,
        human_approved: true,
        status: 'sent',
      }),
    });
    if (ok) {
      await loadMessages();
      onRefreshAll();
      if (activeMsg?.id === msg.id && data?.message) {
        selectMessage(data.message);
      }
    }
  };

  const handleSingleRowQuickSend = async (e: React.MouseEvent, msg: OutreachMessage) => {
    e.stopPropagation();
    if (smtpStatus?.configured) {
      const { ok, error } = await safeFetchJson('/api/outreach/bulk-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_ids: [msg.id] }),
      });
      if (ok) {
        await loadMessages();
        onRefreshAll();
        setBulkFeedback(`Email per ${msg.business_name} accodata per invio SMTP.`);
      } else if (error) {
        setBulkFeedback(error);
      }
      return;
    }
    await handleMarkSentById(msg);
  };

  const handleGuidedNext = async (markCurrentAsSent: boolean) => {
    const current = guidedQueue[guidedIndex];
    if (markCurrentAsSent && current) {
      await handleMarkSentById(current);
    }
    if (guidedIndex + 1 < guidedQueue.length) {
      setGuidedIndex(guidedIndex + 1);
    } else {
      setGuidedQueue([]);
      setGuidedIndex(0);
      setSelectedMsgIds(new Set());
      if (guidedOrigin === 'warmup') {
        setWarmupFeedback({
          ok: true,
          text: 'Blocco anti-spam completato: tutte le email del blocco sono state elaborate.',
        });
      } else {
        setBulkFeedback('Coda rapida completata: tutti gli invii elaborati.');
      }
    }
  };

  const handleExportCsvUrl = () => {
    if (selectedMsgIds.size > 0) {
      return `/api/outreach/export-csv?ids=${encodeURIComponent(Array.from(selectedMsgIds).join(','))}`;
    }
    return '/api/outreach/export-csv';
  };

  const handleUpdateMessage = async (nextStatus?: OutreachMessage['status']) => {
    if (!activeMsg) return;
    setFeedback('');
    const { ok, data, error } = await safeFetchJson<{ message?: OutreachMessage }>(`/api/outreach/${activeMsg.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: editSubject,
        body: editBody,
        gdpr_checked: gdprChecked,
        human_approved: humanApproved,
        follow_up_date: followUpDate,
        reply_notes: replyNotes,
        ...(nextStatus ? { status: nextStatus } : {}),
      }),
    });
    if (ok && data?.message) {
      await loadMessages();
      selectMessage(data.message);
      onRefreshAll();
      setFeedback(nextStatus ? `Stato aggiornato a: ${nextStatus}` : 'Bozza salvata');
    } else {
      setFeedback(error || 'Impossibile aggiornare il messaggio');
    }
  };

  const handleEditorSmtpSend = async () => {
    if (!activeMsg) return;
    if (!gdprChecked || !humanApproved) {
      setFeedback('Spunta entrambe le caselle di verifica GDPR e approvazione umana prima di inviare.');
      return;
    }
    setFeedback('');
    const saveRes = await safeFetchJson(`/api/outreach/${activeMsg.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: editSubject,
        body: editBody,
        gdpr_checked: true,
        human_approved: true,
        follow_up_date: followUpDate,
        reply_notes: replyNotes,
        status: 'approved',
      }),
    });
    if (!saveRes.ok) {
      setFeedback(saveRes.error || 'Errore salvataggio approvazione');
      return;
    }

    const sendRes = await safeFetchJson('/api/outreach/bulk-send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_ids: [activeMsg.id] }),
    });
    await loadMessages();
    onRefreshAll();
    if (sendRes.ok) {
      setFeedback('Email accodata ed in invio via server SMTP.');
    } else {
      setFeedback(sendRes.error || 'Errore accodamento SMTP');
    }
  };

  const handleTestSmtpBot = async () => {
    setSmtpTesting(true);
    setSmtpTestResult(null);
    try {
      const { ok, data, error } = await safeFetchJson<{ ok: boolean; message: string }>(
        '/api/outreach/smtp-test',
        { method: 'POST' }
      );
      if (ok && data) {
        setSmtpTestResult({ ok: data.ok, message: data.message });
      } else {
        setSmtpTestResult({
          ok: false,
          message: error || 'Impossibile verificare la connessione SMTP del bot.',
        });
      }
      await loadMessages();
    } finally {
      setSmtpTesting(false);
    }
  };

  const syncPreviewFields = (list: OutreachMessage[], idx: number) => {
    const item = list[idx];
    if (item) {
      setWarmupPreviewSubject(item.subject || '');
      setWarmupPreviewBody(item.body || '');
    } else {
      setWarmupPreviewSubject('');
      setWarmupPreviewBody('');
    }
  };

  const toggleCountrySelection = (countryName: string) => {
    setSelectedCountries((prev) => {
      if (prev.includes(countryName)) {
        return prev.filter((c) => c !== countryName);
      }
      return [...prev, countryName];
    });
  };

  const openLeadDraftInEditor = async (lead: ExactLeadOption) => {
    const localMatch = messages.find((m) => m.id === lead.message_id || m.business_id === lead.id);
    if (localMatch) {
      selectMessage(localMatch);
      return;
    }
    const qs = new URLSearchParams({ limit: '50', q: lead.email || lead.name });
    const { ok, data } = await safeFetchJson<{ messages?: OutreachMessage[] }>(`/api/outreach?${qs.toString()}`);
    if (ok && data?.messages) {
      const found = data.messages.find((m) => m.business_id === lead.id || (lead.message_id && m.id === lead.message_id));
      if (found) {
        selectMessage(found);
      }
    }
  };

  const handleToggleExactLead = (lead: ExactLeadOption) => {
    setSelectedBizId(lead.id);
    setSelectedExactLeads((prev) => {
      if (prev.some((l) => l.id === lead.id)) {
        return prev.filter((l) => l.id !== lead.id);
      }
      return [...prev, lead];
    });
    if (lead.message_id) {
      void openLeadDraftInEditor(lead);
    }
  };

  const handleGenerateForExactLead = async (lead: ExactLeadOption) => {
    setGeneratingLeadId(lead.id);
    setWarmupFeedback(null);
    try {
      const { ok, data, error } = await safeFetchJson<{
        message?: OutreachMessage;
        languageUsed?: string;
        priceDecisionReason?: string;
      }>('/api/outreach/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ business_id: lead.id, language, channel, price_mode: priceMode }),
      });
      if (ok && data?.message) {
        const updatedLead: ExactLeadOption = {
          ...lead,
          message_id: data.message.id,
          message_status: data.message.status,
        };
        setSelectedBizId(lead.id);
        setSelectedExactLeads((prev) => {
          const exists = prev.some((l) => l.id === lead.id);
          return exists ? prev.map((l) => (l.id === lead.id ? updatedLead : l)) : [...prev, updatedLead];
        });
        setLeadSearchResults((prev) => prev.map((l) => (l.id === lead.id ? updatedLead : l)));
        await loadMessages();
        selectMessage(data.message);
        onRefreshAll();
        setWarmupFeedback({
          ok: true,
          text: `Bozza generata e selezionata per ${lead.name} (${lead.country_code}).`,
        });
      } else {
        setWarmupFeedback({ ok: false, text: error || 'Impossibile generare la bozza per questo lead.' });
      }
    } finally {
      setGeneratingLeadId('');
    }
  };

  const handleLoadWarmupPreview = async () => {
    if (warmupSending) return;
    setWarmupSending(true);
    setWarmupFeedback(null);
    try {
      const exactIds = selectedExactLeads.map((l) => l.id);
      const { ok, data, error } = await safeFetchJson<{
        count: number;
        messages: OutreachMessage[];
        plan: WarmupBatchPlan;
        error?: string;
      }>('/api/outreach/warmup-batch/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batch_size: exactIds.length > 0 ? Math.max(1, exactIds.length) : warmupBatchSize,
          min_score: exactIds.length > 0 ? 0 : warmupMinScore,
          category: exactIds.length > 0 ? '' : warmupCategory,
          presence_scope: exactIds.length > 0 ? '' : warmupPresenceScope,
          countries: selectedCountries,
          ...(exactIds.length > 0 ? { business_ids: exactIds } : {}),
        }),
      });

      if (ok && data && data.messages.length > 0) {
        setWarmupPlan(data.plan);
        setWarmupPreviewQueue(data.messages);
        setWarmupPreviewIndex(0);
        setWarmupSentInBatch(0);
        setWarmupSkippedInBatch(0);
        syncPreviewFields(data.messages, 0);
        setWarmupFeedback({
          ok: true,
          text: `Caricate ${data.messages.length} email ordinate per priorità. Controlla ogni email qui sotto prima di inviarla (nessuna è ancora partita).`,
        });
      } else {
        setWarmupPreviewQueue([]);
        setWarmupFeedback({
          ok: false,
          text: error || data?.error || 'Nessuna email disponibile con questi filtri.',
        });
      }
    } finally {
      setWarmupSending(false);
    }
  };

  const advancePreviewStep = (sentDelta: number, skippedDelta: number) => {
    const nextSent = warmupSentInBatch + sentDelta;
    const nextSkipped = warmupSkippedInBatch + skippedDelta;
    setWarmupSentInBatch(nextSent);
    setWarmupSkippedInBatch(nextSkipped);

    if (warmupPreviewIndex + 1 < warmupPreviewQueue.length) {
      const nextIdx = warmupPreviewIndex + 1;
      setWarmupPreviewIndex(nextIdx);
      syncPreviewFields(warmupPreviewQueue, nextIdx);
    } else {
      setWarmupPreviewQueue([]);
      setWarmupPreviewIndex(0);
      setWarmupFeedback({
        ok: true,
        text: `Revisione blocco completata: ${nextSent} email inviate/accodate, ${nextSkipped} saltate.`,
      });
    }
  };

  const handlePreviewSaveDraft = async () => {
    const current = warmupPreviewQueue[warmupPreviewIndex];
    if (!current || warmupPreviewBusy) return;
    setWarmupPreviewBusy(true);
    try {
      const { ok, error } = await safeFetchJson(`/api/outreach/${current.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: warmupPreviewSubject,
          body: warmupPreviewBody,
        }),
      });
      if (ok) {
        const updated = warmupPreviewQueue.map((m, i) =>
          i === warmupPreviewIndex ? { ...m, subject: warmupPreviewSubject, body: warmupPreviewBody } : m
        );
        setWarmupPreviewQueue(updated);
        setWarmupFeedback({
          ok: true,
          text: `Modifica salvata per ${current.business_name}. Puoi inviarla quando sei pronto.`,
        });
        await loadMessages();
      } else {
        setWarmupFeedback({ ok: false, text: error || 'Errore nel salvataggio modifica.' });
      }
    } finally {
      setWarmupPreviewBusy(false);
    }
  };

  const handlePreviewSendOne = async (deliveryMode: 'smtp' | 'gmail_marked') => {
    const current = warmupPreviewQueue[warmupPreviewIndex];
    if (!current || warmupPreviewBusy) return;
    if (!warmupGdprConfirm) {
      setWarmupFeedback({
        ok: false,
        text: 'Spunta prima la conferma GDPR qui sotto per autorizzare l’invio di questa email.',
      });
      return;
    }

    setWarmupPreviewBusy(true);
    setWarmupFeedback(null);
    try {
      if (deliveryMode === 'smtp') {
        const saveRes = await safeFetchJson(`/api/outreach/${current.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject: warmupPreviewSubject,
            body: warmupPreviewBody,
            gdpr_checked: true,
            human_approved: true,
            status: 'approved',
          }),
        });
        if (!saveRes.ok) {
          setWarmupFeedback({ ok: false, text: saveRes.error || 'Errore approvazione messaggio.' });
          return;
        }

        const sendRes = await safeFetchJson<{ queuedCount?: number; error?: string }>('/api/outreach/bulk-send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message_ids: [current.id] }),
        });
        if (!sendRes.ok || (sendRes.data?.queuedCount || 0) === 0) {
          setWarmupFeedback({
            ok: false,
            text: sendRes.error || sendRes.data?.error || 'Impossibile accodare l’email via SMTP.',
          });
          return;
        }

        await loadMessages();
        onRefreshAll();
        setWarmupFeedback({
          ok: true,
          text: `Email inviata/accodata via SMTP (${activeBotEmail}) a ${current.business_name} (${current.business_email}).`,
        });
        advancePreviewStep(1, 0);
      } else {
        await handleMarkSentById(current, warmupPreviewSubject, warmupPreviewBody);
        setWarmupFeedback({
          ok: true,
          text: `Email aperta in Gmail (${activeBotEmail}) e registrata come inviata per ${current.business_name}.`,
        });
        advancePreviewStep(1, 0);
      }
    } finally {
      setWarmupPreviewBusy(false);
    }
  };

  const handleSendWarmupBatchNow = async (overrideMessageIds?: string[]) => {
    if (warmupSending) return;
    if (!warmupGdprConfirm) {
      setWarmupFeedback({
        ok: false,
        text: 'Spunta prima la casella di verifica GDPR per autorizzare l’invio del blocco.',
      });
      return;
    }

    setWarmupSending(true);
    setWarmupFeedback(null);
    try {
      const exactIds = selectedExactLeads.map((l) => l.id);
      const targetSize =
        overrideMessageIds?.length || (exactIds.length > 0 ? exactIds.length : effectiveWarmupCount || warmupBatchSize);
      const { ok, data, error } = await safeFetchJson<{
        mode: 'smtp' | 'gmail_guided';
        count: number;
        messages: OutreachMessage[];
        plan: WarmupBatchPlan;
        error?: string;
      }>('/api/outreach/warmup-batch/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batch_size: targetSize,
          gdpr_checked: true,
          min_score: exactIds.length > 0 ? 0 : warmupMinScore,
          category: exactIds.length > 0 ? '' : warmupCategory,
          presence_scope: exactIds.length > 0 ? '' : warmupPresenceScope,
          countries: selectedCountries,
          ...(exactIds.length > 0 ? { business_ids: exactIds } : {}),
          ...(overrideMessageIds && overrideMessageIds.length > 0 ? { message_ids: overrideMessageIds } : {}),
        }),
      });

      if (!ok || !data || data.count === 0) {
        setWarmupFeedback({
          ok: false,
          text: error || data?.error || 'Nessuna email pronta trovata per questo blocco.',
        });
        return;
      }

      setWarmupPlan(data.plan);
      setWarmupPreviewQueue([]);
      setWarmupPreviewIndex(0);
      await loadMessages();
      onRefreshAll();

      if (data.mode === 'smtp') {
        setWarmupFeedback({
          ok: true,
          text: `Blocco da ${data.count} email accodato per invio automatico via SMTP (${activeBotEmail}). Puoi seguire l’avanzamento nella lista sotto.`,
        });
      } else {
        setGuidedQueue(data.messages);
        setGuidedIndex(0);
        setGuidedOrigin('warmup');
        setWarmupFeedback({
          ok: true,
          text: `Blocco da ${data.count} email approvato e pronto su ${activeBotEmail}. Usa "Invia con Gmail & Prossimo", esporta il CSV del blocco oppure segna il blocco come inviato.`,
        });
      }
    } finally {
      setWarmupSending(false);
    }
  };

  const handleMarkGuidedBatchAllSent = async () => {
    if (guidedQueue.length === 0 || warmupSending) return;
    setWarmupSending(true);
    try {
      for (const item of guidedQueue) {
        await safeFetchJson(`/api/outreach/${item.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            gdpr_checked: true,
            human_approved: true,
            status: 'sent',
          }),
        });
      }
      const totalMarked = guidedQueue.length;
      setGuidedQueue([]);
      setGuidedIndex(0);
      await loadMessages();
      onRefreshAll();
      setWarmupFeedback({
        ok: true,
        text: `Tutte le ${totalMarked} email del blocco sono state contrassegnate come inviate.`,
      });
    } finally {
      setWarmupSending(false);
    }
  };

  const activeBotEmail = smtpStatus?.botEmail || warmupPlan?.botEmail || 'catoenterprise1o@gmail.com';
  const maxReadyCount = warmupPlan?.readyWithEmailCount ?? 0;
  const maxSelectableCount = maxReadyCount > 0 ? Math.min(2000, maxReadyCount) : 2000;
  const selectedExactReadyCount = selectedExactLeads.filter(
    (l) =>
      Boolean(l.message_id && l.email.trim()) &&
      (!l.message_status || ['draft', 'pending_approval', 'approved'].includes(l.message_status))
  ).length;
  const effectiveWarmupCount =
    selectedExactLeads.length > 0
      ? selectedExactReadyCount
      : maxReadyCount > 0
        ? Math.max(1, Math.min(warmupBatchSize || 10, maxSelectableCount))
        : Math.max(1, Math.min(warmupBatchSize || 10, 2000));
  const selectedCountryCodesLabel = selectedCountries
    .map((c) => getCountryCodeClient(c))
    .filter(Boolean)
    .join(', ');
  const topCountries = availableCountryOptions.slice(0, 8);
  const extraCountries = availableCountryOptions.slice(8);
  const advisedToday = warmupPlan?.recommendedBatchSize || 10;
  const advisoryCapToday = warmupPlan?.dailySafeCap || 40;
  const currentPreviewMsg = warmupPreviewQueue[warmupPreviewIndex] || null;
  const currentGuidedMsg = guidedQueue[guidedIndex] || null;
  const activeCanDirectEmail = Boolean(
    activeMsg && gdprChecked && humanApproved && activeMsg.business_email?.trim()
  );

  const autoProgressPct =
    autoDraftStatus && autoDraftStatus.totalEligible > 0
      ? Math.min(100, Math.round((autoDraftStatus.totalPrepared / autoDraftStatus.totalEligible) * 100))
      : 0;

  const handleSwitchMode = (nextMode: OutreachWorkspaceMode) => {
    setWorkspaceMode(nextMode);
    onModeChange?.(nextMode);
  };

  if (workspaceMode === 'sales_calls') {
    return (
      <SalesCallPanel
        initialFilter={initialSalesFilter}
        preselectedBusinessId={preselectedBusinessId}
        refreshSignal={refreshSignal}
        fullScreen
        themePreference={themePreference}
        activePhase={activePhase}
        autoPhase={autoPhase}
        onChangeThemePreference={onChangeThemePreference}
        onOpenDismissed={() => handleSwitchMode('sales_dismissed')}
        onExitFullScreen={() => {
          if (onExitSalesFullScreen) {
            onExitSalesFullScreen();
          } else {
            handleSwitchMode('drafts');
          }
        }}
        onSelectBusiness={onSelectBusiness}
        onRefreshAll={onRefreshAll}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Mode Switcher: Bozze Email vs Scartati Sales vs Chiamata Sales Italia */}
      <div className="surface-card theme-border border rounded-xl p-2 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 surface-subtle rounded-lg theme-border border text-xs">
          <button
            type="button"
            onClick={() => handleSwitchMode('drafts')}
            className={`inline-flex items-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
              workspaceMode === 'drafts'
                ? 'theme-nav-active shadow-sm'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>Bozze &amp; Invii Email</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              {serverCounts.total.toLocaleString('it-IT')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchMode('sales_dismissed')}
            className={`inline-flex items-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
              workspaceMode === 'sales_dismissed'
                ? 'theme-nav-active shadow-sm'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Archive className="w-3.5 h-3.5 shrink-0" />
            <span>Scartati Sales</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              {salesDismissedCount.toLocaleString('it-IT')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchMode('sales_calls')}
            className="inline-flex items-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 theme-accent-text hover:bg-[var(--accent-soft)] font-medium"
          >
            <Phone className="w-3.5 h-3.5 shrink-0" />
            <span>Chiamata Sales · Full Screen</span>
          </button>
        </div>

        <div className="text-xs text-slate-500 dark:text-slate-400 px-2">
          {workspaceMode === 'sales_dismissed'
            ? 'Contatti spostati da Sales · Non eliminati e sempre ripristinabili'
            : 'Tutte le bozze vengono salvate in attesa di revisione · Mai nessun invio automatico'}
        </div>
      </div>

      {workspaceMode === 'sales_dismissed' ? (
        <SalesDismissedPanel
          refreshSignal={refreshSignal}
          onSelectBusiness={onSelectBusiness}
          onCountChange={setSalesDismissedCount}
          onOpenSales={() => handleSwitchMode('sales_calls')}
          onRefreshAll={onRefreshAll}
        />
      ) : (
        <>
          {/* Compliance & Email Bot Account Bar */}
          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg p-4 space-y-2.5 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div>
                    <strong>Bot Email collegato:</strong>{' '}
                    <span className="font-semibold">Cato Enterprise</span>{' '}
                    <span className="font-mono font-semibold">&lt;{activeBotEmail}&gt;</span>{' '}
                    <span className="text-amber-800/80 dark:text-amber-300/80">
                      ({smtpStatus?.configured
                        ? `SMTP diretto attivo su ${smtpStatus.poolCount || 1} mittente/i · Residue oggi: ${smtpStatus.totalRemainingToday || 0}/${smtpStatus.totalDailyCapacity || 0}`
                        : 'Modalità Gmail 1-Clic su questo account · Per invio automatico dal server aggiungi SMTP_PASS in Secrets'})
                    </span>
                  </div>
                  <div className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                    Nessuna email parte mai senza verifica GDPR e approvazione manuale.
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleTestSmtpBot}
                  disabled={smtpTesting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium surface-card border theme-accent-outline rounded-md disabled:opacity-50 whitespace-nowrap"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {smtpTesting ? 'Verifica...' : 'Verifica Bot Email'}
                </button>
                <button
                  type="button"
                  onClick={() => void downloadProtectedFile(handleExportCsvUrl(), 'outreach-email.csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium surface-card border theme-accent-outline rounded-md whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  {selectedMsgIds.size > 0 ? `Esporta CSV Selezionati (${selectedMsgIds.size})` : 'Esporta CSV Approvati/Bozze'}
                </button>
              </div>
            </div>
            {smtpTestResult && (
              <div
                className={`px-3 py-2 rounded border text-xs ${
                  smtpTestResult.ok
                    ? 'theme-accent-soft'
                    : 'bg-white dark:bg-slate-900 border-amber-300 dark:border-amber-700 text-slate-800 dark:text-slate-200'
                }`}
              >
                {smtpTestResult.message}
              </div>
            )}
          </div>

          {/* Batch Sender (Advisory Anti-Spam + Custom Quantity up to Max + Preview or Direct Batch Send) */}
          <div className="surface-card theme-border border rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Send className="w-3.5 h-3.5 theme-accent-text shrink-0" />
                  <span>Invio a Blocchi &amp; Anteprima Email</span>
                  <span className="font-mono tabular-nums text-[11px] font-medium theme-accent-text">
                    Giorno {warmupPlan?.warmupDay ?? 1} · Inviate oggi: {warmupPlan?.sentToday ?? 0}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Da <span className="font-mono text-slate-700 dark:text-slate-300">{activeBotEmail}</span> ·{' '}
                  <span className="theme-accent-text font-medium">
                    Consiglio anti-spam: {advisedToday} email per blocco (max prudenziale {advisoryCapToday}/g)
                  </span>{' '}
                  · puoi comunque inviarne quante vuoi fino a{' '}
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                    {maxReadyCount.toLocaleString('it-IT')} pronte
                  </span>
                  .
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-1">
                  {[10, 20, 40, 80, 150].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setWarmupSizeEdited(true);
                        setWarmupBatchSize(preset);
                      }}
                      className={`px-2 py-1 text-[11px] font-mono rounded transition-colors ${
                        warmupBatchSize === preset
                          ? 'theme-accent-btn font-semibold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-[var(--accent-soft)]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={maxReadyCount <= 0}
                    onClick={() => {
                      setWarmupSizeEdited(true);
                      setWarmupBatchSize(Math.min(2000, maxReadyCount));
                    }}
                    className={`px-2 py-1 text-[11px] font-mono rounded transition-colors disabled:opacity-40 ${
                      maxReadyCount > 0 && warmupBatchSize >= Math.min(2000, maxReadyCount)
                        ? 'theme-accent-btn font-semibold'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-[var(--accent-soft)]'
                    }`}
                  >
                    Max ({Math.min(2000, maxReadyCount)})
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="text-[11px] text-slate-500 dark:text-slate-400" htmlFor="warmup-custom-qty">
                    Quantità:
                  </label>
                  <input
                    id="warmup-custom-qty"
                    aria-label="Quantità email da inviare in blocco"
                    type="number"
                    min={1}
                    max={Math.max(2000, maxReadyCount)}
                    value={warmupBatchSize}
                    onChange={(e) => {
                      setWarmupSizeEdited(true);
                      const v = Math.max(1, Math.min(2000, Math.round(Number(e.target.value) || 1)));
                      setWarmupBatchSize(v);
                    }}
                    className="w-20 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                  />
                </div>
              </div>
            </div>

            {effectiveWarmupCount > advisoryCapToday && (
              <div className="px-3 py-1.5 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300">
                Nota consiglio anti-spam: per il Giorno {warmupPlan?.warmupDay ?? 1} è consigliabile restare entro{' '}
                <strong>{advisoryCapToday} email/giorno</strong> (partendo da {advisedToday}). Puoi comunque procedere
                liberamente con il tuo blocco da <strong>{effectiveWarmupCount} email</strong>.
              </div>
            )}

            {/* Multi-Country Selector Chips (ITA, USA, etc.) */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  <Globe className="w-3.5 h-3.5 theme-accent-text shrink-0" />
                  <span>Nazioni destinatarie (puoi selezionarne una o più)</span>
                </div>
                {selectedCountries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCountries([])}
                    className="text-[11px] theme-accent-text hover:underline"
                  >
                    Filtro attivo: {selectedCountryCodesLabel} · Azzera nazioni
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedCountries([])}
                  className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors ${
                    selectedCountries.length === 0
                      ? 'theme-accent-btn border-transparent font-semibold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-[var(--accent-soft)]'
                  }`}
                >
                  Tutti i paesi
                </button>
                {topCountries.map((ctry) => {
                  const isActive = selectedCountries.includes(ctry.value);
                  return (
                    <button
                      key={ctry.value}
                      type="button"
                      onClick={() => toggleCountrySelection(ctry.value)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded-md border transition-colors ${
                        isActive
                          ? 'theme-accent-btn border-transparent font-semibold'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-[var(--accent-soft)]'
                      }`}
                    >
                      <span className="font-mono font-bold">{ctry.code}</span>
                      <span>{ctry.value}</span>
                      <span className={`font-mono tabular-nums text-[10px] ${isActive ? 'opacity-90' : 'text-slate-500 dark:text-slate-400'}`}>
                        ({ctry.count.toLocaleString('it-IT')})
                      </span>
                    </button>
                  );
                })}
                {extraCountries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCountryPickerExpanded((prev) => !prev)}
                    className="px-2.5 py-1 text-[11px] rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-[var(--accent-soft)] transition-colors"
                  >
                    {countryPickerExpanded ? 'Nascondi altre nazioni' : `+ Altre nazioni (${extraCountries.length})`}
                  </button>
                )}
              </div>

              {countryPickerExpanded && extraCountries.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {extraCountries.map((ctry) => {
                    const isActive = selectedCountries.includes(ctry.value);
                    return (
                      <button
                        key={ctry.value}
                        type="button"
                        onClick={() => toggleCountrySelection(ctry.value)}
                        className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] rounded-md border transition-colors ${
                          isActive
                            ? 'theme-accent-btn border-transparent font-semibold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-[var(--accent-soft)]'
                        }`}
                      >
                        <span className="font-mono font-bold">{ctry.code}</span>
                        <span>{ctry.value}</span>
                        <span className={`font-mono tabular-nums text-[10px] ${isActive ? 'opacity-90' : 'text-slate-500 dark:text-slate-400'}`}>
                          ({ctry.count.toLocaleString('it-IT')})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Exact Lead Search & Picker (searches full database) */}
            <div ref={leadPickerRef} className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs relative">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="outreach-exact-lead-search"
                  className="block text-[11px] font-medium text-slate-700 dark:text-slate-300"
                >
                  Scegli un lead preciso (opzionale — cerca su tutto il database
                  {selectedCountries.length > 0 ? ` in ${selectedCountryCodesLabel}` : ''})
                </label>
                {selectedExactLeads.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedExactLeads([])}
                    className="text-[11px] theme-accent-text hover:underline"
                  >
                    Azzera lead selezionati ({selectedExactLeads.length})
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="outreach-exact-lead-search"
                  type="text"
                  value={exactLeadQuery}
                  onFocus={() => setLeadSearchOpen(true)}
                  onChange={(e) => {
                    setExactLeadQuery(e.target.value);
                    setLeadSearchOpen(true);
                  }}
                  placeholder="Cerca per nome azienda, città, email o telefono..."
                  className="w-full pl-8 pr-8 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                />
                {exactLeadQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setExactLeadQuery('');
                      setDebouncedExactLeadQuery('');
                    }}
                    aria-label="Pulisci ricerca lead"
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute right-2 top-1/2 -translate-y-1/2"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {leadSearchOpen && (
                  <div className="absolute z-30 left-0 right-0 mt-1 surface-card theme-border-strong border rounded-lg shadow-lg max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {leadSearchLoading ? (
                      <div className="px-3 py-4 text-center text-[11px] text-slate-500">Ricerca lead in corso...</div>
                    ) : leadSearchResults.length === 0 ? (
                      <div className="px-3 py-4 text-center text-[11px] text-slate-500">
                        Nessun lead trovato con questo filtro. Prova a cambiare testo o nazione.
                      </div>
                    ) : (
                      leadSearchResults.map((lead) => {
                        const isPicked = selectedExactLeads.some((l) => l.id === lead.id);
                        const hasDraft = Boolean(lead.message_id);
                        const hasEmail = Boolean(lead.email);
                        return (
                          <div
                            key={lead.id}
                            className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                              isPicked ? 'theme-nav-active' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleExactLead(lead)}
                              className="flex-1 min-w-[200px] text-left space-y-0.5"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded surface-subtle border theme-border">
                                  {lead.country_code}
                                </span>
                                <span className="font-semibold text-slate-900 dark:text-slate-100">{lead.name}</span>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {lead.city}
                                  {lead.country ? `, ${lead.country}` : ''}
                                </span>
                                {lead.lead_score > 0 && (
                                  <span className="font-mono text-[10px] text-slate-500">
                                    · Score {lead.lead_score}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {hasEmail ? lead.email : 'Nessuna email salvata'}
                                {lead.category ? ` · ${lead.category}` : ''}
                                {hasDraft
                                  ? ` · Bozza pronta (${lead.message_status === 'sent' ? 'inviata' : lead.message_status === 'approved' ? 'approvata' : 'in attesa'})`
                                  : ' · Senza bozza'}
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {!hasDraft && (
                                <button
                                  type="button"
                                  disabled={generatingLeadId === lead.id}
                                  onClick={() => void handleGenerateForExactLead(lead)}
                                  className="px-2 py-1 text-[11px] font-medium theme-accent-soft border rounded-md disabled:opacity-50 whitespace-nowrap"
                                >
                                  {generatingLeadId === lead.id ? 'Creazione...' : 'Genera bozza & seleziona'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleToggleExactLead(lead)}
                                className={`px-2 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap ${
                                  isPicked ? 'theme-accent-btn border-transparent' : 'theme-accent-outline'
                                }`}
                              >
                                {isPicked ? 'Selezionato' : hasDraft ? 'Seleziona' : 'Aggiungi'}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {selectedExactLeads.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {selectedExactLeads.map((lead) => (
                    <div
                      key={lead.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded-md theme-accent-soft border"
                    >
                      <span className="font-mono font-bold">{lead.country_code}</span>
                      <button
                        type="button"
                        onClick={() => {
                          if (lead.message_id) {
                            void openLeadDraftInEditor(lead);
                          }
                        }}
                        className="font-medium hover:underline text-left"
                        title={lead.message_id ? 'Apri bozza nell’editor' : 'Genera bozza per inviare'}
                      >
                        {lead.name}
                        {lead.city ? ` (${lead.city})` : ''}
                      </button>
                      {!lead.message_id && (
                        <button
                          type="button"
                          disabled={generatingLeadId === lead.id}
                          onClick={() => void handleGenerateForExactLead(lead)}
                          className="text-[10px] underline font-semibold ml-1"
                        >
                          {generatingLeadId === lead.id ? '...' : 'Genera bozza'}
                        </button>
                      )}
                      {!lead.email && (
                        <span className="text-[10px] text-amber-700 dark:text-amber-300">(no email)</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedExactLeads((prev) => prev.filter((l) => l.id !== lead.id))}
                        aria-label={`Rimuovi ${lead.name}`}
                        className="hover:opacity-75"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Targeting Controls: Punteggio, Tipo di Azienda, Presenza Web */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Punteggio Lead (Priorità)
                </label>
                <select
                  aria-label="Punteggio minimo aziende"
                  value={warmupMinScore}
                  onChange={(e) => setWarmupMinScore(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  <option value={0}>Tutti i punteggi (dal più alto)</option>
                  <option value={96}>Solo A+ (Score &gt; 95)</option>
                  <option value={85}>Alta priorità (Score ≥ 85)</option>
                  <option value={75}>Prioritari (Score ≥ 75)</option>
                  <option value={60}>Interessanti (Score ≥ 60)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Tipo di Azienda / Settore
                </label>
                <select
                  aria-label="Tipo di azienda"
                  value={warmupCategory}
                  onChange={(e) => setWarmupCategory(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  <option value="">Tutti i tipi di azienda</option>
                  {(warmupPlan?.availableCategories || []).map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.value} ({cat.count.toLocaleString('it-IT')})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Situazione Sito Web (Cat.)
                </label>
                <select
                  aria-label="Categoria presenza web"
                  value={warmupPresenceScope}
                  onChange={(e) => setWarmupPresenceScope(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  <option value="">Tutte le categorie (A–H)</option>
                  <option value="A">Cat. A · Nessun sito web</option>
                  <option value="B">Cat. B · Solo social network</option>
                  <option value="no_or_social">Cat. A + B (Senza sito / solo social)</option>
                  <option value="outdated_dfg">Cat. D–G (Sito datato / migliorabile)</option>
                  <option value="C">Cat. C · Sito moderno</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={warmupGdprConfirm}
                  onChange={(e) => setWarmupGdprConfirm(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
                <span>Confermo verifica GDPR e approvo l&apos;invio del blocco selezionato</span>
              </label>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleLoadWarmupPreview}
                  disabled={warmupSending || effectiveWarmupCount <= 0 || (selectedExactLeads.length === 0 && maxReadyCount <= 0)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium surface-card border theme-accent-outline disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {warmupSending ? 'Caricamento...' : `Mostra & Revisiona (${effectiveWarmupCount})`}
                </button>

                <button
                  type="button"
                  onClick={() => handleSendWarmupBatchNow()}
                  disabled={warmupSending || !warmupGdprConfirm || effectiveWarmupCount <= 0 || (selectedExactLeads.length === 0 && maxReadyCount <= 0)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold theme-accent-btn disabled:opacity-45 rounded-md transition-colors whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  {warmupSending
                    ? 'Preparazione...'
                    : selectedExactLeads.length > 0
                      ? `Invia ai Lead Scelti (${effectiveWarmupCount})`
                      : smtpStatus?.configured
                        ? `Invia in Blocco Adesso (${effectiveWarmupCount} email)`
                        : `Prepara & Invia Blocco (${effectiveWarmupCount} email)`}
                </button>
              </div>
            </div>

            {warmupFeedback && (
              <div
                className={`px-3 py-2 rounded border text-xs ${
                  warmupFeedback.ok
                    ? 'theme-accent-soft'
                    : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                }`}
              >
                {warmupFeedback.text}
              </div>
            )}

            {/* Step-by-Step Per-Email Preview & Send Panel */}
            {currentPreviewMsg && (
              <div className="pt-3 border-t theme-border space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono font-semibold theme-accent-text">
                      Email {warmupPreviewIndex + 1}/{warmupPreviewQueue.length}
                    </span>
                    <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                      {currentPreviewMsg.business_name}
                    </span>
                    {(currentPreviewMsg.business_lead_score || 0) > 95 && (
                      <span className="px-1.5 py-0.5 font-mono text-[10px] font-bold bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 rounded">
                        A+
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      Score {currentPreviewMsg.business_lead_score ?? '-'}
                    </span>
                    {currentPreviewMsg.business_presence_category && (
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        · Cat. {currentPreviewMsg.business_presence_category}
                      </span>
                    )}
                    {(currentPreviewMsg.business_category || currentPreviewMsg.business_sector) && (
                      <span className="text-[11px] text-slate-600 dark:text-slate-300">
                        · {currentPreviewMsg.business_category || currentPreviewMsg.business_sector}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={warmupPreviewIndex <= 0 || warmupPreviewBusy}
                      onClick={() => {
                        const prev = warmupPreviewIndex - 1;
                        setWarmupPreviewIndex(prev);
                        syncPreviewFields(warmupPreviewQueue, prev);
                      }}
                      className="p-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                      aria-label="Email precedente"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={warmupPreviewIndex + 1 >= warmupPreviewQueue.length || warmupPreviewBusy}
                      onClick={() => {
                        const next = warmupPreviewIndex + 1;
                        setWarmupPreviewIndex(next);
                        syncPreviewFields(warmupPreviewQueue, next);
                      }}
                      className="p-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                      aria-label="Email successiva"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setWarmupPreviewQueue([])}
                      className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                      aria-label="Chiudi anteprima blocco"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 px-3 py-2 rounded border border-slate-200 dark:border-slate-800">
                  <span>
                    <strong>Da:</strong> <span className="font-semibold text-slate-900 dark:text-slate-100">Cato Enterprise</span>{' '}
                    <span className="font-mono">&lt;{activeBotEmail}&gt;</span>
                  </span>
                  <span>
                    <strong>A:</strong>{' '}
                    <span className="font-mono text-slate-900 dark:text-slate-100">{currentPreviewMsg.business_email}</span>
                  </span>
                  {currentPreviewMsg.business_owner_name && (
                    <span>
                      <strong>Titolare:</strong>{' '}
                      <span className="theme-accent-text font-medium">
                        {currentPreviewMsg.business_owner_name}
                      </span>
                    </span>
                  )}
                  <span>
                    <strong>Località:</strong> {currentPreviewMsg.business_city}
                    {currentPreviewMsg.business_country ? ` (${currentPreviewMsg.business_country})` : ''}
                  </span>
                  <span className="ml-auto font-mono">
                    Inviate: {warmupSentInBatch} · Saltate: {warmupSkippedInBatch}
                  </span>
                </div>

                <div className="space-y-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Oggetto email (modificabile prima dell&apos;invio)
                    </label>
                    <input
                      type="text"
                      value={warmupPreviewSubject}
                      onChange={(e) => setWarmupPreviewSubject(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Testo completo dell&apos;email (modificabile prima dell&apos;invio)
                    </label>
                    <textarea
                      rows={7}
                      value={warmupPreviewBody}
                      onChange={(e) => setWarmupPreviewBody(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md leading-relaxed"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={warmupGdprConfirm}
                      onChange={(e) => setWarmupGdprConfirm(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Confermo verifica GDPR e approvo l&apos;invio delle email che confermo</span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={warmupPreviewBusy}
                      onClick={handlePreviewSaveDraft}
                      className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Salva Modifica
                    </button>

                    <button
                      type="button"
                      disabled={warmupPreviewBusy}
                      onClick={() => advancePreviewStep(0, 1)}
                      className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Salta Questa &amp; Prossima
                    </button>

                    {smtpStatus?.configured ? (
                      <>
                        <a
                          href={
                            warmupGdprConfirm
                              ? buildGmailComposeUrl(
                                  currentPreviewMsg.business_email || '',
                                  warmupPreviewSubject,
                                  warmupPreviewBody,
                                  activeBotEmail
                                )
                              : undefined
                          }
                          target={warmupGdprConfirm ? '_blank' : undefined}
                          rel={warmupGdprConfirm ? 'noopener noreferrer' : undefined}
                          onClick={(e) => {
                            if (!warmupGdprConfirm) {
                              e.preventDefault();
                              setWarmupFeedback({
                                ok: false,
                                text: 'Spunta prima la conferma GDPR per inviare.',
                              });
                              return;
                            }
                            handlePreviewSendOne('gmail_marked');
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                            warmupGdprConfirm
                              ? 'theme-accent-outline'
                              : 'border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Apri in Gmail
                        </a>

                        <button
                          type="button"
                          disabled={warmupPreviewBusy || !warmupGdprConfirm}
                          onClick={() => handlePreviewSendOne('smtp')}
                          className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold theme-accent-btn disabled:opacity-45 rounded-md whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{warmupPreviewBusy ? 'Invio...' : 'Invia Questa & Prossima'}</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>

                        {warmupPreviewQueue.length - warmupPreviewIndex > 1 && (
                          <button
                            type="button"
                            disabled={warmupPreviewBusy || warmupSending || !warmupGdprConfirm}
                            onClick={() =>
                              handleSendWarmupBatchNow(warmupPreviewQueue.slice(warmupPreviewIndex).map((m) => m.id))
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold theme-accent-soft border disabled:opacity-45 rounded-md whitespace-nowrap"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Invia Tutte Rimanenti ({warmupPreviewQueue.length - warmupPreviewIndex})</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <a
                          href={
                            warmupGdprConfirm
                              ? buildGmailComposeUrl(
                                  currentPreviewMsg.business_email || '',
                                  warmupPreviewSubject,
                                  warmupPreviewBody,
                                  activeBotEmail
                                )
                              : undefined
                          }
                          target={warmupGdprConfirm ? '_blank' : undefined}
                          rel={warmupGdprConfirm ? 'noopener noreferrer' : undefined}
                          onClick={(e) => {
                            if (!warmupGdprConfirm) {
                              e.preventDefault();
                              setWarmupFeedback({
                                ok: false,
                                text: 'Spunta prima la conferma GDPR per inviare.',
                              });
                              return;
                            }
                            handlePreviewSendOne('gmail_marked');
                          }}
                          className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                            warmupGdprConfirm
                              ? 'theme-accent-btn'
                              : 'bg-slate-300 dark:bg-slate-700 text-white cursor-not-allowed'
                          }`}
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Invia con Gmail &amp; Prossima</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </a>

                        <a
                          href={
                            warmupGdprConfirm
                              ? buildMailtoUrl(
                                  currentPreviewMsg.business_email || '',
                                  warmupPreviewSubject,
                                  warmupPreviewBody
                                )
                              : undefined
                          }
                          onClick={(e) => {
                            if (!warmupGdprConfirm) {
                              e.preventDefault();
                              return;
                            }
                            handlePreviewSendOne('gmail_marked');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          Client Email
                        </a>

                        {warmupPreviewQueue.length - warmupPreviewIndex > 1 && (
                          <button
                            type="button"
                            disabled={warmupPreviewBusy || warmupSending || !warmupGdprConfirm}
                            onClick={() =>
                              handleSendWarmupBatchNow(warmupPreviewQueue.slice(warmupPreviewIndex).map((m) => m.id))
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold theme-accent-soft border disabled:opacity-45 rounded-md whitespace-nowrap"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Prepara Tutte Rimanenti ({warmupPreviewQueue.length - warmupPreviewIndex})</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {currentGuidedMsg && guidedOrigin === 'warmup' && (
              <div className="pt-3 border-t theme-border flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                    Coda Blocco Anti-Spam {guidedIndex + 1}/{guidedQueue.length} · {currentGuidedMsg.business_name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    A: {currentGuidedMsg.business_email} · Oggetto: {currentGuidedMsg.subject}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={buildGmailComposeUrl(
                      currentGuidedMsg.business_email || '',
                      currentGuidedMsg.subject,
                      currentGuidedMsg.body,
                      activeBotEmail
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      handleGuidedNext(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Invia con Gmail &amp; Prossimo</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </a>

                  <a
                    href={buildMailtoUrl(
                      currentGuidedMsg.business_email || '',
                      currentGuidedMsg.subject,
                      currentGuidedMsg.body
                    )}
                    onClick={() => {
                      handleGuidedNext(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Client Email
                  </a>

                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile(
                        `/api/outreach/export-csv?ids=${encodeURIComponent(guidedQueue.map((m) => m.id).join(','))}`,
                        'outreach-guidato.csv'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Esporta CSV ({guidedQueue.length})
                  </button>

                  <button
                    type="button"
                    disabled={warmupSending}
                    onClick={handleMarkGuidedBatchAllSent}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-soft border rounded-md whitespace-nowrap disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Segna Tutto Inviato ({guidedQueue.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => handleGuidedNext(false)}
                    className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:underline"
                  >
                    Salta
                  </button>

                  <button
                    type="button"
                    onClick={() => setGuidedQueue([])}
                    className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    aria-label="Chiudi coda blocco"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Automatic Background All-Drafts Preparation Queue (NEVER auto-sends) */}
          {autoDraftStatus && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <span>Preparazione Automatica Tutte le Bozze (Solo Bozze · Zero Invii)</span>
                    <span className="font-mono tabular-nums text-[11px] font-medium theme-accent-text">
                      {autoDraftStatus.running
                        ? autoDraftStatus.paused
                          ? 'In pausa'
                          : 'In preparazione continua'
                        : autoDraftStatus.pendingTotal === 0
                          ? 'Tutte le aziende idonee pronte'
                          : 'Pronta'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2.5 font-mono tabular-nums">
                    <span>
                      {autoDraftStatus.totalPrepared.toLocaleString('it-IT')} /{' '}
                      {autoDraftStatus.totalEligible.toLocaleString('it-IT')} aziende con bozza ({autoProgressPct}%)
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Mancanti: {autoDraftStatus.pendingTotal.toLocaleString('it-IT')}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-700 dark:text-amber-400">
                      A+ (&gt;95) in coda: {autoDraftStatus.pendingAPlus.toLocaleString('it-IT')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Cat. A in coda: {autoDraftStatus.pendingCatA.toLocaleString('it-IT')}</span>
                  </div>
                  {autoDraftStatus.running && autoDraftStatus.currentBusinessName && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      In preparazione ora (prima A+ e A, poi altre idonee):{' '}
                      <strong className="text-slate-800 dark:text-slate-200">{autoDraftStatus.currentBusinessName}</strong>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!autoDraftStatus.running ? (
                    <button
                      type="button"
                      disabled={autoDraftBusy || autoDraftStatus.pendingTotal === 0}
                      onClick={() => handleAutoDraftAction('start')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium theme-accent-btn disabled:opacity-50 rounded-md whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {autoDraftStatus.pendingTotal === 0
                        ? 'Tutte le bozze pronte'
                        : `Prepara Tutte le Bozze (${autoDraftStatus.pendingTotal.toLocaleString('it-IT')})`}
                    </button>
                  ) : (
                    <>
                      {autoDraftStatus.paused ? (
                        <button
                          type="button"
                          disabled={autoDraftBusy}
                          onClick={() => handleAutoDraftAction('resume')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Riprendi
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={autoDraftBusy}
                          onClick={() => handleAutoDraftAction('pause')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md whitespace-nowrap"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          Pausa
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={autoDraftBusy}
                        onClick={() => handleAutoDraftAction('stop')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-red-600 hover:bg-red-700 text-white rounded-md whitespace-nowrap"
                      >
                        <Square className="w-3.5 h-3.5" />
                        Stop
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full theme-accent-fill transition-all duration-300"
                  style={{ width: `${autoProgressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Generator Controls: Bulk 1-Click + Single Lead */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-end gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex-1 min-w-[240px]">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Generazione Mirata per Filtro (solo bozze, mai invio automatico)
                  {selectedCountries.length > 0 ? ` · ${selectedCountryCodesLabel}` : ''}
                </label>
                <select
                  value={bulkPreset}
                  onChange={(e) => setBulkPreset(e.target.value as typeof bulkPreset)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  <option value="a_plus">Top Lead Score (Score &gt; 95)</option>
                  <option value="score_75">Lead prioritari (Score ≥ 75)</option>
                  <option value="score_60">Lead interessanti (Score ≥ 60)</option>
                  <option value="no_site_or_outdated">Senza sito web o sito datato (Cat. A, B, D–G)</option>
                  <option value="all_uncontacted">Tutti i lead idonei in vista non ancora preparati</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Lingua Email</label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as OutreachLanguageOption)}
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  <option value="auto">Auto (Lingua della Nazione)</option>
                  <option value="it">Italiano</option>
                  <option value="en">English</option>
                  <option value="fr">Français</option>
                  <option value="de">Deutsch</option>
                  <option value="es">Español</option>
                  <option value="pt">Português</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Lista Prezzi &amp; Conto Totale</label>
                <select
                  value={priceMode}
                  onChange={(e) => setPriceMode(e.target.value as OutreachPriceMode)}
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  <option value="auto">Sceglie l&apos;AI per azienda</option>
                  <option value="include">Includi sempre lista e conto</option>
                  <option value="omit">Ometti lista prezzi (solo analisi)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Canale</label>
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as typeof channel)}
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  <option value="email">Email aziendale</option>
                  <option value="contact_form">Modulo contatto sito</option>
                  <option value="social">Messaggio pagina social</option>
                </select>
              </div>

              <button
                onClick={handleBulkGenerateFiltered}
                disabled={bulkGenerating || bulkTargetBusinesses.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium theme-accent-btn disabled:opacity-45 rounded-md whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-4 h-4" />
                {bulkGenerating
                  ? 'Generazione blocco...'
                  : `Genera Bozze in Blocco (${Math.min(1500, bulkTargetBusinesses.length)})`}
              </button>
            </div>

            {/* Single Lead Quick Generator */}
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[240px]">
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Oppure genera per singola azienda
                  {selectedCountries.length > 0 ? ` (filtro attivo: ${selectedCountryCodesLabel})` : ''}
                </label>
                <select
                  value={selectedBizId}
                  onChange={(e) => setSelectedBizId(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  {selectedExactLeads.map((lead) => (
                    <option key={`exact-${lead.id}`} value={lead.id}>
                      [{lead.country_code}] {lead.name} ({lead.city}) · Cat. {lead.presence_category || '-'} · Score {lead.lead_score}
                    </option>
                  ))}
                  {eligibleBusinesses.length === 0 && selectedExactLeads.length === 0 ? (
                    <option value="">Nessun lead disponibile per le nazioni scelte</option>
                  ) : (
                    eligibleBusinesses
                      .filter((b) => !selectedExactLeads.some((l) => l.id === b.id))
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          [{getCountryCodeClient(b.country || '')}] {b.lead_score > 95 ? '[A+] ' : ''}
                          {b.name} ({b.city}) · Cat. {b.presence_category} · Score {b.lead_score}
                        </option>
                      ))
                  )}
                </select>
              </div>

              <button
                onClick={handleGenerateSingle}
                disabled={generating || !selectedBizId}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium border theme-accent-outline rounded-md whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generating ? 'Generazione...' : 'Genera Singolo'}
              </button>
            </div>
          </div>

          {/* Bulk Feedback & Approval / Unified Send Bar */}
          {(selectedMsgIds.size > 0 || bulkFeedback || (currentGuidedMsg && guidedOrigin === 'bulk')) && (
            <div className="surface-card theme-border-strong border rounded-lg p-4 space-y-3 text-xs">
              {bulkFeedback && (
                <div className="theme-accent-text font-medium">{bulkFeedback}</div>
              )}

              {selectedMsgIds.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bulkGdprConfirm}
                      onChange={(e) => setBulkGdprConfirm(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>
                      Confermo verifica liceità GDPR e approvazione umana per i <strong className="font-mono">{selectedMsgIds.size}</strong> messaggi selezionati
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={handleBulkApprove}
                      disabled={bulkActionBusy || !bulkGdprConfirm}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-soft border disabled:opacity-45 rounded-md whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approva in Blocco ({selectedMsgIds.size})
                    </button>

                    <button
                      onClick={handleUnifiedBulkSend}
                      disabled={bulkActionBusy}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium theme-accent-btn disabled:opacity-45 rounded-md whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {smtpStatus?.configured
                        ? `Invia Selezionati via SMTP (${selectedMsgIds.size})`
                        : `Invia Selezionati (Gmail 1-Clic)`}
                    </button>

                    <button
                      type="button"
                      onClick={() => void downloadProtectedFile(handleExportCsvUrl(), 'outreach-selezionati.csv')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Esporta CSV Selezionati
                    </button>
                  </div>
                </div>
              )}

              {/* Guided 1-Click Gmail / Email Client Delivery Strip when SMTP is not set */}
              {currentGuidedMsg && guidedOrigin === 'bulk' && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                      Coda Invio Rapido {guidedIndex + 1}/{guidedQueue.length} · {currentGuidedMsg.business_name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      A: {currentGuidedMsg.business_email} · Oggetto: {currentGuidedMsg.subject}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={buildGmailComposeUrl(
                        currentGuidedMsg.business_email || '',
                        currentGuidedMsg.subject,
                        currentGuidedMsg.body,
                        activeBotEmail
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        handleGuidedNext(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Invia con Gmail &amp; Prossimo</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </a>

                    <a
                      href={buildMailtoUrl(
                        currentGuidedMsg.business_email || '',
                        currentGuidedMsg.subject,
                        currentGuidedMsg.body
                      )}
                      onClick={() => {
                        handleGuidedNext(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Client Email
                    </a>

                    <button
                      type="button"
                      onClick={() => handleGuidedNext(false)}
                      className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:underline"
                    >
                      Salta
                    </button>

                    <button
                      type="button"
                      onClick={() => setGuidedQueue([])}
                      className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                      aria-label="Chiudi coda invio rapido"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Master-Detail Outreach Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Drafts List with Multi-Select */}
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>
                      Bozze Email ({filteredMessages.length} mostrate · {serverCounts.total.toLocaleString('it-IT')} totali)
                    </span>
                  </label>
                  {selectedMsgIds.size > 0 && (
                    <button
                      onClick={() => setSelectedMsgIds(new Set())}
                      className="text-[11px] font-normal theme-accent-text hover:underline"
                    >
                      Azzera ({selectedMsgIds.size})
                    </button>
                  )}
                </div>

                {/* Search & Country Scope inside Drafts List */}
                <div className="space-y-1.5">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={listSearchQuery}
                      onChange={(e) => setListSearchQuery(e.target.value)}
                      placeholder="Filtra bozze per azienda, città o email..."
                      aria-label="Filtra bozze per azienda, città o email"
                      className="w-full pl-8 pr-7 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md"
                    />
                    {listSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setListSearchQuery('')}
                        aria-label="Azzera filtro testo bozze"
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute right-1.5 top-1/2 -translate-y-1/2"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  {selectedCountries.length > 0 && (
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        Paesi: <strong className="font-mono text-slate-800 dark:text-slate-200">{selectedCountryCodesLabel}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedCountries([])}
                        className="theme-accent-text hover:underline"
                      >
                        Mostra tutti
                      </button>
                    </div>
                  )}
                </div>

                {/* Filter Tabs with Server Counts */}
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {(
                    [
                      ['all', `Tutti (${serverCounts.total.toLocaleString('it-IT')})`],
                      ['pending_approval', `Da approvare (${serverCounts.pending_approval.toLocaleString('it-IT')})`],
                      ['approved', `Approvati (${serverCounts.approved.toLocaleString('it-IT')})`],
                      ['queued_or_sent', `Inviati/Coda (${serverCounts.queued_or_sent.toLocaleString('it-IT')})`],
                      ['error', `Errori (${serverCounts.error.toLocaleString('it-IT')})`],
                    ] as const
                  ).map(([tabKey, tabLabel]) => (
                    <button
                      key={tabKey}
                      onClick={() => {
                        setMsgFilter(tabKey);
                        loadMessages(tabKey);
                      }}
                      className={`px-2 py-1 rounded border transition-colors font-mono tabular-nums ${
                        msgFilter === tabKey
                          ? 'theme-accent-btn border-transparent font-medium'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tabLabel}
                    </button>
                  ))}
                </div>
              </div>

              {filteredMessages.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Nessun messaggio in questa vista. Usa la preparazione automatica o i filtri sopra per generare bozze personalizzate.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
                  {filteredMessages.map((m) => {
                    const isSelected = selectedMsgIds.has(m.id);
                    const isAPlus = (m.business_lead_score || 0) > 95;
                    const canQuickSendRow =
                      m.status === 'approved' && Boolean(m.gdpr_checked) && Boolean(m.human_approved) && Boolean(m.business_email?.trim());
                    return (
                      <div
                        key={m.id}
                        onClick={() => selectMessage(m)}
                        className={`flex items-start gap-3 p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors ${
                          activeMsg?.id === m.id ? 'theme-nav-active' : ''
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleMsgSelect(m.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Seleziona messaggio ${m.business_name}`}
                          className="mt-1 rounded border-slate-300 shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {isAPlus && (
                                <span className="font-mono font-semibold text-amber-600 dark:text-amber-400 mr-1.5">
                                  A+
                                </span>
                              )}
                              {m.business_name}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              {canQuickSendRow && (
                                smtpStatus?.configured ? (
                                  <button
                                    type="button"
                                    onClick={(e) => handleSingleRowQuickSend(e, m)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium theme-accent-btn rounded"
                                  >
                                    <Send className="w-3 h-3" />
                                    Invia
                                  </button>
                                ) : (
                                  <a
                                    href={buildGmailComposeUrl(m.business_email || '', m.subject, m.body, activeBotEmail)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => handleSingleRowQuickSend(e, m)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium theme-accent-btn rounded"
                                  >
                                    <Send className="w-3 h-3" />
                                    Invia
                                  </a>
                                )
                              )}
                              <span
                                className={`font-mono text-[11px] ${
                                  m.status === 'sent' || m.status === 'replied'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : m.status === 'approved' || m.status === 'queued'
                                      ? 'theme-accent-text'
                                      : m.status === 'error'
                                        ? 'text-red-600 dark:text-red-400'
                                        : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {m.status === 'pending_approval'
                                  ? 'In attesa'
                                  : m.status === 'approved'
                                    ? 'Approvato'
                                    : m.status === 'queued'
                                      ? 'In coda SMTP'
                                      : m.status === 'sent'
                                        ? 'Inviato'
                                        : m.status === 'replied'
                                          ? 'Ha risposto'
                                          : m.status === 'error'
                                            ? 'Errore SMTP'
                                            : m.status}
                              </span>
                            </div>
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">{m.subject}</div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 truncate">
                            {m.business_city}
                            {m.business_country ? ` (${m.business_country})` : ''}
                            {m.business_presence_category ? ` · Cat. ${m.business_presence_category}` : ''}
                            {typeof m.business_lead_score === 'number' ? ` · Score ${m.business_lead_score}` : ''} ·{' '}
                            {(m.language || 'it').toUpperCase()} · {m.business_email || 'senza email'} ·{' '}
                            {m.generation_mode === 'ollama' ? 'Ollama AI' : 'Regole 0€'}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Editor & Approval Gate */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
              {!activeMsg ? (
                <div className="h-64 flex items-center justify-center text-xs text-slate-500">
                  Seleziona una bozza dalla lista per revisionarla, approvarla o inviarla.
                </div>
              ) : (
                <div className="space-y-4">
                  {feedback && (
                    <div className="p-2.5 text-xs theme-accent-soft border rounded-md">
                      {feedback}
                    </div>
                  )}

                  {activeMsg.error_message && (
                    <div className="p-2.5 text-xs bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 rounded-md">
                      Errore consegna: {activeMsg.error_message}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Destinatario:{' '}
                      <strong className="text-slate-900 dark:text-slate-100">{activeMsg.business_name}</strong> (
                      {activeMsg.business_email || 'nessuna email rilevata — verifica contatto manuale'})
                    </span>
                    <span className="font-mono">{activeMsg.created_at.slice(0, 10)}</span>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Oggetto</label>
                    <input
                      type="text"
                      value={editSubject}
                      onChange={(e) => setEditSubject(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Testo del messaggio
                    </label>
                    <textarea
                      rows={9}
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md leading-relaxed"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={gdprChecked}
                        onChange={(e) => setGdprChecked(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <span>Ho verificato la liceità del contatto secondo GDPR / normativa locale</span>
                    </label>

                    <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={humanApproved}
                        onChange={(e) => setHumanApproved(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <span>Approvo manualmente il testo e autorizzo il contatto</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        Promemoria follow-up
                      </label>
                      <input
                        type="date"
                        value={followUpDate}
                        onChange={(e) => setFollowUpDate(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Esito / Note risposta</label>
                      <input
                        type="text"
                        value={replyNotes}
                        onChange={(e) => setReplyNotes(e.target.value)}
                        placeholder="Es. Richiesta call martedì"
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <button
                      onClick={() => handleUpdateMessage()}
                      className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Salva Bozza
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                      {smtpStatus?.configured ? (
                        <button
                          type="button"
                          onClick={handleEditorSmtpSend}
                          disabled={!activeCanDirectEmail}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium theme-accent-btn disabled:opacity-45 rounded-md whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Invia Email (SMTP)
                        </button>
                      ) : (
                        <>
                          <a
                            href={
                              activeCanDirectEmail
                                ? buildGmailComposeUrl(activeMsg.business_email || '', editSubject, editBody, activeBotEmail)
                                : undefined
                            }
                            target={activeCanDirectEmail ? '_blank' : undefined}
                            rel={activeCanDirectEmail ? 'noopener noreferrer' : undefined}
                            onClick={(e) => {
                              if (!gdprChecked || !humanApproved) {
                                e.preventDefault();
                                setFeedback(
                                  'Spunta entrambe le caselle di verifica GDPR e approvazione umana prima di inviare.'
                                );
                                return;
                              }
                              if (!activeMsg.business_email?.trim()) {
                                e.preventDefault();
                                setFeedback(
                                  'Nessuna email salvata per questo lead: aggiungila nella scheda azienda o usa "Registra Invio".'
                                );
                                return;
                              }
                              handleUpdateMessage('sent');
                            }}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                              activeCanDirectEmail
                                ? 'theme-accent-btn'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
                            }`}
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Invia con Gmail</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>

                          <a
                            href={
                              activeCanDirectEmail
                                ? buildMailtoUrl(activeMsg.business_email || '', editSubject, editBody)
                                : undefined
                            }
                            onClick={(e) => {
                              if (!gdprChecked || !humanApproved) {
                                e.preventDefault();
                                setFeedback(
                                  'Spunta entrambe le caselle di verifica GDPR e approvazione umana prima di procedere.'
                                );
                                return;
                              }
                              if (!activeMsg.business_email?.trim()) {
                                e.preventDefault();
                                setFeedback('Nessuna email disponibile per questo destinatario.');
                                return;
                              }
                              handleUpdateMessage('sent');
                            }}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                              activeCanDirectEmail
                                ? 'theme-accent-outline'
                                : 'border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
                            }`}
                          >
                            <Mail className="w-3.5 h-3.5" />
                            Client Email
                          </a>
                        </>
                      )}

                      <button
                        onClick={() => handleUpdateMessage('sent')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-soft border rounded-md whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Registra Invio
                      </button>

                      <button
                        onClick={() => handleUpdateMessage('replied')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border theme-accent-outline rounded-md whitespace-nowrap"
                      >
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Segna Risposta
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
