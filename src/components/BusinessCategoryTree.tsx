import React, { useMemo, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Globe,
  Smartphone,
  Scissors,
  AlertTriangle,
  Users,
  ExternalLink,
  Mail,
  FileText,
  ArrowRight,
  GitFork,
} from 'lucide-react';
import { PRESENCE_LABELS, type BusinessRecord, type LeadsNavigationFilter } from '../types';

interface BusinessCategoryTreeProps {
  business: BusinessRecord;
  allBusinesses?: BusinessRecord[];
  onChangeBusiness?: (b: BusinessRecord) => void;
  onOpenDrawer?: (b: BusinessRecord) => void;
  onGoToLeads?: (filter: LeadsNavigationFilter) => void;
  onNavigateOutreach?: (businessId: string) => void;
  onNavigateProposal?: (businessId: string) => void;
  compact?: boolean;
}

type BranchKey = 'web' | 'app' | 'cost' | 'issues' | 'crm';

export const BusinessCategoryTree: React.FC<BusinessCategoryTreeProps> = ({
  business,
  allBusinesses,
  onChangeBusiness,
  onOpenDrawer,
  onGoToLeads,
  onNavigateOutreach,
  onNavigateProposal,
  compact = false,
}) => {
  const [expanded, setExpanded] = useState<Record<BranchKey, boolean>>({
    web: true,
    app: true,
    cost: true,
    issues: true,
    crm: !compact,
  });

  const toggleBranch = (key: BranchKey) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllExpanded = (open: boolean) => {
    setExpanded({ web: open, app: open, cost: open, issues: open, crm: open });
  };

  const appOpps = useMemo(
    () =>
      business.opportunities.filter(
        (o) =>
          o.startsWith('APP/Software') ||
          /app|prenotaz|booking|portale|agenda|catalogo|software/i.test(o)
      ),
    [business.opportunities]
  );

  const otherOpps = useMemo(
    () => business.opportunities.filter((o) => !appOpps.includes(o)),
    [business.opportunities, appOpps]
  );

  const isAppCategory =
    business.recommended_category === 'custom_app' || appOpps.length > 0;
  const isCostCategory =
    business.recommended_category === 'cost_reduction' ||
    Boolean(business.score_breakdown?.costReductionOpportunity);

  const bd = business.score_breakdown;

  const branches: Array<{
    key: BranchKey;
    title: string;
    summary: string;
    highlight?: 'cyan' | 'emerald' | 'amber' | 'neutral';
    icon: React.ComponentType<{ className?: string }>;
    action?: { label: string; onClick: () => void };
    leaves: Array<{ label: string; value: string; tone?: 'warn' | 'good' | 'accent' }>;
  }> = [
    {
      key: 'web',
      title: 'Categoria 1 · Presenza Web & Audit Tecnico',
      summary: PRESENCE_LABELS[business.presence_category].it,
      highlight: 'neutral',
      icon: Globe,
      action: onGoToLeads
        ? {
            label: `Filtra Cat. ${business.presence_category}`,
            onClick: () =>
              onGoToLeads({
                scope: business.presence_category,
                label: PRESENCE_LABELS[business.presence_category].it,
              }),
          }
        : undefined,
      leaves: [
        {
          label: 'Dominio / URL',
          value: business.website_url || 'Nessun sito rilevato',
        },
        {
          label: 'Punteggio Sito',
          value:
            business.website_score !== null
              ? `${business.website_score}/100 (${bd?.classification || 'Analizzato'})`
              : 'Non ancora analizzato',
          tone:
            business.website_score !== null && business.website_score < 55
              ? 'warn'
              : 'good',
        },
        ...(bd?.responseTimeMs !== undefined
          ? [
              {
                label: 'Prestazioni & Sicurezza',
                value: `TTFB ${bd.responseTimeMs} ms · ${bd.htmlSizeKb ?? '-'} KB · HTTPS: ${bd.isHttps ? 'Sì' : 'No'} · Mobile: ${bd.hasViewportMeta ? 'Sì' : 'No'}`,
              },
            ]
          : []),
      ],
    },
    {
      key: 'app',
      title: 'Categoria 2 · Opportunità App, Booking & Software',
      summary: isAppCategory
        ? business.recommended_service
        : `${otherOpps.length} opportunità web standard`,
      highlight: isAppCategory ? 'cyan' : 'neutral',
      icon: Smartphone,
      action: onGoToLeads
        ? {
            label: 'Tutte le Opportunità App',
            onClick: () =>
              onGoToLeads({
                scope: 'app_opportunities',
                label: 'Opportunità App / Software',
              }),
          }
        : undefined,
      leaves: [
        {
          label: 'Servizio Consigliato',
          value: business.recommended_service || 'Sito web professionale',
          tone: isAppCategory ? 'accent' : undefined,
        },
        {
          label: 'Valore & Tempistiche',
          value: `${business.price_min_eur.toLocaleString('it-IT')}–${business.price_max_eur.toLocaleString('it-IT')} €${
            business.estimated_timeline ? ` · ${business.estimated_timeline}` : ''
          }`,
        },
        ...(appOpps.length > 0
          ? appOpps.map((op, i) => ({
              label: `Modulo App ${i + 1}`,
              value: op,
              tone: 'accent' as const,
            }))
          : otherOpps.slice(0, 3).map((op, i) => ({
              label: `Proposta ${i + 1}`,
              value: op,
            }))),
      ],
    },
    {
      key: 'cost',
      title: 'Categoria 3 · Taglio Costi & Stack Piattaforma',
      summary: isCostCategory
        ? `Riduzione costi possibile (${bd?.detectedPlatform || 'stack migliorabile'})`
        : bd?.detectedPlatform
          ? `Piattaforma rilevata: ${bd.detectedPlatform}`
          : 'Nessun canone critico rilevato',
      highlight: isCostCategory ? 'emerald' : 'neutral',
      icon: Scissors,
      action: onGoToLeads
        ? {
            label: 'Filtra Taglio Costi',
            onClick: () =>
              onGoToLeads({
                scope: 'cost_reduction',
                label: 'Opportunità taglio costi di mantenimento',
              }),
          }
        : undefined,
      leaves: [
        {
          label: 'Piattaforma Rilevata',
          value: bd?.detectedPlatform || 'Sito statico / sconosciuta',
        },
        {
          label: 'Margine Risparmio',
          value: isCostCategory
            ? bd?.costReductionNote ||
              'Possibile migrazione verso hosting/codice leggero eliminando abbonamenti mensili e plugin pesanti'
            : 'Non rilevati canoni o commissioni elevate automatiche',
          tone: isCostCategory ? 'good' : undefined,
        },
      ],
    },
    {
      key: 'issues',
      title: 'Categoria 4 · Criticità Tecniche Verificate',
      summary: `${business.issues.length} evidenze rilevate`,
      highlight: business.issues.length > 0 ? 'amber' : 'neutral',
      icon: AlertTriangle,
      leaves:
        business.issues.length > 0
          ? business.issues.slice(0, 5).map((issue, idx) => ({
              label: `Evidenza ${idx + 1}`,
              value: issue,
              tone: 'warn' as const,
            }))
          : [
              {
                label: 'Stato tecnico',
                value:
                  business.presence_category === 'A'
                    ? 'Sito assente: nessuna pagina web indicizzata'
                    : 'Nessuna anomalia bloccante registrata',
              },
            ],
    },
    {
      key: 'crm',
      title: 'Categoria 5 · Contatti Pubblici & Stato CRM',
      summary: `${business.crm_status} · ${business.email || business.phone || 'Contatto da verificare'}`,
      highlight: 'neutral',
      icon: Users,
      leaves: [
        {
          label: 'Email & Telefono',
          value: `${business.email || 'Email non rilevata'} · ${business.phone || 'Tel non rilevato'}`,
        },
        {
          label: 'Indirizzo & Fonte',
          value: `${business.address || business.city}${business.contact_source ? ` · Fonte: ${business.contact_source}` : ''}`,
        },
        {
          label: 'Stato Pipeline & GDPR',
          value: `${business.crm_status}${business.do_not_contact ? ' · OPT-OUT GDPR attivo' : ''}`,
          tone: business.do_not_contact ? 'warn' : undefined,
        },
      ],
    },
  ];

  const allExpanded = Object.values(expanded).every(Boolean);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col">
      {/* Header Toolbar */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <GitFork className="w-4 h-4 theme-accent-text shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Albero Dettagli · Azienda → Categoria
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Struttura gerarchica di opportunità, costi e contatti
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {allBusinesses && allBusinesses.length > 1 && onChangeBusiness && (
            <select
              value={business.id}
              onChange={(e) => {
                const found = allBusinesses.find((item) => item.id === e.target.value);
                if (found) onChangeBusiness(found);
              }}
              aria-label="Seleziona azienda nell'albero"
              className="max-w-[190px] px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
            >
              {allBusinesses.slice(0, 80).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.country})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setAllExpanded(!allExpanded)}
            className="px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded"
          >
            {allExpanded ? 'Comprimi' : 'Espandi'}
          </button>
        </div>
      </div>

      {/* Tree Canvas */}
      <div className="p-4 space-y-3 overflow-y-auto max-h-[445px]">
        {/* LEVEL 1: ROOT COMPANY NODE */}
        <div className="p-3 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-md">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded theme-accent-btn flex items-center justify-center shrink-0 mt-0.5">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {business.name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {business.category} · {business.city}, {business.country}
                </div>
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="text-xs font-mono tabular-nums font-semibold theme-accent-text">
                Score {business.lead_score}/100
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {business.price_min_eur.toLocaleString('it-IT')}–{business.price_max_eur.toLocaleString('it-IT')} €
              </div>
            </div>
          </div>

          {/* Quick Actions on Root Node */}
          <div className="mt-2.5 pt-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
            {onOpenDrawer && (
              <button
                type="button"
                onClick={() => onOpenDrawer(business)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium theme-accent-btn rounded"
              >
                <ExternalLink className="w-3 h-3" />
                Apri Scheda
              </button>
            )}
            {onGoToLeads && (
              <button
                type="button"
                onClick={() =>
                  onGoToLeads({
                    country: business.country,
                    label: `Aziende in ${business.country}`,
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-700 dark:text-slate-300 border theme-border rounded hover:bg-black/5 dark:hover:bg-white/10"
              >
                <span>Filtra {business.country}</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
            {onNavigateOutreach && !business.do_not_contact && (
              <button
                type="button"
                onClick={() => onNavigateOutreach(business.id)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] theme-accent-soft border rounded"
              >
                <Mail className="w-3 h-3" />
                Messaggio
              </button>
            )}
            {onNavigateProposal && (
              <button
                type="button"
                onClick={() => onNavigateProposal(business.id)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <FileText className="w-3 h-3" />
                PDF
              </button>
            )}
          </div>
        </div>

        {/* LEVEL 2: CATEGORY BRANCHES CONNECTED VIA TREE SPINE */}
        <div className="relative pl-5 space-y-2.5">
          {/* Vertical Spine */}
          <div
            aria-hidden="true"
            className="absolute left-2 top-0 bottom-3 w-px bg-slate-300 dark:bg-slate-700"
          />

          {branches.map((branch) => {
            const Icon = branch.icon;
            const isOpen = expanded[branch.key];
            const iconColor =
              branch.highlight === 'cyan'
                ? 'text-cyan-600 dark:text-cyan-400'
                : branch.highlight === 'emerald'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : branch.highlight === 'amber'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400';

            return (
              <div key={branch.key} className="relative">
                {/* Horizontal Elbow Connector to Branch */}
                <div
                  aria-hidden="true"
                  className="absolute -left-3 top-4 w-3 h-px bg-slate-300 dark:bg-slate-700"
                />

                <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                  {/* Category Branch Header */}
                  <div className="px-3 py-2 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleBranch(branch.key)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {branch.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {branch.summary}
                        </div>
                      </div>
                    </button>

                    {branch.action && (
                      <button
                        type="button"
                        onClick={branch.action.onClick}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium theme-accent-text hover:underline shrink-0 whitespace-nowrap"
                      >
                        {branch.action.label}
                        <ArrowRight className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>

                  {/* LEVEL 3: DETAIL LEAVES */}
                  {isOpen && (
                    <div className="px-3 py-2 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
                      <div className="relative pl-4 space-y-1.5">
                        <div
                          aria-hidden="true"
                          className="absolute left-1 top-1 bottom-1 w-px bg-slate-200 dark:bg-slate-800"
                        />
                        {branch.leaves.map((leaf, idx) => (
                          <div key={idx} className="relative flex items-start gap-2 text-[11px]">
                            <div
                              aria-hidden="true"
                              className="absolute -left-3 top-2 w-2.5 h-px bg-slate-200 dark:bg-slate-800"
                            />
                            <span className="text-slate-500 dark:text-slate-400 shrink-0 w-28 truncate">
                              {leaf.label}:
                            </span>
                            <span
                              className={`min-w-0 break-words ${
                                leaf.tone === 'warn'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : leaf.tone === 'good'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : leaf.tone === 'accent'
                                      ? 'text-cyan-700 dark:text-cyan-400 font-medium'
                                      : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {leaf.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
