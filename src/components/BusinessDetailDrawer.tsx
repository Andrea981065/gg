import React, { useState } from 'react';
import {
  X,
  ExternalLink,
  RefreshCw,
  Mail,
  FileText,
  Trash2,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  Globe,
  Phone,
  MapPin,
  GitFork,
  LayoutList,
  ShieldCheck,
  Search,
} from 'lucide-react';
import {
  CRM_STATUSES,
  PRESENCE_LABELS,
  type BusinessRecord,
  type CRMStatus,
  type SalesCallFilter,
} from '../types';
import { BusinessCategoryTree } from './BusinessCategoryTree';
import { safeFetchJson } from '../utils/safeFetch';

interface BusinessDetailDrawerProps {
  business: BusinessRecord;
  onClose: () => void;
  onUpdated: (b: BusinessRecord) => void;
  onDeleted: (id: string) => void;
  onNavigateOutreach: (businessId: string) => void;
  onNavigateProposal: (businessId: string) => void;
  onNavigateSalesCall?: (businessId: string, filter?: SalesCallFilter) => void;
}

export const BusinessDetailDrawer: React.FC<BusinessDetailDrawerProps> = ({
  business,
  onClose,
  onUpdated,
  onDeleted,
  onNavigateOutreach,
  onNavigateProposal,
  onNavigateSalesCall,
}) => {
  const normCountry = (business.country || '').trim().toLowerCase();
  const isItaly = normCountry === 'italia' || normCountry === 'italy';
  const isItalianAPlus =
    isItaly &&
    business.lead_score > 95 &&
    !business.do_not_contact &&
    business.crm_status !== 'Da non ricontattare';
  const isItalianSalesEligible =
    isItaly &&
    (business.presence_category === 'A' || business.lead_score > 95) &&
    !business.do_not_contact &&
    business.crm_status !== 'Da non ricontattare';
  const [analyzing, setAnalyzing] = useState(false);
  const [findingDdg, setFindingDdg] = useState(false);
  const [verifyingContacts, setVerifyingContacts] = useState(false);
  const [saving, setSaving] = useState(false);
  const [websiteInput, setWebsiteInput] = useState(business.website_url);
  const [emailInput, setEmailInput] = useState(business.email);
  const [phoneInput, setPhoneInput] = useState(business.phone);
  const [notesInput, setNotesInput] = useState(business.notes);
  const [leadScoreInput, setLeadScoreInput] = useState(business.lead_score);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [viewMode, setViewMode] = useState<'form' | 'tree'>('form');

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setFeedback('');
    try {
      const res = await safeFetchJson<{ business?: BusinessRecord; error?: string }>(
        `/api/businesses/${business.id}/analyze`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ website_url: websiteInput }),
        }
      );
      if (res.ok && res.data?.business) {
        const updated = res.data.business;
        onUpdated(updated);
        setWebsiteInput(updated.website_url || '');
        setEmailInput(updated.email);
        setPhoneInput(updated.phone);
        setLeadScoreInput(updated.lead_score);
        setFeedback(
          !websiteInput.trim() && updated.website_url
            ? `Sito rilevato automaticamente (${updated.website_url}) e audit completato.`
            : 'Audit completato e salvato nel database.'
        );
      } else {
        setFeedback(res.error || res.data?.error || 'Errore durante analisi');
      }
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFindWebsiteDdg = async () => {
    setFindingDdg(true);
    setFeedback('');
    try {
      const res = await safeFetchJson<{
        ok?: boolean;
        action?: string;
        url?: string;
        method?: string;
        business?: BusinessRecord;
        error?: string;
      }>(`/api/businesses/${business.id}/find-website-ddg`, {
        method: 'POST',
      });
      if (res.ok && res.data?.business) {
        const updated = res.data.business;
        onUpdated(updated);
        setWebsiteInput(updated.website_url || '');
        setEmailInput(updated.email);
        setPhoneInput(updated.phone);
        setLeadScoreInput(updated.lead_score);
        if ((res.data.action === 'discovered' || res.data.action === 'replaced_existing') && res.data.url) {
          setFeedback(`Sito web trovato (${res.data.method || 'DuckDuckGo 0 €'}): ${res.data.url}`);
        } else if (res.data.action === 'verified_existing') {
          setFeedback(`Sito esistente verificato e analizzato (${res.data.url || updated.website_url}).`);
        } else if (res.data.action === 'broken_existing') {
          setFeedback('Sito salvato non raggiungibile e nessun sostituto trovato su DuckDuckGo.');
        } else {
          setFeedback('Controllo DuckDuckGo completato: nessun sito web ufficiale trovato.');
        }
      } else {
        setFeedback(res.error || res.data?.error || 'Errore durante la ricerca su DuckDuckGo');
      }
    } finally {
      setFindingDdg(false);
    }
  };

  const handlePatch = async (payload: Record<string, unknown>, msg = 'Salvato') => {
    setSaving(true);
    setFeedback('');
    try {
      const res = await safeFetchJson<{ business?: BusinessRecord; error?: string }>(
        `/api/businesses/${business.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      if (res.ok && res.data?.business) {
        onUpdated(res.data.business);
        setFeedback(msg);
      } else {
        setFeedback(res.error || res.data?.error || 'Errore salvataggio modifiche');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const res = await safeFetchJson(`/api/businesses/${business.id}`, { method: 'DELETE' });
    if (res.ok) {
      onDeleted(business.id);
      onClose();
    } else {
      setFeedback(res.error || 'Errore eliminazione scheda');
    }
  };

  const handleVerifyContacts = async () => {
    setVerifyingContacts(true);
    setFeedback('');
    try {
      const res = await safeFetchJson<{
        ok?: boolean;
        action?: 'kept_valid' | 'recovered' | 'cleared_field' | 'deleted' | 'not_found';
        business?: BusinessRecord;
        reasons?: string[];
        error?: string;
      }>(`/api/businesses/${business.id}/verify-contacts`, { method: 'POST' });

      if (res.ok && res.data) {
        if (res.data.action === 'deleted') {
          onDeleted(business.id);
          onClose();
          return;
        }
        if (res.data.business) {
          onUpdated(res.data.business);
          setEmailInput(res.data.business.email);
          setPhoneInput(res.data.business.phone);
          setLeadScoreInput(res.data.business.lead_score);
        }
        if (res.data.action === 'recovered') {
          setFeedback('Contatti recuperati dal sito web aziendale e validati via DNS MX.');
        } else if (res.data.action === 'cleared_field') {
          setFeedback(
            `Rimosso contatto non valido (${res.data.reasons?.join(', ') || 'formato/MX errato'}). Mantenuto recapito valido.`
          );
        } else {
          setFeedback('Email (DNS MX) e numero di telefono verificati come validi.');
        }
      } else {
        setFeedback(res.error || res.data?.error || 'Errore durante verifica contatti');
      }
    } finally {
      setVerifyingContacts(false);
    }
  };

  const bd = business.score_breakdown;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full overflow-y-auto flex flex-col">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              {isItalianAPlus && (
                <>
                  <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                    Categoria A+ Italia · Sales ({business.lead_score}/100)
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>{business.category}</span>
              <span aria-hidden="true">·</span>
              <span>
                {business.city}, {business.country}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{business.source}</span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-1 truncate">
              {business.name}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Chiudi scheda"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 flex-1">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <span className="text-xs text-slate-500 dark:text-slate-400">Modalità visualizzazione dettagli</span>
            <div className="inline-flex rounded-md border border-slate-300 dark:border-slate-700 overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setViewMode('form')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-medium transition-colors ${
                  viewMode === 'form'
                    ? 'theme-accent-btn'
                    : 'surface-input text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                Scheda
              </button>
              <button
                type="button"
                onClick={() => setViewMode('tree')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border-l theme-border transition-colors ${
                  viewMode === 'tree'
                    ? 'theme-accent-btn'
                    : 'surface-input text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <GitFork className="w-3.5 h-3.5" />
                Albero Categorie
              </button>
            </div>
          </div>

          {feedback && (
            <div className="px-3 py-2 text-xs theme-accent-soft border rounded-md">
              {feedback}
            </div>
          )}

          {viewMode === 'tree' ? (
            <BusinessCategoryTree
              business={business}
              onNavigateOutreach={onNavigateOutreach}
              onNavigateProposal={onNavigateProposal}
            />
          ) : (
            <>
          {/* Quick Actions & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Stato CRM
              </label>
              <select
                value={business.crm_status}
                onChange={(e) => handlePatch({ crm_status: e.target.value as CRMStatus }, 'Stato CRM aggiornato')}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              >
                {CRM_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              {isItalianSalesEligible && onNavigateSalesCall && (
                <button
                  onClick={() => onNavigateSalesCall(business.id, isItalianAPlus ? 'a_plus' : 'with_phone')}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium theme-accent-btn rounded-md whitespace-nowrap"
                >
                  <Phone className="w-3.5 h-3.5" />
                  {isItalianAPlus ? 'Chiamata Sales (A+)' : 'Chiamata Sales'}
                </button>
              )}
              <button
                onClick={() => onNavigateOutreach(business.id)}
                disabled={business.do_not_contact}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium theme-accent-soft border disabled:opacity-45 rounded-md whitespace-nowrap"
              >
                <Mail className="w-3.5 h-3.5" />
                Prepara Messaggio
              </button>
              <button
                onClick={() => onNavigateProposal(business.id)}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium theme-accent-outline border rounded-md whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Crea Proposta PDF
              </button>
            </div>
          </div>

          {/* Website Presence & Live Audit */}
          <div className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Presenza Online & Analisi Tecnica
              </h3>
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {PRESENCE_LABELS[business.presence_category].it}
              </span>
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="url"
                  value={websiteInput}
                  onChange={(e) => setWebsiteInput(e.target.value)}
                  placeholder="https://esempio-azienda.it (vuoto se assente)"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                onClick={handleAnalyze}
                disabled={analyzing || findingDdg}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                {analyzing ? 'Verifica & Analisi...' : websiteInput.trim() ? 'Analizza Sito' : 'Cerca & Analizza'}
              </button>
              <button
                type="button"
                onClick={handleFindWebsiteDdg}
                disabled={findingDdg || analyzing}
                title="Cerca e verifica il sito web ufficiale tramite chiamate gratuite DuckDuckGo e analisi dominio email"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium theme-accent-soft border rounded-md whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Search className={`w-3.5 h-3.5 ${findingDdg ? 'animate-pulse' : ''}`} />
                {findingDdg ? 'Cerco DDG...' : 'DuckDuckGo 0 €'}
              </button>
              {business.website_url && (
                <a
                  href={business.website_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center px-2.5 py-2 text-slate-600 dark:text-slate-300 hover:text-[var(--accent-text)] border theme-border rounded-md"
                  title="Apri sito in nuova scheda"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
            </div>

            {bd && (
              <div className="pt-2 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">
                    Valutazione sito: <strong className="text-slate-900 dark:text-slate-100">{bd.classification}</strong>
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-sm text-slate-900 dark:text-slate-100">
                    {bd.total}/100
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                  {[
                    { label: 'Design', val: bd.design, max: 20 },
                    { label: 'UX', val: bd.ux, max: 20 },
                    { label: 'Mobile', val: bd.mobile, max: 20 },
                    { label: 'Velocità', val: bd.performance, max: 15 },
                    { label: 'Funzioni', val: bd.features, max: 15 },
                    { label: 'SEO/Sec', val: bd.seoSecurity, max: 10 },
                  ].map((m) => (
                    <div
                      key={m.label}
                      className="p-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-md"
                    >
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{m.label}</div>
                      <div className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {m.val}/{m.max}
                      </div>
                    </div>
                  ))}
                </div>
                {bd.responseTimeMs !== undefined && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span>TTFB: {bd.responseTimeMs} ms</span>
                    <span>HTML: {bd.htmlSizeKb ?? '-'} KB</span>
                    <span>HTTPS: {bd.isHttps ? 'Sì' : 'No'}</span>
                    <span>Viewport Mobile: {bd.hasViewportMeta ? 'Sì' : 'No'}</span>
                    <span>Modulo Contatto: {bd.hasContactForm ? 'Sì' : 'No'}</span>
                  </div>
                )}
              </div>
            )}

            {/* Verifiable Issues */}
            {business.issues.length > 0 && (
              <div className="pt-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Evidenze tecniche rilevate
                </div>
                <ul className="space-y-1.5">
                  {business.issues.map((issue, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span>{issue}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Commercial Opportunity & Pricing */}
          <div className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Opportunità Commerciale & Prezzo Indicativo
              </h3>
              <span className="font-mono tabular-nums text-sm font-semibold theme-accent-text">
                {business.price_min_eur.toLocaleString('it-IT')}–{business.price_max_eur.toLocaleString('it-IT')} €
              </span>
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300">
              Servizio consigliato: <strong>{business.recommended_service}</strong>
              {business.estimated_timeline && (
                <span className="text-slate-500 dark:text-slate-400"> · Tempi stimati: {business.estimated_timeline}</span>
              )}
            </div>
            {business.ai_summary && (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{business.ai_summary}</p>
            )}
            {business.opportunities.length > 0 && (
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                {business.opportunities.map((opp, idx) => (
                  <li key={idx} className="flex items-start gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>{opp}</span>
                  </li>
                ))}
              </ul>
            )}

            {/* Explainable Lead Score + Override */}
            <div className="pt-2 flex items-center justify-between gap-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md p-3">
              <div className="text-xs">
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Lead Score:{' '}
                  <span
                    className={`font-mono tabular-nums ${
                      business.lead_score > 95 ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''
                    }`}
                  >
                    {business.lead_score}/100
                  </span>
                  {(business.lead_score > 95 || business.lead_score_breakdown) && (
                    <span
                      className={`font-normal ${
                        business.lead_score > 95
                          ? 'text-amber-700 dark:text-amber-300 font-medium'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {' '}
                      ·{' '}
                      {business.lead_score > 95
                        ? 'Super Speciale A+ (>95)'
                        : business.lead_score_breakdown?.tier}
                    </span>
                  )}
                </div>
                {business.lead_score_breakdown && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                    {business.lead_score_breakdown.siteEase !== undefined
                      ? `Sito & Difetti ${business.lead_score_breakdown.siteEase}/40 · Contatti ${business.lead_score_breakdown.contactability}/25 · Settore ${business.lead_score_breakdown.sectorFit}/20 · Valore/Costi ${business.lead_score_breakdown.projectValue}/15`
                      : `Gap Web ${business.lead_score_breakdown.webGap}/35 · Contatto ${business.lead_score_breakdown.contactability}/20 · Settore ${business.lead_score_breakdown.sectorFit}/20 · Valore ${business.lead_score_breakdown.projectValue}/15`}
                    {business.lead_score_breakdown.manualOverride ? ' · Modifica manuale' : ''}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={leadScoreInput}
                  onChange={(e) => setLeadScoreInput(Number(e.target.value))}
                  className="w-16 px-2 py-1 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                />
                <button
                  onClick={() => handlePatch({ lead_score: leadScoreInput }, 'Lead score aggiornato')}
                  className="px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Modifica
                </button>
              </div>
            </div>
          </div>

          {/* Public Contacts */}
          <div className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Contatti Aziendali Pubblici
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Email pubblica</label>
                <input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="Non rilevata"
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Telefono aziendale</label>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="Non rilevato"
                    className="w-full pl-8 pr-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                  />
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-400">
              {business.address && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" /> {business.address}
                </span>
              )}
              {business.facebook_url && (
                <a href={business.facebook_url} target="_blank" rel="noopener noreferrer" className="theme-accent-text hover:underline">
                  Facebook
                </a>
              )}
              {business.instagram_url && (
                <a href={business.instagram_url} target="_blank" rel="noopener noreferrer" className="theme-accent-text hover:underline">
                  Instagram
                </a>
              )}
              {business.linkedin_url && (
                <a href={business.linkedin_url} target="_blank" rel="noopener noreferrer" className="theme-accent-text hover:underline">
                  LinkedIn
                </a>
              )}
              {business.contact_source && <span>Fonte: {business.contact_source}</span>}
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Note operative</label>
              <textarea
                rows={3}
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="Annotazioni commerciali, verifiche manuali..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleVerifyContacts}
                disabled={verifyingContacts || saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium theme-accent-outline border rounded-md disabled:opacity-50 whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {verifyingContacts ? 'Verifica DNS MX...' : 'Verifica Email & Telefono'}
              </button>
              <button
                onClick={() =>
                  handlePatch(
                    { email: emailInput, phone: phoneInput, notes: notesInput, website_url: websiteInput },
                    'Dati e note salvati'
                  )
                }
                disabled={saving}
                className="px-4 py-1.5 text-xs font-medium theme-accent-btn rounded-md"
              >
                {saving ? 'Salvataggio...' : 'Salva Modifiche'}
              </button>
            </div>
          </div>

          {/* GDPR & Compliance Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={business.do_not_contact}
                onChange={(e) =>
                  handlePatch(
                    { do_not_contact: e.target.checked },
                    e.target.checked ? 'Opposizione GDPR registrata' : 'Blocco contatto rimosso'
                  )
                }
                className="rounded border-slate-300 text-red-600"
              />
              <ShieldAlert className="w-3.5 h-3.5 text-red-600" />
              <span>Contrassegna "Da non ricontattare" (Opt-out GDPR)</span>
            </label>

            {!confirmDelete ? (
              <button
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 text-xs text-red-600 hover:text-red-700"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Elimina scheda (GDPR)
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleDelete}
                  className="px-2.5 py-1 text-xs font-medium bg-red-600 text-white rounded hover:bg-red-700"
                >
                  Conferma eliminazione
                </button>
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-1 text-xs text-slate-600 dark:text-slate-400"
                >
                  Annulla
                </button>
              </div>
            )}
          </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
