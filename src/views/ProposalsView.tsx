import React, { useEffect, useState } from 'react';
import { FileText, Download, Trash2, Plus } from 'lucide-react';
import { jsPDF } from 'jspdf';
import type { BusinessRecord, ProposalRecord } from '../types';
import { safeFetchJson } from '../utils/safeFetch';

interface ProposalsViewProps {
  businesses: BusinessRecord[];
  preselectedBusinessId?: string;
}

export const ProposalsView: React.FC<ProposalsViewProps> = ({ businesses, preselectedBusinessId }) => {
  const [proposals, setProposals] = useState<ProposalRecord[]>([]);
  const [selectedBizId, setSelectedBizId] = useState(preselectedBusinessId || '');
  const [activeProposal, setActiveProposal] = useState<ProposalRecord | null>(null);
  const [generating, setGenerating] = useState(false);

  const loadProposals = async () => {
    const res = await safeFetchJson<{ proposals?: ProposalRecord[] }>('/api/proposals');
    if (res.ok && res.data) {
      const list = res.data.proposals || [];
      setProposals(list);
      if (!activeProposal && list.length > 0) {
        setActiveProposal(list[0]);
      }
    }
  };

  useEffect(() => {
    void loadProposals();
  }, []);

  useEffect(() => {
    if (preselectedBusinessId) {
      setSelectedBizId(preselectedBusinessId);
    } else if (!selectedBizId && businesses.length > 0) {
      setSelectedBizId(businesses[0].id);
    }
  }, [preselectedBusinessId, businesses.length]);

  const handleGenerate = async () => {
    if (!selectedBizId) return;
    setGenerating(true);
    try {
      const res = await safeFetchJson<{ proposal?: ProposalRecord }>('/api/proposals/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ business_id: selectedBizId }),
      });
      if (res.ok && res.data?.proposal) {
        await loadProposals();
        setActiveProposal(res.data.proposal);
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await safeFetchJson(`/api/proposals/${id}`, { method: 'DELETE' });
    if (res.ok) {
      if (activeProposal?.id === id) setActiveProposal(null);
      await loadProposals();
    }
  };

  const handleExportPdf = (p: ProposalRecord) => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const margin = 18;
    const maxW = 174;
    let y = 20;

    const addSection = (heading: string, content: string | string[]) => {
      if (y > 265) {
        doc.addPage();
        y = 20;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(heading, margin, y);
      y += 6;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(51, 65, 85);

      const linesList = Array.isArray(content) ? content.map((c) => `• ${c}`) : [content];
      for (const item of linesList) {
        const wrapped = doc.splitTextToSize(item, maxW) as string[];
        for (const line of wrapped) {
          if (y > 275) {
            doc.addPage();
            y = 20;
          }
          doc.text(line, margin, y);
          y += 5;
        }
      }
      y += 4;
    };

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(37, 99, 235);
    const titleLines = doc.splitTextToSize(p.title, maxW) as string[];
    doc.text(titleLines, margin, y);
    y += titleLines.length * 7 + 2;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Azienda: ${p.business_name || ''} (${p.business_city || ''}, ${p.business_country || ''}) · Data: ${p.created_at.slice(0, 10)}`,
      margin,
      y
    );
    y += 10;

    addSection('1. Presentazione e Riepilogo', p.executive_summary);
    addSection('2. Situazione Digitale Attuale', p.current_situation);
    addSection('3. Evidenze Tecniche Verificate', p.verified_issues);
    addSection('4. Soluzione Proposta', p.proposed_solution);
    addSection('5. Funzionalità Incluse', p.features);
    addSection(
      '6. Investimento e Tempi Stimati',
      `Fascia indicativa: ${p.price_min_eur.toLocaleString('it-IT')} – ${p.price_max_eur.toLocaleString('it-IT')} € · Consegna stimata: ${p.timeline}`
    );
    addSection('7. Benefici Attesi', p.benefits);
    addSection('8. Prossimi Passaggi', p.next_steps);

    const safeName = (p.business_name || 'proposta').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    doc.save(`proposta-${safeName}.pdf`);
  };

  return (
    <div className="space-y-6">
      {/* Generator Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-wrap items-end gap-4">
        <div className="flex-1 min-w-[260px]">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Genera Proposta Commerciale per Lead
          </label>
          <select
            value={selectedBizId}
            onChange={(e) => setSelectedBizId(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
          >
            {businesses.length === 0 ? (
              <option value="">Nessun lead disponibile</option>
            ) : (
              businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.city}) · {b.recommended_service} ({b.price_min_eur}–{b.price_max_eur} €)
                </option>
              ))
            )}
          </select>
        </div>
        <button
          onClick={handleGenerate}
          disabled={generating || !selectedBizId}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium theme-accent-btn disabled:opacity-45 rounded-md whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          {generating ? 'Creazione...' : 'Crea Proposta'}
        </button>
      </div>

      {/* Master Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
            Proposte Salvate ({proposals.length})
          </div>
          {proposals.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Nessuna proposta generata. Seleziona un'azienda sopra per creare un preventivo dettagliato esportabile in PDF.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[560px] overflow-y-auto">
              {proposals.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setActiveProposal(p)}
                  className={`p-4 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 ${
                    activeProposal?.id === p.id ? 'theme-nav-active' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{p.business_name}</div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(p.id);
                      }}
                      className="text-slate-400 hover:text-red-600"
                      title="Elimina proposta"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1">{p.title}</div>
                  <div className="text-[11px] font-mono tabular-nums theme-accent-text mt-1">
                    {p.price_min_eur}–{p.price_max_eur} € · {p.timeline}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          {!activeProposal ? (
            <div className="h-64 flex flex-col items-center justify-center text-xs text-slate-500 gap-2">
              <FileText className="w-6 h-6 text-slate-400" />
              <span>Seleziona o genera una proposta commerciale per visualizzarla ed esportarla in PDF.</span>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {activeProposal.business_name} · {activeProposal.business_city}, {activeProposal.business_country}
                  </div>
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {activeProposal.title}
                  </h3>
                </div>
                <button
                  onClick={() => handleExportPdf(activeProposal)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium theme-accent-soft border rounded-md whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Esporta PDF (0 €)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 rounded-md p-4 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Investimento indicativo</span>
                  <div className="text-base font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {activeProposal.price_min_eur.toLocaleString('it-IT')} – {activeProposal.price_max_eur.toLocaleString('it-IT')} €
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Tempi di realizzazione stimati</span>
                  <div className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {activeProposal.timeline}
                  </div>
                </div>
              </div>

              <div className="space-y-4 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                <div>
                  <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Presentazione & Sintesi</h4>
                  <p>{activeProposal.executive_summary}</p>
                </div>
                <div>
                  <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Situazione Digitale Attuale</h4>
                  <p>{activeProposal.current_situation}</p>
                </div>
                <div>
                  <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Problemi Effettivamente Verificati</h4>
                  <ul className="list-disc pl-5 space-y-1">
                    {activeProposal.verified_issues.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Soluzione Proposta & Funzionalità</h4>
                  <p className="mb-2">{activeProposal.proposed_solution}</p>
                  <ul className="list-disc pl-5 space-y-1">
                    {activeProposal.features.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div>
                    <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Benefici</h4>
                    <ul className="list-disc pl-5 space-y-1">
                      {activeProposal.benefits.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">Prossimi Passaggi</h4>
                    <ul className="list-disc pl-5 space-y-1">
                      {activeProposal.next_steps.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
