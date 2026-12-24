import React, { useEffect, useRef, useState } from 'react';
import {
  HardDriveDownload,
  FolderDown,
  FileSpreadsheet,
  FileJson,
  Mail,
  Check,
  Upload,
  Clock,
  AlertCircle,
} from 'lucide-react';
import { formatCountdownMMSS, type BackupManagerState } from '../hooks/useBackupManager';
import { downloadProtectedFile } from '../utils/authClient';

interface LocalSaveMenuProps {
  variant?: 'header' | 'sidebar';
  language?: 'it' | 'en';
  backup: BackupManagerState;
}

export const LocalSaveMenu: React.FC<LocalSaveMenuProps> = ({
  variant = 'header',
  language = 'it',
  backup,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    autoBackupEnabled,
    secondsRemaining,
    busy,
    importing,
    lastSaved,
    statusNote,
    statusError,
    toggleAutoBackup,
    markSavedNow,
    handleSaveToFolderOrDownload,
    handleDownloadChunkedJson,
    triggerAutoJsonBackup,
    importBackupFiles,
  } = backup;

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    await importBackupFiles(files);
  };

  const countdownLabel = formatCountdownMMSS(secondsRemaining);

  if (variant === 'sidebar') {
    return (
      <div className="space-y-2.5 pt-2.5 border-t border-slate-200 dark:border-slate-800">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".json,.csv,application/json,text/csv"
          onChange={handleFileSelected}
          className="hidden"
        />

        <button
          type="button"
          onClick={handleSaveToFolderOrDownload}
          disabled={busy}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium theme-accent-btn disabled:opacity-60 rounded-md whitespace-nowrap"
        >
          <HardDriveDownload className="w-3.5 h-3.5 shrink-0" />
          <span>{busy ? 'Salvataggio...' : language === 'it' ? 'Salva Dati sul PC' : 'Save Locally'}</span>
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
          className="w-full flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium theme-accent-outline border disabled:opacity-60 rounded-md whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5 shrink-0" />
          <span>{importing ? 'Importazione...' : language === 'it' ? 'Carica JSON / CSV' : 'Upload JSON / CSV'}</span>
        </button>

        {/* Auto-backup 20 min On/Off Switch */}
        <div className="rounded-md bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-2.5 py-2 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
              <Clock className="w-3 h-3 text-slate-500 shrink-0" />
              <span>Auto JSON 20m</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={autoBackupEnabled}
              aria-label="Attiva backup JSON automatico ogni 20 minuti"
              onClick={toggleAutoBackup}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                autoBackupEnabled
                  ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)]'
                  : 'bg-slate-300 dark:bg-slate-700 border-slate-300 dark:border-slate-600'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  autoBackupEnabled ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
          {autoBackupEnabled && (
            <div className="flex items-center justify-between text-[10px] theme-accent-text">
              <span className="font-mono tabular-nums">Prossimo tra {countdownLabel}</span>
              <button
                type="button"
                onClick={() => void triggerAutoJsonBackup()}
                className="hover:underline font-medium"
              >
                Scarica ora
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => void handleDownloadChunkedJson()}
            disabled={busy}
            className="text-slate-600 dark:text-slate-300 hover:text-[var(--accent-text)] hover:underline whitespace-nowrap disabled:opacity-50"
          >
            Scarica JSON (&lt;20MB)
          </button>
          <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => {
              void downloadProtectedFile('/api/businesses/export-csv', 'leadatlas-aziende.csv').then((ok) => {
                if (ok) markSavedNow('Lead CSV scaricato.');
              });
            }}
            className="text-slate-600 dark:text-slate-300 hover:text-[var(--accent-text)] hover:underline whitespace-nowrap"
          >
            Scarica CSV
          </button>
        </div>

        {(statusError || statusNote || lastSaved) && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
            {statusError ? (
              <span className="text-red-600 dark:text-red-400 inline-flex items-start gap-1">
                <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                <span>{statusError}</span>
              </span>
            ) : statusNote ? (
              <span className="text-emerald-600 dark:text-emerald-400 inline-flex items-start gap-1">
                <Check className="w-3 h-3 shrink-0 mt-0.5" />
                <span>{statusNote}</span>
              </span>
            ) : (
              <span className="font-mono tabular-nums">Ultimo salvataggio: {lastSaved}</span>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".json,.csv,application/json,text/csv"
        onChange={handleFileSelected}
        className="hidden"
      />

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
      >
        <HardDriveDownload className="w-3.5 h-3.5 shrink-0" />
        <span>{language === 'it' ? 'Salva sul PC' : 'Save Locally'}</span>
        {autoBackupEnabled && (
          <span className="ml-0.5 font-mono tabular-nums text-[10px] theme-accent-text">
            · {countdownLabel}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg p-3 space-y-2.5 text-xs">
          <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {language === 'it' ? 'Salvataggio & Ripristino Locale' : 'Local Save & Restore'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {lastSaved ? (
                <span className="font-mono tabular-nums">Ultimo export: {lastSaved}</span>
              ) : (
                'Esporta o ricarica i lead in qualsiasi momento a 0 €'
              )}
            </div>
          </div>

          {/* 20-minute Automatic JSON Backup On/Off Control */}
          <div className="p-2.5 rounded-md bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  <span>Backup automatico ogni 20 min</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Divide auto in parti &lt; 18 MB oltre i 20 MB
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoBackupEnabled}
                aria-label="Backup automatico JSON ogni 20 minuti"
                onClick={toggleAutoBackup}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                  autoBackupEnabled
                    ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)]'
                    : 'bg-slate-300 dark:bg-slate-700 border-slate-300 dark:border-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    autoBackupEnabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
            {autoBackupEnabled && (
              <div className="flex items-center justify-between pt-1 border-t border-slate-200 dark:border-slate-800 text-[11px] theme-accent-text">
                <span className="font-mono tabular-nums">Prossimo download tra {countdownLabel}</span>
                <button
                  type="button"
                  onClick={() => void triggerAutoJsonBackup()}
                  className="font-medium hover:underline"
                >
                  Scarica adesso
                </button>
              </div>
            )}
          </div>

          {/* Upload JSON / CSV (Multi-file + Smart merge without duplicates) */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left rounded-md theme-accent-soft border font-medium disabled:opacity-60"
          >
            <Upload className="w-4 h-4 shrink-0" />
            <div>
              <div>{importing ? 'Unione file in corso...' : 'Carica Backup (uno o più JSON / CSV)'}</div>
              <div className="text-[11px] font-normal opacity-80">
                Max 20 MB per file · unisce le parti senza duplicati
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={handleSaveToFolderOrDownload}
            disabled={busy}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left rounded-md theme-accent-outline border font-medium"
          >
            <FolderDown className="w-4 h-4 shrink-0" />
            <div>
              <div>{busy ? 'Esportazione...' : 'Salva JSON + CSV in Cartella PC'}</div>
              <div className="text-[11px] font-normal opacity-80">
                Divide in parti &lt; 18 MB se supera la soglia
              </div>
            </div>
          </button>

          <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-0.5">
            <button
              type="button"
              onClick={() => void handleDownloadChunkedJson()}
              disabled={busy}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-left rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            >
              <FileJson className="w-4 h-4 shrink-0 text-slate-500" />
              <span>Scarica Backup JSON (parti &lt; 20 MB)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void downloadProtectedFile('/api/businesses/export-csv', 'leadatlas-aziende.csv').then((ok) => {
                  if (ok) markSavedNow('CSV Aziende scaricato.');
                });
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-left rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0 text-slate-500" />
              <span>Scarica Tutti i Lead (CSV Excel)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void downloadProtectedFile('/api/outreach/export-csv', 'leadatlas-messaggi.csv').then((ok) => {
                  if (ok) markSavedNow('CSV Messaggi scaricato.');
                });
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-left rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Mail className="w-4 h-4 shrink-0 text-slate-500" />
              <span>Scarica Messaggi Email (CSV)</span>
            </button>
          </div>

          {(statusError || statusNote) && (
            <div
              className={`pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] leading-snug ${
                statusError ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {statusError || statusNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
