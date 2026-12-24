import React, { useMemo, useState } from 'react';
import { Search, ArrowRight, ArrowUpRight, Phone, Award } from 'lucide-react';
import type {
  BusinessRecord,
  DashboardStats,
  LeadsNavigationFilter,
  LeadsQuickScope,
  SalesCallFilter,
  TimeOfDayPhase,
} from '../types';
import { HorizontalBarChart, TrendSparkChart } from '../components/SvgCharts';
import { LiveWorldGlobe } from '../components/LiveWorldGlobe';
import { BusinessCategoryTree } from '../components/BusinessCategoryTree';

interface DashboardViewProps {
  stats: DashboardStats | null;
  businesses: BusinessRecord[];
  loading: boolean;
  autopilotActive?: boolean;
  activePhase?: TimeOfDayPhase;
  onGoToSearch: () => void;
  onGoToLeads: (filter?: LeadsNavigationFilter) => void;
  onGoToOutreach: () => void;
  onGoToSalesCalls: (initialFilter?: SalesCallFilter) => void;
  onSelectBusiness: (b: BusinessRecord) => void;
  onNavigateOutreach: (businessId: string) => void;
  onNavigateProposal: (businessId: string) => void;
}

function formatCompactAmount(value: number): string {
  if (value >= 999_500) {
    const m = value / 1_000_000;
    const formatted = m >= 100 ? Math.round(m).toString() : m.toFixed(1).replace(/\.0$/, '').replace('.', ',');
    return `${formatted}M`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}k`;
  }
  return `${Math.round(value)}`;
}

function formatKpiCount(value: number): string {
  if (value >= 1_000_000) {
    return formatCompactAmount(value);
  }
  return value.toLocaleString('it-IT');
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  stats,
  businesses,
  loading,
  autopilotActive = false,
  activePhase = 'morning',
  onGoToSearch,
  onGoToLeads,
  onGoToOutreach,
  onGoToSalesCalls,
  onSelectBusiness,
  onNavigateOutreach,
  onNavigateProposal,
}) => {
  const [selectedTreeId, setSelectedTreeId] = useState<string>('');
  const [selectedCountry, setSelectedCountry] = useState<string>('');

  const treeBusinesses = useMemo(() => {
    if (!selectedCountry) return businesses;
    const filtered = businesses.filter((b) => b.country === selectedCountry);
    return filtered.length > 0 ? filtered : businesses;
  }, [businesses, selectedCountry]);

  const treeBusiness = useMemo(() => {
    if (treeBusinesses.length === 0) return null;
    if (selectedTreeId) {
      const found = treeBusinesses.find((b) => b.id === selectedTreeId);
      if (found) return found;
    }
    // Default to highest-opportunity business with app/cost/website gap
    return (
      treeBusinesses.find(
        (b) =>
          b.recommended_category === 'custom_app' ||
          b.recommended_category === 'cost_reduction' ||
          b.opportunities.some((o) => o.startsWith('APP/Software'))
      ) || treeBusinesses[0]
    );
  }, [treeBusinesses, selectedTreeId]);

  if (loading && !stats) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4">
          {Array.from({ length: 12 }).map((_, i) => (
            <div
              key={i}
              className="h-24 surface-card theme-border border rounded-xl opacity-75"
            />
          ))}
        </div>
      </div>
    );
  }

  if (!stats || stats.totalBusinesses === 0) {
    return (
      <div className="surface-card theme-border border rounded-2xl p-8 sm:p-10 text-center max-w-2xl mx-auto mt-6">
        <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 text-balance">
          Avvia la prima ricerca globale a costo zero
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 max-w-lg mx-auto leading-relaxed">
          Nessuna azienda ancora salvata nel database SQLite locale. Interroga OpenStreetMap in qualsiasi città del mondo per individuare attività senza sito web, verificare i siti esistenti e generare opportunità commerciali a 0 €.
        </p>
        <div className="mt-6 flex justify-center">
          <button
            onClick={onGoToSearch}
            className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-medium theme-accent-btn rounded-xl shadow-sm transition-colors whitespace-nowrap"
          >
            <Search className="w-4 h-4" />
            Vai a Ricerca Aziende
          </button>
        </div>
      </div>
    );
  }

  const kpis: Array<{
    label: string;
    value: string | number;
    sub: string;
    onClick: () => void;
    actionHint: string;
  }> = [
    {
      label: 'Aziende trovate',
      value: formatKpiCount(stats.totalBusinesses),
      sub: 'Nel database locale',
      onClick: () => onGoToLeads({ scope: 'all', label: 'Tutte le aziende' }),
      actionHint: 'Apri database',
    },
    {
      label: 'Senza sito web',
      value: formatKpiCount(stats.noWebsite + stats.socialOnly),
      sub: `${stats.noWebsite.toLocaleString('it-IT')} assenti · ${stats.socialOnly.toLocaleString('it-IT')} solo social`,
      onClick: () => onGoToLeads({ scope: 'no_or_social', label: 'Senza sito o solo social (A, B)' }),
      actionHint: 'Filtra A + B',
    },
    {
      label: 'Siti datati / mobile',
      value: formatKpiCount(stats.outdatedWebsites),
      sub: 'Categorie D, F, G',
      onClick: () => onGoToLeads({ scope: 'outdated_dfg', label: 'Siti datati / mobile (D, F, G)' }),
      actionHint: 'Filtra D, F, G',
    },
    {
      label: 'Problemi tecnici',
      value: formatKpiCount(stats.technicalIssues),
      sub: 'Categoria E',
      onClick: () => onGoToLeads({ scope: 'E', label: 'Siti con problemi tecnici (E)' }),
      actionHint: 'Filtra Cat. E',
    },
    {
      label: 'Opportunità app',
      value: formatKpiCount(stats.appOpportunities),
      sub: 'Software / prenotazioni',
      onClick: () => onGoToLeads({ scope: 'app_opportunities', label: 'Opportunità App / Software' }),
      actionHint: 'Vedi opp. app',
    },
    {
      label: 'Aziende analizzate',
      value: formatKpiCount(stats.analyzedCount),
      sub: 'Audit verificati',
      onClick: () => onGoToLeads({ scope: 'analyzed_only', label: 'Aziende già analizzate' }),
      actionHint: 'Filtra audit',
    },
    {
      label: 'Lead prioritari',
      value: formatKpiCount(stats.priorityLeads),
      sub: 'Punteggio ≥ 75/100',
      onClick: () => onGoToLeads({ scope: 'all', minScore: 75, label: 'Lead prioritari (≥ 75/100)' }),
      actionHint: 'Filtra ≥ 75',
    },
    {
      label: 'Contatti verificati',
      value: formatKpiCount(stats.verifiedContacts),
      sub: 'Email, tel o modulo',
      onClick: () => onGoToLeads({ scope: 'verified_contacts', label: 'Con email, telefono o modulo' }),
      actionHint: 'Filtra contatti',
    },
    {
      label: 'Messaggi preparati',
      value: formatKpiCount(stats.preparedMessages),
      sub: 'Bozze e invii',
      onClick: onGoToOutreach,
      actionHint: 'Apri messaggi',
    },
    {
      label: 'Risposte ricevute',
      value: formatKpiCount(stats.repliesReceived),
      sub: 'Interazioni registrate',
      onClick: onGoToOutreach,
      actionHint: 'Apri risposte',
    },
    {
      label: 'Opportunità attive',
      value: formatKpiCount(stats.totalOpportunities),
      sub: 'Progetti proponibili',
      onClick: () => onGoToLeads({ scope: 'active_opportunities', label: 'Opportunità commerciali attive' }),
      actionHint: 'Filtra attive',
    },
    {
      label: 'Valore potenziale',
      value: `${formatCompactAmount(stats.pipelineMinEur)}–${formatCompactAmount(stats.pipelineMaxEur)} €`,
      sub: `${stats.pipelineMinEur.toLocaleString('it-IT')}–${stats.pipelineMaxEur.toLocaleString('it-IT')} €`,
      onClick: () => onGoToLeads({ scope: 'active_opportunities', label: 'Pipeline valore stimato' }),
      actionHint: 'Vedi pipeline',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Priority Lanes: Categoria A+ Solo Italia (Collegata solo a Sales) + Chiamata Sales Italia */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => onGoToSalesCalls('a_plus')}
          className="text-left group surface-card surface-card-interactive theme-border-strong border hover:border-[var(--accent-primary)] rounded-xl p-4 sm:p-5 flex items-center justify-between gap-4"
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Award className="w-3.5 h-3.5 theme-accent-text shrink-0" />
              <span className="font-semibold theme-accent-text">
                Categoria A+ · Solo Italia
              </span>
              <span aria-hidden="true">·</span>
              <span>Esclusiva Sales (Score &gt; 95)</span>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatKpiCount(stats.superSpecialAPlus)}
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                Migliori aziende italiane (96–100) · Full Screen
              </span>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-semibold theme-accent-text shrink-0 whitespace-nowrap">
            Apri Sales A+
            <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onGoToSalesCalls('with_phone')}
          className="text-left group surface-card surface-card-interactive theme-border border hover:border-[var(--accent-primary)] rounded-xl p-4 sm:p-5 flex items-center justify-between gap-4"
        >
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Phone className="w-3.5 h-3.5 theme-accent-text shrink-0" />
              <span>Chiamata Sales · Solo Italia</span>
              <span aria-hidden="true">·</span>
              <span>Categoria A e A+</span>
            </div>
            <div className="flex items-baseline gap-3">
              <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatKpiCount(stats.italySalesCallEligible)}
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                Postazione telefonica full screen con copioni
              </span>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-semibold theme-accent-text shrink-0 whitespace-nowrap">
            Apri Chiamate
            <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </span>
        </button>
      </div>

      {/* 12 Actionable KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4">
        {kpis.map((kpi) => (
          <button
            type="button"
            key={kpi.label}
            onClick={kpi.onClick}
            className="text-left group surface-card surface-card-interactive theme-border border rounded-xl p-3.5 sm:p-4"
            title={kpi.actionHint}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs text-slate-600 dark:text-slate-300 truncate">{kpi.label}</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 group-hover:theme-accent-text shrink-0 transition-colors" />
            </div>
            <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1.5">
              {kpi.value}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 truncate">{kpi.sub}</div>
          </button>
        ))}
      </div>

      {/* Interactive 3D Globe (Shopify-style) + Graphical Tree (Azienda -> Categoria -> Dettagli) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">
        <div className="xl:col-span-7">
          <LiveWorldGlobe
            businesses={businesses}
            selectedBusinessId={treeBusiness?.id}
            selectedCountry={selectedCountry}
            activePhase={activePhase}
            onSelectCountry={(country) => {
              setSelectedCountry(country);
              setSelectedTreeId('');
            }}
            onSelectBusinessForTree={(b) => setSelectedTreeId(b.id)}
            onFilterCountry={(country) =>
              onGoToLeads({ country, label: `Aziende in ${country}` })
            }
            autopilotActive={autopilotActive}
          />
        </div>

        <div className="xl:col-span-5">
          {treeBusiness && (
            <BusinessCategoryTree
              business={treeBusiness}
              allBusinesses={treeBusinesses}
              onChangeBusiness={(b) => setSelectedTreeId(b.id)}
              onOpenDrawer={onSelectBusiness}
              onGoToLeads={onGoToLeads}
              onNavigateOutreach={onNavigateOutreach}
              onNavigateProposal={onNavigateProposal}
              compact
            />
          )}
        </div>
      </div>

      {/* Charts Grid (2 columns on tablet & desktop) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
        <TrendSparkChart
          title="Andamento delle acquisizioni"
          subtitle="Nuove aziende salvate, tempo impiegato per ora e medie min / ora / giorno"
          data={stats.acquisitionTrend}
          hourlyDetails={stats.hourlyAcquisitionDetails}
          rates={stats.acquisitionRates}
        />
        <HorizontalBarChart
          title="Presenza online per categoria (A–H)"
          subtitle="Clicca su una barra per aprire i lead filtrati per categoria"
          data={stats.byPresence}
          accentClass="theme-accent-fill"
          onItemClick={(item) => {
            const cat = item.label.replace('Cat. ', '').trim() as LeadsQuickScope;
            onGoToLeads({ scope: cat, label: `Categoria ${cat}` });
          }}
        />
        <HorizontalBarChart
          title="Aziende per settore"
          subtitle="Distribuzione per categoria commerciale"
          data={stats.bySector}
          accentClass="theme-accent-secondary-fill"
        />
        <HorizontalBarChart
          title="Aziende per Paese"
          subtitle="Clicca su un Paese per aprire i lead di quella nazione"
          data={stats.byCountry}
          accentClass="theme-accent-fill opacity-90"
          onItemClick={(item) =>
            onGoToLeads({ country: item.label, label: `Aziende in ${item.label}` })
          }
        />
        <HorizontalBarChart
          title="Opportunità per fascia di prezzo"
          subtitle="Stima valore progetti web e applicativi"
          data={stats.byPriceTier}
          accentClass="theme-accent-secondary-fill opacity-85"
        />
        <HorizontalBarChart
          title="Lead per punteggio (0–100)"
          subtitle="Classificazione priorità commerciale"
          data={stats.byLeadTier}
          accentClass="theme-accent-fill opacity-80"
        />
      </div>

      <div className="flex justify-end">
        <button
          onClick={() => onGoToLeads({ scope: 'all', label: 'Tutte le aziende' })}
          className="inline-flex items-center gap-1.5 text-xs font-semibold theme-accent-text hover:underline"
        >
          Esplora tutte le aziende nel database
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
