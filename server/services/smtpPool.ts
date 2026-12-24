import { db, getSetting, logOperation } from '../db.ts';
import type { SmtpPoolAccountStatus, SmtpStatusInfo } from '../../src/types.ts';

export interface SmpAccountCredentials {
  id: string;
  label: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  providerType: 'gmail' | 'brevo' | 'mailjet' | 'outlook' | 'custom';
  maxSafeLimit: number;
  dailyLimit: number;
}

function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isWarmupEnabled(): boolean {
  if (process.env.SMTP_WARMUP_AUTO === 'false') return false;
  return getSetting('smtp_warmup_enabled', 'true') !== 'false';
}

function detectProviderType(host: string): SmpAccountCredentials['providerType'] {
  const h = host.toLowerCase();
  if (h.includes('gmail') || h.includes('googlemail')) return 'gmail';
  if (h.includes('brevo') || h.includes('sendinblue')) return 'brevo';
  if (h.includes('mailjet')) return 'mailjet';
  if (h.includes('office365') || h.includes('outlook') || h.includes('live.com')) return 'outlook';
  return 'custom';
}

function getDefaultSafeMaxLimit(providerType: SmpAccountCredentials['providerType']): number {
  switch (providerType) {
    case 'gmail':
      return 140;
    case 'brevo':
      return 280;
    case 'mailjet':
      return 190;
    case 'outlook':
      return 180;
    case 'custom':
    default:
      return 500;
  }
}

function parseSafeMaxLimit(raw: unknown, providerType: SmpAccountCredentials['providerType']): number {
  const fallback = getDefaultSafeMaxLimit(providerType);
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(10, Math.min(5000, n));
}

export function computeWarmupLimitForDay(
  warmupDay: number,
  maxSafeLimit: number
): { effectiveDailyLimit: number; stepName: string } {
  let rampLimit = maxSafeLimit;
  let stepName = 'Regime completo';

  if (warmupDay <= 3) {
    rampLimit = 40;
    stepName = `Fase 1/5 (iniziale 40/g)`;
  } else if (warmupDay <= 6) {
    rampLimit = 65;
    stepName = `Fase 2/5 (salita 65/g)`;
  } else if (warmupDay <= 9) {
    rampLimit = 95;
    stepName = `Fase 3/5 (salita 95/g)`;
  } else if (warmupDay <= 13) {
    rampLimit = 120;
    stepName = `Fase 4/5 (salita 120/g)`;
  } else {
    rampLimit = maxSafeLimit;
    stepName = `Fase 5/5 (regime ${maxSafeLimit}/g)`;
  }

  return {
    effectiveDailyLimit: Math.min(maxSafeLimit, rampLimit),
    stepName,
  };
}

function getWarmupStageForSender(
  senderKey: string,
  maxSafeLimit: number,
  warmupOn: boolean
): { effectiveDailyLimit: number; warmupDay: number; stageLabel: string } {
  if (!warmupOn) {
    return {
      effectiveDailyLimit: maxSafeLimit,
      warmupDay: 14,
      stageLabel: `Regime fisso (${maxSafeLimit}/g)`,
    };
  }

  const todayKey = getTodayDateKey();
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT date_key) as prior_days
       FROM smtp_sender_stats
       WHERE sender_key = ? AND sent_count > 0 AND date_key < ?`
    )
    .get(senderKey, todayKey) as { prior_days: number } | undefined;

  const warmupDay = (row?.prior_days || 0) + 1;
  const { effectiveDailyLimit, stepName } = computeWarmupLimitForDay(warmupDay, maxSafeLimit);

  return {
    effectiveDailyLimit,
    warmupDay,
    stageLabel: `Giorno ${warmupDay} · ${stepName}`,
  };
}

function makeAccount(params: {
  id: string;
  label?: string;
  host: string;
  port?: unknown;
  user: string;
  pass: string;
  from?: string;
  dailyLimit?: unknown;
}): SmpAccountCredentials | null {
  const host = params.host.trim();
  const user = params.user.trim();
  const pass = params.pass.trim();
  if (!host || !user || !pass) return null;

  const portNum = Math.round(Number(params.port || 465));
  const port = Number.isFinite(portNum) && portNum > 0 && portNum <= 65535 ? portNum : 465;
  const providerType = detectProviderType(host);
  const maxSafeLimit = parseSafeMaxLimit(params.dailyLimit, providerType);
  const from = (params.from || user).trim();
  const label = (params.label || `${providerType.toUpperCase()} (${user.split('@')[0]})`).trim();
  const senderKey = `${host.toLowerCase()}::${user.toLowerCase()}`;
  const warmup = getWarmupStageForSender(senderKey, maxSafeLimit, isWarmupEnabled());

  return {
    id: params.id,
    label,
    host,
    port,
    secure: port === 465,
    user,
    pass,
    from,
    providerType,
    maxSafeLimit,
    dailyLimit: warmup.effectiveDailyLimit,
  };
}

export function getConfiguredSmtpPool(): SmpAccountCredentials[] {
  const accounts: SmpAccountCredentials[] = [];
  const seen = new Set<string>();

  const pushUnique = (acc: SmpAccountCredentials | null) => {
    if (!acc) return;
    const dedupKey = `${acc.host.toLowerCase()}::${acc.user.toLowerCase()}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    accounts.push(acc);
  };

  const poolJson = (process.env.SMTP_POOL_JSON || '').trim();
  if (poolJson) {
    try {
      const parsed = JSON.parse(poolJson);
      if (Array.isArray(parsed)) {
        parsed.forEach((item, idx) => {
          if (!item || typeof item !== 'object') return;
          const r = item as Record<string, unknown>;
          pushUnique(
            makeAccount({
              id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `pool_${idx + 1}`,
              label: typeof r.label === 'string' ? r.label : undefined,
              host: String(r.host || ''),
              port: r.port,
              user: String(r.user || ''),
              pass: String(r.pass || ''),
              from: typeof r.from === 'string' ? r.from : undefined,
              dailyLimit: r.dailyLimit,
            })
          );
        });
      }
    } catch {
      // Ignore malformed JSON env var safely
    }
  }

  for (let i = 1; i <= 20; i++) {
    const host = process.env[`SMTP_HOST_${i}`] || '';
    const user = process.env[`SMTP_USER_${i}`] || '';
    const pass = process.env[`SMTP_PASS_${i}`] || '';
    if (!host || !user || !pass) continue;
    pushUnique(
      makeAccount({
        id: `smtp_${i}`,
        label: process.env[`SMTP_LABEL_${i}`],
        host,
        port: process.env[`SMTP_PORT_${i}`] || 587,
        user,
        pass,
        from: process.env[`SMTP_FROM_${i}`],
        dailyLimit: process.env[`SMTP_DAILY_LIMIT_${i}`],
      })
    );
  }

  const fallbackUser = (getSetting('sender_email', 'catoenterprise1o@gmail.com') || 'catoenterprise1o@gmail.com').trim();
  const primaryPass = (process.env.SMTP_PASS || '').trim();
  const primaryUser = (process.env.SMTP_USER || (primaryPass ? fallbackUser : '')).trim();
  const primaryHost = (
    process.env.SMTP_HOST ||
    (primaryPass && primaryUser.toLowerCase().endsWith('@gmail.com') ? 'smtp.gmail.com' : '')
  ).trim();
  const senderName = (getSetting('sender_name', 'Cato Enterprise') || 'Cato Enterprise').trim().replace(/"/g, '');
  const defaultFrom = senderName && primaryUser ? `"${senderName}" <${primaryUser}>` : primaryUser;

  if (primaryHost && primaryUser && primaryPass) {
    pushUnique(
      makeAccount({
        id: 'primary',
        label: process.env.SMTP_LABEL || `Gmail Bot (${primaryUser})`,
        host: primaryHost,
        port: process.env.SMTP_PORT || 465,
        user: primaryUser,
        pass: primaryPass,
        from: process.env.SMTP_FROM || defaultFrom,
        dailyLimit: process.env.SMTP_DAILY_LIMIT,
      })
    );
  }

  return accounts;
}

export function getConfiguredPoolDailyCapacity(): number {
  const pool = getConfiguredSmtpPool();
  if (pool.length === 0) return 250;
  return pool.reduce((sum, acc) => sum + acc.dailyLimit, 0);
}

interface SenderStatDbRow {
  sender_key: string;
  sent_count: number;
  error_count: number;
  cooldown_until: string;
  last_error: string;
}

function getStatsMapForToday(): Map<string, SenderStatDbRow> {
  const dateKey = getTodayDateKey();
  const rows = db
    .prepare('SELECT sender_key, sent_count, error_count, cooldown_until, last_error FROM smtp_sender_stats WHERE date_key = ?')
    .all(dateKey) as SenderStatDbRow[];
  const map = new Map<string, SenderStatDbRow>();
  for (const r of rows) {
    map.set(r.sender_key, r);
  }
  return map;
}

export function getSmtpPoolTelemetry(): SmtpStatusInfo {
  const pool = getConfiguredSmtpPool();
  const warmupOn = isWarmupEnabled();
  const botEmail = (
    pool[0]?.user ||
    process.env.SMTP_USER ||
    getSetting('sender_email', 'catoenterprise1o@gmail.com') ||
    'catoenterprise1o@gmail.com'
  ).trim();
  if (pool.length === 0) {
    return {
      configured: false,
      botEmail,
      warmupEnabled: warmupOn,
      poolCount: 0,
      totalDailyCapacity: 0,
      totalSentToday: 0,
      totalRemainingToday: 0,
      accounts: [],
    };
  }

  const statsMap = getStatsMapForToday();
  const nowIso = new Date().toISOString();

  const accounts: SmtpPoolAccountStatus[] = pool.map((acc) => {
    const senderKey = `${acc.host.toLowerCase()}::${acc.user.toLowerCase()}`;
    const stat = statsMap.get(senderKey);
    const warmup = getWarmupStageForSender(senderKey, acc.maxSafeLimit, warmupOn);
    const sentToday = stat?.sent_count || 0;
    const cooldownUntil = stat?.cooldown_until || '';
    const inCooldown = Boolean(cooldownUntil && cooldownUntil > nowIso);
    const remainingToday = inCooldown ? 0 : Math.max(0, warmup.effectiveDailyLimit - sentToday);

    return {
      id: acc.id,
      label: acc.label,
      host: acc.host,
      user: acc.user,
      from: acc.from,
      providerType: acc.providerType,
      dailyLimit: warmup.effectiveDailyLimit,
      maxSafeLimit: acc.maxSafeLimit,
      warmupEnabled: warmupOn,
      warmupDay: warmup.warmupDay,
      warmupStageLabel: warmup.stageLabel,
      sentToday,
      remainingToday,
      errorCount: stat?.error_count || 0,
      inCooldown,
      cooldownUntil,
      lastError: stat?.last_error || '',
    };
  });

  const totalDailyCapacity = accounts.reduce((s, a) => s + a.dailyLimit, 0);
  const totalSentToday = accounts.reduce((s, a) => s + a.sentToday, 0);
  const totalRemainingToday = accounts.reduce((s, a) => s + a.remainingToday, 0);

  return {
    configured: true,
    botEmail,
    warmupEnabled: warmupOn,
    host: pool.length === 1 ? pool[0].host : `${pool.length} server SMTP in rotazione`,
    user:
      pool.length === 1
        ? pool[0].user
        : `${pool.map((p) => p.user).slice(0, 2).join(', ')}${pool.length > 2 ? ` (+${pool.length - 2})` : ''}`,
    from: pool[0].from,
    poolCount: pool.length,
    totalDailyCapacity,
    totalSentToday,
    totalRemainingToday,
    accounts,
  };
}

export function pickNextAvailableSender(
  lastSenderKey?: string,
  bypassAdvisoryLimit = false
): {
  account: SmpAccountCredentials;
  senderKey: string;
} | null {
  const pool = getConfiguredSmtpPool();
  if (pool.length === 0) return null;

  const statsMap = getStatsMapForToday();
  const nowIso = new Date().toISOString();

  const eligible = pool
    .map((acc) => {
      const senderKey = `${acc.host.toLowerCase()}::${acc.user.toLowerCase()}`;
      const stat = statsMap.get(senderKey);
      const sentToday = stat?.sent_count || 0;
      const inCooldown = Boolean(stat?.cooldown_until && stat.cooldown_until > nowIso);
      const effectiveCap = bypassAdvisoryLimit ? Math.max(acc.maxSafeLimit, 2000) : acc.dailyLimit;
      const remaining = inCooldown ? 0 : Math.max(0, effectiveCap - sentToday);
      return {
        account: acc,
        senderKey,
        sentToday,
        remaining,
        utilization: sentToday / Math.max(1, effectiveCap),
      };
    })
    .filter((item) => item.remaining > 0);

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const aSame = a.senderKey === lastSenderKey ? 1 : 0;
    const bSame = b.senderKey === lastSenderKey ? 1 : 0;
    if (aSame !== bSame && eligible.length > 1) return aSame - bSame;
    return a.utilization - b.utilization;
  });

  return {
    account: eligible[0].account,
    senderKey: eligible[0].senderKey,
  };
}

export function recordSenderSuccess(senderKey: string): void {
  const dateKey = getTodayDateKey();
  db.prepare(
    `INSERT INTO smtp_sender_stats (sender_key, date_key, sent_count, error_count, cooldown_until, last_error)
     VALUES (?, ?, 1, 0, '', '')
     ON CONFLICT(sender_key, date_key) DO UPDATE SET
       sent_count = sent_count + 1,
       last_error = ''`
  ).run(senderKey, dateKey);
}

export function classifySmtpError(errMsg: string): { isQuotaOrThrottle: boolean; cooldownMinutes: number } {
  const m = errMsg.toLowerCase();
  if (/5\.4\.5|daily user sending|daily.*quota|sending limit|exceeded.*daily|550.*limit/.test(m)) {
    return { isQuotaOrThrottle: true, cooldownMinutes: 24 * 60 };
  }
  if (/421|450|451|452|too many|rate limit|throttl|try again later|temporarily deferred/.test(m)) {
    return { isQuotaOrThrottle: true, cooldownMinutes: 25 };
  }
  return { isQuotaOrThrottle: false, cooldownMinutes: 0 };
}

export function recordSenderFailure(senderKey: string, errorMessage: string): { isQuotaOrThrottle: boolean } {
  const dateKey = getTodayDateKey();
  const classified = classifySmtpError(errorMessage);
  const cooldownUntil = classified.isQuotaOrThrottle
    ? new Date(Date.now() + classified.cooldownMinutes * 60 * 1000).toISOString()
    : '';

  db.prepare(
    `INSERT INTO smtp_sender_stats (sender_key, date_key, sent_count, error_count, cooldown_until, last_error)
     VALUES (?, ?, 0, 1, ?, ?)
     ON CONFLICT(sender_key, date_key) DO UPDATE SET
       error_count = error_count + 1,
       cooldown_until = CASE
         WHEN excluded.cooldown_until != '' THEN excluded.cooldown_until
         ELSE smtp_sender_stats.cooldown_until
       END,
       last_error = excluded.last_error`
  ).run(senderKey, dateKey, cooldownUntil, errorMessage.slice(0, 260));

  if (classified.isQuotaOrThrottle) {
    logOperation(
      'SMTP_COOLDOWN',
      `Mittente ${senderKey.split('::')[1] || senderKey} messo in pausa automatica (${classified.cooldownMinutes}m) per limite provider: switch sul prossimo mittente del pool`,
      senderKey
    );
  }

  return { isQuotaOrThrottle: classified.isQuotaOrThrottle };
}

export function getAdaptiveSendDelayMs(providerType: SmpAccountCredentials['providerType'], poolCount: number): number {
  const configuredMs = Number(process.env.SMTP_DELAY_MS || 0);
  if (Number.isFinite(configuredMs) && configuredMs >= 800) {
    const jitter = Math.round(configuredMs * 0.25 * Math.random());
    return configuredMs + jitter;
  }

  if (poolCount >= 3) {
    return 2400 + Math.floor(Math.random() * 1800);
  }
  if (providerType === 'gmail') {
    return 8000 + Math.floor(Math.random() * 5000);
  }
  return 2200 + Math.floor(Math.random() * 1600);
}
