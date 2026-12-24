import crypto from 'node:crypto';
import { db, mapBusinessRow } from '../db.ts';
import type { ChunkedBackupManifest, ChunkedBackupPartMeta } from '../../src/types.ts';

export const TARGET_CHUNK_BYTES = 17 * 1024 * 1024; // ~17.8 MB decimal (strictly < 20 MB upload cap)
const SNAPSHOT_TTL_MS = 15 * 60 * 1000;
const MAX_SNAPSHOTS = 3;

interface RawChunkAccumulator {
  businesses: unknown[];
  search_jobs: unknown[];
  outreach_messages: unknown[];
  proposals: unknown[];
  approxBytes: number;
}

interface StoredChunkSnapshot {
  backupId: string;
  createdAtMs: number;
  manifest: ChunkedBackupManifest;
  partBuffers: Buffer[];
}

const snapshotStore = new Map<string, StoredChunkSnapshot>();

function pruneExpiredSnapshots(): void {
  const now = Date.now();
  for (const [id, entry] of snapshotStore.entries()) {
    if (now - entry.createdAtMs > SNAPSHOT_TTL_MS) {
      snapshotStore.delete(id);
    }
  }
  while (snapshotStore.size >= MAX_SNAPSHOTS) {
    const oldestKey = snapshotStore.keys().next().value;
    if (!oldestKey) break;
    snapshotStore.delete(oldestKey);
  }
}

function formatFilenameTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
}

function createEmptyChunk(): RawChunkAccumulator {
  return {
    businesses: [],
    search_jobs: [],
    outreach_messages: [],
    proposals: [],
    approxBytes: 220, // wrapper metadata overhead
  };
}

export function prepareChunkedBackupSnapshot(filePrefix = 'leadatlas-backup'): ChunkedBackupManifest {
  pruneExpiredSnapshots();

  const exportedAtDate = new Date();
  const exportedAt = exportedAtDate.toISOString();
  const backupId = crypto.randomUUID();
  const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'leadatlas-backup';
  const dateStamp = formatFilenameTimestamp(exportedAtDate);

  const businesses = (db.prepare('SELECT * FROM businesses').all() as Array<Record<string, unknown>>).map(mapBusinessRow);
  const searchJobs = db.prepare('SELECT * FROM search_jobs').all() as unknown[];
  const outreachMessages = db.prepare('SELECT * FROM outreach_messages').all() as unknown[];
  const proposals = db.prepare('SELECT * FROM proposals').all() as unknown[];

  const chunks: RawChunkAccumulator[] = [createEmptyChunk()];

  const pushItem = (field: keyof Omit<RawChunkAccumulator, 'approxBytes'>, item: unknown) => {
    const serialized = JSON.stringify(item);
    const itemBytes = Buffer.byteLength(serialized, 'utf8') + 2; // comma + margin
    let current = chunks[chunks.length - 1];
    const currentHasData =
      current.businesses.length > 0 ||
      current.search_jobs.length > 0 ||
      current.outreach_messages.length > 0 ||
      current.proposals.length > 0;

    if (currentHasData && current.approxBytes + itemBytes > TARGET_CHUNK_BYTES) {
      current = createEmptyChunk();
      chunks.push(current);
    }

    current[field].push(item);
    current.approxBytes += itemBytes;
  };

  // Order matters for multi-part restore: businesses -> search_jobs -> outreach_messages -> proposals
  for (const item of businesses) pushItem('businesses', item);
  for (const item of searchJobs) pushItem('search_jobs', item);
  for (const item of outreachMessages) pushItem('outreach_messages', item);
  for (const item of proposals) pushItem('proposals', item);

  const totalParts = chunks.length;
  const partBuffers: Buffer[] = [];
  const partsMeta: ChunkedBackupPartMeta[] = [];
  let totalBytes = 0;

  for (let i = 0; i < chunks.length; i++) {
    const partIndex = i + 1;
    const chunk = chunks[i];
    const filename =
      totalParts === 1
        ? `${safePrefix}-${dateStamp}.json`
        : `${safePrefix}-${dateStamp}-part${partIndex}of${totalParts}.json`;

    const payloadObj = {
      exportedAt,
      backupId,
      partIndex,
      totalParts,
      businesses: chunk.businesses,
      search_jobs: chunk.search_jobs,
      outreach_messages: chunk.outreach_messages,
      proposals: chunk.proposals,
    };

    const buffer = Buffer.from(JSON.stringify(payloadObj), 'utf8');
    partBuffers.push(buffer);
    totalBytes += buffer.byteLength;

    partsMeta.push({
      partIndex,
      totalParts,
      filename,
      bytes: buffer.byteLength,
      businessesCount: chunk.businesses.length,
      messagesCount: chunk.outreach_messages.length,
      proposalsCount: chunk.proposals.length,
    });
  }

  const manifest: ChunkedBackupManifest = {
    backupId,
    exportedAt,
    totalParts,
    totalBytes,
    totalBusinesses: businesses.length,
    totalMessages: outreachMessages.length,
    totalProposals: proposals.length,
    parts: partsMeta,
  };

  snapshotStore.set(backupId, {
    backupId,
    createdAtMs: Date.now(),
    manifest,
    partBuffers,
  });

  return manifest;
}

export function getPreparedBackupPart(
  backupId: string,
  partIndex: number
): { filename: string; buffer: Buffer } | null {
  pruneExpiredSnapshots();
  const entry = snapshotStore.get(backupId);
  if (!entry) return null;
  const idx = partIndex - 1;
  if (idx < 0 || idx >= entry.partBuffers.length) return null;
  const meta = entry.manifest.parts[idx];
  return {
    filename: meta.filename,
    buffer: entry.partBuffers[idx],
  };
}
