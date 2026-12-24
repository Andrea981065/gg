import { useCallback, useEffect, useRef, useState } from 'react';
import type { BackupImportResult, ChunkedBackupManifest } from '../types';
import { safeParseResponseJson } from '../utils/safeFetch';
import { apiFetch } from '../utils/authClient';

export const AUTO_BACKUP_INTERVAL_MS = 20 * 60 * 1000;
const STORAGE_ENABLED_KEY = 'leadatlas_auto_backup_enabled';
const STORAGE_NEXT_AT_KEY = 'leadatlas_auto_backup_next_at';
const STORAGE_LAST_SAVE_KEY = 'leadatlas_last_local_save';
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export function triggerFileDownload(blobOrUrl: Blob | string, filename: string): void {
  const link = document.createElement('a');
  let objectUrl = '';
  if (typeof blobOrUrl === 'string') {
    link.href = blobOrUrl;
  } else {
    objectUrl = URL.createObjectURL(blobOrUrl);
    link.href = objectUrl;
  }
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (objectUrl) {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

export function formatCountdownMMSS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function detectSortOrder(file: File): Promise<{ group: number; part: number }> {
  const lower = file.name.toLowerCase();
  const isCsv = lower.endsWith('.csv');
  if (isCsv) return { group: 2, part: 0 };

  const nameMatch = lower.match(/part(\d+)of\d+/);
  if (nameMatch) {
    return { group: 0, part: Number(nameMatch[1]) || 0 };
  }

  try {
    const head = await file.slice(0, 512).text();
    const partMatch = head.match(/"partIndex"\s*:\s*(\d+)/);
    if (partMatch) {
      return { group: 0, part: Number(partMatch[1]) || 0 };
    }
  } catch {
    // fallback order
  }
  return { group: 1, part: 0 };
}

export interface BackupManagerState {
  autoBackupEnabled: boolean;
  secondsRemaining: number;
  busy: boolean;
  importing: boolean;
  lastSaved: string;
  statusNote: string;
  statusError: string;
  lastImportResult: BackupImportResult | null;
  toggleAutoBackup: () => void;
  markSavedNow: (note: string) => void;
  clearFeedback: () => void;
  handleSaveToFolderOrDownload: () => Promise<void>;
  handleDownloadChunkedJson: () => Promise<boolean>;
  triggerAutoJsonBackup: () => Promise<boolean>;
  importBackupFile: (file: File) => Promise<BackupImportResult | null>;
  importBackupFiles: (files: FileList | File[]) => Promise<BackupImportResult | null>;
}

export function useBackupManager(onDataImported: () => Promise<void> | void): BackupManagerState {
  const [autoBackupEnabled, setAutoBackupEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_ENABLED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [nextRunAt, setNextRunAt] = useState<number>(() => {
    try {
      const stored = Number(localStorage.getItem(STORAGE_NEXT_AT_KEY) || 0);
      if (stored > Date.now()) return stored;
    } catch {
      // ignore storage errors
    }
    return Date.now() + AUTO_BACKUP_INTERVAL_MS;
  });

  const [secondsRemaining, setSecondsRemaining] = useState<number>(() =>
    Math.max(0, Math.ceil((nextRunAt - Date.now()) / 1000))
  );
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [statusError, setStatusError] = useState('');
  const [lastImportResult, setLastImportResult] = useState<BackupImportResult | null>(null);
  const [lastSaved, setLastSaved] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_LAST_SAVE_KEY) || '';
    } catch {
      return '';
    }
  });

  const autoInFlightRef = useRef(false);

  const markSavedNow = useCallback((note: string) => {
    const now = new Date();
    const ts = now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const stamp = `${now.toISOString().slice(0, 10)} ${ts}`;
    setLastSaved(stamp);
    setStatusError('');
    setStatusNote(note);
    try {
      localStorage.setItem(STORAGE_LAST_SAVE_KEY, stamp);
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const clearFeedback = useCallback(() => {
    setStatusNote('');
    setStatusError('');
  }, []);

  const downloadPreparedChunks = useCallback(
    async (prefix: string, labelPrefix: string): Promise<boolean> => {
      try {
        const prepRes = await apiFetch(`/api/backup/prepare?prefix=${encodeURIComponent(prefix)}`);
        if (!prepRes.ok) {
          setStatusError('Errore durante la preparazione dei file di backup.');
          return false;
        }
        const manifest = (await prepRes.json()) as ChunkedBackupManifest;
        for (let i = 0; i < manifest.parts.length; i++) {
          const part = manifest.parts[i];
          if (manifest.totalParts > 1) {
            setStatusNote(`${labelPrefix} parte ${i + 1}/${manifest.totalParts} (< 18 MB)...`);
          }
          const partRes = await apiFetch(`/api/backup/part/${manifest.backupId}/${part.partIndex}`);
          if (!partRes.ok) {
            setStatusError(`Errore download parte ${i + 1}/${manifest.totalParts}.`);
            return false;
          }
          const blob = await partRes.blob();
          triggerFileDownload(blob, part.filename);
          if (i + 1 < manifest.parts.length) {
            await new Promise((resolve) => setTimeout(resolve, 350));
          }
        }

        if (manifest.totalParts > 1) {
          markSavedNow(
            `${labelPrefix} diviso in ${manifest.totalParts} parti (< 18 MB ciascuna · ${manifest.totalBusinesses} lead).`
          );
        } else {
          markSavedNow(`${labelPrefix} scaricato (${manifest.totalBusinesses} lead).`);
        }
        return true;
      } catch {
        setStatusError('Impossibile contattare il server per scaricare il backup JSON.');
        return false;
      }
    },
    [markSavedNow]
  );

  const triggerAutoJsonBackup = useCallback(async (): Promise<boolean> => {
    if (autoInFlightRef.current) return false;
    autoInFlightRef.current = true;
    try {
      return await downloadPreparedChunks('leadatlas-auto-backup', 'Auto-backup JSON');
    } finally {
      autoInFlightRef.current = false;
    }
  }, [downloadPreparedChunks]);

  const handleDownloadChunkedJson = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    try {
      return await downloadPreparedChunks('leadatlas-backup', 'Backup JSON');
    } finally {
      setBusy(false);
    }
  }, [downloadPreparedChunks]);

  const toggleAutoBackup = useCallback(() => {
    setAutoBackupEnabled((prev) => {
      const next = !prev;
      const target = Date.now() + AUTO_BACKUP_INTERVAL_MS;
      try {
        localStorage.setItem(STORAGE_ENABLED_KEY, next ? 'true' : 'false');
        if (next) {
          localStorage.setItem(STORAGE_NEXT_AT_KEY, String(target));
        } else {
          localStorage.removeItem(STORAGE_NEXT_AT_KEY);
        }
      } catch {
        // ignore storage errors
      }
      if (next) {
        setNextRunAt(target);
        setSecondsRemaining(Math.ceil(AUTO_BACKUP_INTERVAL_MS / 1000));
        setStatusError('');
        setStatusNote('Backup JSON automatico ogni 20 minuti attivato (< 18 MB/parte).');
      } else {
        setStatusError('');
        setStatusNote('Backup automatico disattivato.');
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!autoBackupEnabled) return;

    const tick = () => {
      const remainingMs = nextRunAt - Date.now();
      if (remainingMs <= 0) {
        const nextTarget = Date.now() + AUTO_BACKUP_INTERVAL_MS;
        setNextRunAt(nextTarget);
        setSecondsRemaining(Math.ceil(AUTO_BACKUP_INTERVAL_MS / 1000));
        try {
          localStorage.setItem(STORAGE_NEXT_AT_KEY, String(nextTarget));
        } catch {
          // ignore
        }
        void triggerAutoJsonBackup();
      } else {
        setSecondsRemaining(Math.ceil(remainingMs / 1000));
      }
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [autoBackupEnabled, nextRunAt, triggerAutoJsonBackup]);

  const handleSaveToFolderOrDownload = useCallback(async () => {
    setBusy(true);
    setStatusNote('');
    setStatusError('');
    const dateStr = new Date().toISOString().slice(0, 10);
    const csvFilename = `leadatlas-lead-${dateStr}.csv`;

    try {
      const [prepRes, csvRes] = await Promise.all([
        apiFetch('/api/backup/prepare?prefix=leadatlas-backup'),
        apiFetch('/api/businesses/export-csv'),
      ]);
      if (!prepRes.ok || !csvRes.ok) {
        setStatusError('Errore durante la preparazione dei file.');
        return;
      }

      const manifest = (await prepRes.json()) as ChunkedBackupManifest;
      const csvBlob = await csvRes.blob();
      const jsonBlobs: Array<{ filename: string; blob: Blob }> = [];

      for (const part of manifest.parts) {
        const res = await apiFetch(`/api/backup/part/${manifest.backupId}/${part.partIndex}`);
        if (!res.ok) {
          setStatusError(`Errore preparazione parte ${part.partIndex}/${manifest.totalParts}.`);
          return;
        }
        jsonBlobs.push({ filename: part.filename, blob: await res.blob() });
      }

      const picker = (window as unknown as {
        showDirectoryPicker?: (opts?: { mode?: string }) => Promise<{
          getFileHandle: (
            name: string,
            opts?: { create?: boolean }
          ) => Promise<{
            createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
          }>;
        }>;
      }).showDirectoryPicker;

      if (typeof picker === 'function') {
        try {
          const dirHandle = await picker({ mode: 'readwrite' });
          for (const jf of jsonBlobs) {
            const fileHandle = await dirHandle.getFileHandle(jf.filename, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(jf.blob);
            await writable.close();
          }

          const csvFile = await dirHandle.getFileHandle(csvFilename, { create: true });
          const csvWritable = await csvFile.createWritable();
          await csvWritable.write(csvBlob);
          await csvWritable.close();

          markSavedNow(
            manifest.totalParts > 1
              ? `Salvati ${manifest.totalParts} file JSON (< 18 MB ciascuno) + CSV nella cartella PC.`
              : 'Salvati JSON e CSV nella cartella scelta sul PC.'
          );
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          // Cross-origin iframe fallback -> standard sequential downloads
        }
      }

      for (let i = 0; i < jsonBlobs.length; i++) {
        triggerFileDownload(jsonBlobs[i].blob, jsonBlobs[i].filename);
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      triggerFileDownload(csvBlob, csvFilename);

      markSavedNow(
        manifest.totalParts > 1
          ? `Scaricate ${manifest.totalParts} parti JSON (< 18 MB) + CSV nella cartella Download.`
          : 'File JSON e CSV scaricati nella cartella Download del PC.'
      );
    } catch {
      setStatusError('Impossibile contattare il server per preparare o scaricare i file.');
    } finally {
      setBusy(false);
    }
  }, [markSavedNow]);

  const importBackupFiles = useCallback(
    async (fileList: FileList | File[]): Promise<BackupImportResult | null> => {
      const files = Array.from(fileList);
      if (files.length === 0) return null;

      setImporting(true);
      setStatusNote('');
      setStatusError('');
      setLastImportResult(null);

      try {
        const oversized = files.find((f) => f.size > MAX_UPLOAD_BYTES);
        if (oversized) {
          const sizeMb = (oversized.size / (1024 * 1024)).toFixed(1);
          setStatusError(
            `Il file "${oversized.name}" (${sizeMb} MB) supera il limite massimo di 20 MB per caricamento.`
          );
          return null;
        }

        // Order multi-part files reliably (part 1 -> part 2 -> ... -> CSV)
        const ranked = await Promise.all(
          files.map(async (file) => ({
            file,
            rank: await detectSortOrder(file),
          }))
        );
        ranked.sort((a, b) =>
          a.rank.group !== b.rank.group ? a.rank.group - b.rank.group : a.rank.part - b.rank.part
        );

        let aggregate: BackupImportResult = {
          ok: true,
          formatDetected: 'json_backup',
          totalProcessed: 0,
          insertedBusinesses: 0,
          mergedBusinesses: 0,
          skippedInvalid: 0,
          restoredMessages: 0,
          restoredProposals: 0,
          totalInDatabase: 0,
        };

        for (let i = 0; i < ranked.length; i++) {
          const file = ranked[i].file;
          if (ranked.length > 1) {
            setStatusNote(`Unione file ${i + 1}/${ranked.length}: ${file.name}...`);
          }

          const lowerName = file.name.toLowerCase();
          const format: 'json' | 'csv' | 'auto' = lowerName.endsWith('.csv')
            ? 'csv'
            : lowerName.endsWith('.json')
              ? 'json'
              : 'auto';

          const rawText = await file.text();
          if (!rawText.trim()) {
            setStatusError(`Il file "${file.name}" è vuoto.`);
            return null;
          }

          let bodyPayload: Record<string, unknown> = { format, rawText };
          if (format === 'json' || (format === 'auto' && (rawText.trim().startsWith('{') || rawText.trim().startsWith('[')))) {
            try {
              const parsed = JSON.parse(rawText);
              bodyPayload = { format: 'json', data: parsed };
            } catch {
              bodyPayload = { format, rawText };
            }
          }

          const res = await apiFetch('/api/backup/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyPayload),
          });

          const payload = await safeParseResponseJson<BackupImportResult & { error?: string }>(res);
          if (!res.ok || !payload) {
            setStatusError(payload?.error || `Errore durante il caricamento di "${file.name}".`);
            return null;
          }

          aggregate = {
            ok: true,
            formatDetected: payload.formatDetected,
            totalProcessed: aggregate.totalProcessed + payload.totalProcessed,
            insertedBusinesses: aggregate.insertedBusinesses + payload.insertedBusinesses,
            mergedBusinesses: aggregate.mergedBusinesses + payload.mergedBusinesses,
            skippedInvalid: aggregate.skippedInvalid + payload.skippedInvalid,
            restoredMessages: aggregate.restoredMessages + payload.restoredMessages,
            restoredProposals: aggregate.restoredProposals + payload.restoredProposals,
            totalInDatabase: payload.totalInDatabase,
          };
        }

        setLastImportResult(aggregate);

        const extraParts: string[] = [];
        if (aggregate.restoredMessages > 0) extraParts.push(`${aggregate.restoredMessages} messaggi`);
        if (aggregate.restoredProposals > 0) extraParts.push(`${aggregate.restoredProposals} preventivi`);
        const extraSuffix = extraParts.length > 0 ? `, ripristinati ${extraParts.join(' e ')}` : '';
        const filesPrefix = ranked.length > 1 ? `Da ${ranked.length} file: ` : '';

        setStatusNote(
          `${filesPrefix}+${aggregate.insertedBusinesses} nuovi lead, ${aggregate.mergedBusinesses} uniti senza duplicati${extraSuffix} (totale: ${aggregate.totalInDatabase}).`
        );

        await onDataImported();
        return aggregate;
      } catch {
        setStatusError('Errore di rete o file non leggibile durante l’importazione.');
        return null;
      } finally {
        setImporting(false);
      }
    },
    [onDataImported]
  );

  const importBackupFile = useCallback(
    async (file: File): Promise<BackupImportResult | null> => {
      return importBackupFiles([file]);
    },
    [importBackupFiles]
  );

  return {
    autoBackupEnabled,
    secondsRemaining,
    busy,
    importing,
    lastSaved,
    statusNote,
    statusError,
    lastImportResult,
    toggleAutoBackup,
    markSavedNow,
    clearFeedback,
    handleSaveToFolderOrDownload,
    handleDownloadChunkedJson,
    triggerAutoJsonBackup,
    importBackupFile,
    importBackupFiles,
  };
}
