import React, { useEffect, useState } from 'react';
import { ShieldCheck, Ban } from 'lucide-react';
import type { ZeroCostServiceQuota } from '../types';
import { safeFetchJson } from '../utils/safeFetch';

export const ZeroCostMonitorView: React.FC = () => {
  const [services, setServices] = useState<ZeroCostServiceQuota[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await safeFetchJson<{ services?: ZeroCostServiceQuota[] }>('/api/zero-cost');
      if (res.ok && res.data) setServices(res.data.services || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleToggle = async (serviceId: string, enabled: boolean) => {
    const res = await safeFetchJson<{ services?: ZeroCostServiceQuota[] }>('/api/zero-cost/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ service_id: serviceId, enabled }),
    });
    if (res.ok && res.data?.services) {
      setServices(res.data.services);
    }
  };

  const freeServices = services.filter((s) => !s.prohibited);
  const blockedServices = services.filter((s) => s.prohibited);
  const totalRequestsToday = freeServices.reduce((acc, s) => acc + s.requests_today, 0);
  const totalBlocked = services.reduce((acc, s) => acc + s.blocked_count, 0);

  return (
    <div className="space-y-6">
      {/* Zero-Cost Guard Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Spesa Totale / Budget Massimo</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 mt-1">
            0,00 € / 0,00 €
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Blocco preventivo attivo su qualsiasi API a pagamento
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Richieste Gratuite Oggi</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-1">
            {totalRequestsToday}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {freeServices.filter((s) => s.enabled).length} integrazioni gratuite attive
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Richieste Bloccate dal Guard</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-1">
            {totalBlocked}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {blockedServices.length} servizi commerciali interdetti
          </div>
        </div>
      </div>

      {/* Free Services Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Integrazioni Gratuite Verificate & Quote Rimanenti
            </h3>
          </div>
          <button
            onClick={loadData}
            className="text-xs theme-accent-text hover:underline"
          >
            Aggiorna conteggi
          </button>
        </div>

        {loading && services.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">Caricamento monitor quote...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/40">
                  <th className="py-2.5 px-4 font-medium">Servizio & Condizioni</th>
                  <th className="py-2.5 px-4 font-medium">Costo / Carta</th>
                  <th className="py-2.5 px-4 font-medium text-right">Oggi / Limite</th>
                  <th className="py-2.5 px-4 font-medium text-right">Mese / Limite</th>
                  <th className="py-2.5 px-4 font-medium text-right">Rimanenti oggi</th>
                  <th className="py-2.5 px-4 font-medium text-right">Stato</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {freeServices.map((s) => {
                  const remainingToday = Math.max(0, s.daily_limit - s.requests_today);
                  const exhausted = remainingToday === 0;
                  return (
                    <tr key={s.service_id}>
                      <td className="py-3 px-4 max-w-md">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{s.name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{s.terms_note}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-emerald-700 dark:text-emerald-400 font-medium">
                        <div>0 € · No carta</div>
                        {s.requires_api_key && (
                          <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            {s.has_api_key ? 'Chiave server configurata' : 'Chiave opzionale non impostata'}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {s.requests_today} / {s.daily_limit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {s.requests_month} / {s.monthly_limit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                        {remainingToday}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          onClick={() => handleToggle(s.service_id, !s.enabled)}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded border ${
                            exhausted
                              ? 'border-amber-300 text-amber-700 bg-amber-50'
                              : s.enabled
                                ? 'theme-nav-active theme-border-strong'
                                : 'theme-border text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {exhausted ? 'Quota esaurita' : s.enabled ? 'Attivo (Sospendi)' : 'Sospeso (Attiva)'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Blocked Paid Services */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Ban className="w-4 h-4 text-red-600" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Servizi a Pagamento o con Rischio Addebito (Blocco Permanente)
          </h3>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {blockedServices.map((s) => (
            <div key={s.service_id} className="px-6 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">{s.name}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{s.terms_note}</div>
              </div>
              <span className="font-medium text-red-600 dark:text-red-400">
                Disabilitato permanentemente · 0 richieste consentite
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
