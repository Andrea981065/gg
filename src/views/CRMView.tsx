import React, { useState } from 'react';
import { CRM_STATUSES, type BusinessRecord, type CRMStatus } from '../types';
import { safeFetchJson } from '../utils/safeFetch';

interface CRMViewProps {
  businesses: BusinessRecord[];
  onSelectBusiness: (b: BusinessRecord) => void;
  onRefresh: () => void;
}

export const CRMView: React.FC<CRMViewProps> = ({ businesses, onSelectBusiness, onRefresh }) => {
  const [activeStage, setActiveStage] = useState<CRMStatus | 'all'>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const stageCounts = CRM_STATUSES.map((st) => ({
    status: st,
    count: businesses.filter((b) => b.crm_status === st).length,
  }));

  const visible = activeStage === 'all' ? businesses : businesses.filter((b) => b.crm_status === activeStage);

  const handleStageChange = async (e: React.ChangeEvent<HTMLSelectElement>, id: string) => {
    e.stopPropagation();
    setUpdatingId(id);
    try {
      const res = await safeFetchJson(`/api/businesses/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ crm_status: e.target.value }),
      });
      if (res.ok) {
        onRefresh();
      }
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Stage Filter Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setActiveStage('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeStage === 'all'
                ? 'theme-accent-btn'
                : 'text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            Tutti ({businesses.length})
          </button>
          {stageCounts.map((item) => (
            <button
              key={item.status}
              onClick={() => setActiveStage(item.status)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeStage === item.status
                  ? 'theme-accent-btn'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              {item.status} (<span className="font-mono tabular-nums">{item.count}</span>)
            </button>
          ))}
        </div>
      </div>

      {/* CRM Pipeline Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        {visible.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Nessun lead in questa fase CRM.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                  <th className="py-2.5 px-4 font-medium">Azienda</th>
                  <th className="py-2.5 px-4 font-medium">Settore & Città</th>
                  <th className="py-2.5 px-4 font-medium">Opportunità</th>
                  <th className="py-2.5 px-4 font-medium text-right">Valore</th>
                  <th className="py-2.5 px-4 font-medium text-right">Lead Score</th>
                  <th className="py-2.5 px-4 font-medium">Stato Pipeline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {visible.map((b) => (
                  <tr
                    key={b.id}
                    onClick={() => onSelectBusiness(b)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                      <div>{b.name}</div>
                      <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        {b.email || b.phone || 'Contatto da verificare'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                      {b.category} · {b.city}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300 max-w-[240px] truncate">
                      {b.recommended_service}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {b.price_min_eur}–{b.price_max_eur} €
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold theme-accent-text">
                      {b.lead_score}
                    </td>
                    <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={b.crm_status}
                        disabled={updatingId === b.id}
                        onChange={(e) => handleStageChange(e, b.id)}
                        className="px-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                      >
                        {CRM_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
