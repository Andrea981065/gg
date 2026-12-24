import crypto from 'node:crypto';
import { db, getSetting, logOperation, setSetting } from '../db.ts';
import { logSecurityEvent, normalizeClientIp } from './botShield.ts';

const TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours max per in-memory session
const MAX_ACTIVE_SESSIONS = 30;

// Progressive Lockout Policy:
// Stage 0 -> >3 failed attempts (4th failure) => Stage 1 lock (1 hour)
// Stage 1 -> after expiry, 3 failed attempts => Stage 2 lock (17 hours)
// Stage 2 -> after expiry, 3 failed attempts => Stage 3 lock (permanent until unlocked)
export const INITIAL_FAIL_THRESHOLD = 4;
export const SUBSEQUENT_FAIL_THRESHOLD = 3;
export const LOCKOUT_STAGE_1_MS = 60 * 60 * 1000; // 1 hour
export const LOCKOUT_STAGE_2_MS = 17 * 60 * 60 * 1000; // 17 hours

const WEAK_PASSWORDS = new Set([
  '1234',
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password123',
  'admin',
  'admin123',
  'qwerty',
  'qwerty123',
  'letmein',
  'welcome',
  'changeme',
]);

export type SessionRole = 'private' | 'demo';

interface ActiveSessionEntry {
  jti: string;
  username: string;
  role: SessionRole;
  exp: number;
  issuedAt: number;
  ipHash: string;
  uaHash: string;
}

const activeTokens = new Map<string, ActiveSessionEntry>();

export interface LockoutStatusInfo {
  blocked: boolean;
  stage: 0 | 1 | 2 | 3;
  isPermanent: boolean;
  lockedUntil: string;
  remainingSeconds: number;
  attemptsUsed: number;
  attemptsThreshold: number;
  attemptsRemaining: number;
  nextLockDurationLabel: string;
  reason: string;
}

export interface AuthLockoutRecord {
  lock_key: string;
  key_type: 'ip' | 'user';
  display_label: string;
  fail_count: number;
  lock_stage: 0 | 1 | 2 | 3;
  locked_until: string;
  is_permanent: boolean;
  is_currently_locked: boolean;
  remaining_seconds: number;
  last_username: string;
  last_ip: string;
  last_user_agent: string;
  last_reason: string;
  created_at: string;
  updated_at: string;
}

export interface AuthStatusInfo {
  configured: boolean;
  needsSetup: boolean;
  envControlled: boolean;
  demoMode: boolean;
  emergencyUnlockAvailable: boolean;
  lockout: LockoutStatusInfo;
}

export interface VerifiedSession {
  username: string;
  role: SessionRole;
  jti: string;
  exp: number;
}

function sha256Digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function safeEqualStrings(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256Digest(a), sha256Digest(b));
}

function shortHash(value: string): string {
  return crypto.createHash('sha256').update(value || 'none', 'utf8').digest('hex').slice(0, 16);
}

export function hashPasswordWithSalt(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyScryptPassword(password: string, salt: string, expectedHashHex: string): boolean {
  if (!salt || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function getEnvCredentials(): { username: string; password: string } | null {
  const username = (process.env.APP_LOGIN_USER || '').trim();
  const password = process.env.APP_LOGIN_PASSWORD || '';
  if (!username || !password) return null;
  return { username, password };
}

function getStoredDbCredentials(): { username: string; salt: string; hash: string } | null {
  const username = getSetting('auth_username').trim();
  const salt = getSetting('auth_password_salt').trim();
  const hash = getSetting('auth_password_hash').trim();
  if (!username || !salt || !hash) return null;
  return { username, salt, hash };
}

export function isEmergencyUnlockConfigured(): boolean {
  return Boolean((process.env.AUTH_UNLOCK_SECRET || '').trim());
}

function nextDurationLabelForStage(stage: 0 | 1 | 2 | 3): string {
  if (stage === 0) return '1 ora';
  if (stage === 1) return '17 ore';
  return 'permanente';
}

function rowToLockoutStatus(row: Record<string, unknown> | undefined, nowMs = Date.now()): LockoutStatusInfo {
  if (!row) {
    return {
      blocked: false,
      stage: 0,
      isPermanent: false,
      lockedUntil: '',
      remainingSeconds: 0,
      attemptsUsed: 0,
      attemptsThreshold: INITIAL_FAIL_THRESHOLD,
      attemptsRemaining: INITIAL_FAIL_THRESHOLD,
      nextLockDurationLabel: '1 ora',
      reason: '',
    };
  }

  const rawStage = Number(row.lock_stage || 0);
  const stage = (rawStage >= 3 ? 3 : rawStage === 2 ? 2 : rawStage === 1 ? 1 : 0) as 0 | 1 | 2 | 3;
  const isPermanent = Boolean(row.is_permanent) || stage === 3;
  const lockedUntil = String(row.locked_until || '');
  const lockedUntilMs = lockedUntil ? Date.parse(lockedUntil) : 0;
  const failCount = Math.max(0, Number(row.fail_count || 0));
  const threshold = stage === 0 ? INITIAL_FAIL_THRESHOLD : SUBSEQUENT_FAIL_THRESHOLD;

  if (isPermanent) {
    return {
      blocked: true,
      stage: 3,
      isPermanent: true,
      lockedUntil: '',
      remainingSeconds: 0,
      attemptsUsed: threshold,
      attemptsThreshold: threshold,
      attemptsRemaining: 0,
      nextLockDurationLabel: 'permanente',
      reason: String(row.last_reason || 'Accesso bloccato in modo permanente dopo ripetuti tentativi errati.'),
    };
  }

  if (lockedUntilMs > nowMs) {
    const remainingSeconds = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000));
    return {
      blocked: true,
      stage,
      isPermanent: false,
      lockedUntil,
      remainingSeconds,
      attemptsUsed: threshold,
      attemptsThreshold: threshold,
      attemptsRemaining: 0,
      nextLockDurationLabel: nextDurationLabelForStage(stage),
      reason: String(
        row.last_reason ||
          (stage === 1
            ? 'Accesso sospeso temporaneamente per 1 ora.'
            : 'Accesso sospeso temporaneamente per 17 ore.')
      ),
    };
  }

  return {
    blocked: false,
    stage,
    isPermanent: false,
    lockedUntil: '',
    remainingSeconds: 0,
    attemptsUsed: failCount,
    attemptsThreshold: threshold,
    attemptsRemaining: Math.max(0, threshold - failCount),
    nextLockDurationLabel: nextDurationLabelForStage(stage),
    reason: String(row.last_reason || ''),
  };
}

function pickStricterLockout(a: LockoutStatusInfo, b: LockoutStatusInfo): LockoutStatusInfo {
  if (a.isPermanent !== b.isPermanent) return a.isPermanent ? a : b;
  if (a.blocked !== b.blocked) return a.blocked ? a : b;
  if (a.blocked && b.blocked) {
    return a.remainingSeconds >= b.remainingSeconds ? a : b;
  }
  if (a.stage !== b.stage) return a.stage > b.stage ? a : b;
  return a.attemptsRemaining <= b.attemptsRemaining ? a : b;
}

function buildLockKeys(ip: string, username?: string): Array<{ lockKey: string; keyType: 'ip' | 'user'; label: string }> {
  const normIp = normalizeClientIp(ip);
  const keys: Array<{ lockKey: string; keyType: 'ip' | 'user'; label: string }> = [
    { lockKey: `ip:${normIp}`, keyType: 'ip', label: normIp },
  ];
  const cleanUser = (username || '').trim().toLowerCase().slice(0, 64);
  if (cleanUser) {
    keys.push({ lockKey: `user:${cleanUser}`, keyType: 'user', label: cleanUser });
  }
  return keys;
}

export function checkLoginLockout(ip: string, username?: string): LockoutStatusInfo {
  const keys = buildLockKeys(ip, username);
  const nowMs = Date.now();
  let best = rowToLockoutStatus(undefined, nowMs);

  const stmt = db.prepare('SELECT * FROM auth_lockouts WHERE lock_key = ?');
  for (const item of keys) {
    const row = stmt.get(item.lockKey) as Record<string, unknown> | undefined;
    const status = rowToLockoutStatus(row, nowMs);
    best = pickStricterLockout(best, status);
  }
  return best;
}

function incrementSingleLockKey(
  lockKey: string,
  keyType: 'ip' | 'user',
  displayLabel: string,
  meta: { ip: string; username: string; userAgent: string },
  nowMs: number
): LockoutStatusInfo {
  const nowIso = new Date(nowMs).toISOString();
  const row = db
    .prepare('SELECT * FROM auth_lockouts WHERE lock_key = ?')
    .get(lockKey) as Record<string, unknown> | undefined;

  if (!row) {
    // First failure in Stage 0 (threshold 4)
    db.prepare(
      `INSERT INTO auth_lockouts (
         lock_key, key_type, display_label, fail_count, lock_stage, locked_until,
         is_permanent, last_username, last_ip, last_user_agent, last_reason, created_at, updated_at
       ) VALUES (?, ?, ?, 1, 0, '', 0, ?, ?, ?, '', ?, ?)`
    ).run(
      lockKey,
      keyType,
      displayLabel,
      meta.username,
      meta.ip,
      meta.userAgent,
      nowIso,
      nowIso
    );
    const created = db.prepare('SELECT * FROM auth_lockouts WHERE lock_key = ?').get(lockKey) as Record<string, unknown>;
    return rowToLockoutStatus(created, nowMs);
  }

  const currentStatus = rowToLockoutStatus(row, nowMs);
  if (currentStatus.blocked) {
    // Already locked (timed or permanent); update audit trail without resetting expiry
    db.prepare(
      `UPDATE auth_lockouts
       SET last_username = ?, last_ip = ?, last_user_agent = ?, updated_at = ?
       WHERE lock_key = ?`
    ).run(meta.username, meta.ip, meta.userAgent, nowIso, lockKey);
    return currentStatus;
  }

  let stage = Number(row.lock_stage || 0) as 0 | 1 | 2 | 3;
  let failCount = Math.max(0, Number(row.fail_count || 0)) + 1;
  let lockedUntil = '';
  let isPermanent = 0;
  let reason = '';

  const threshold = stage === 0 ? INITIAL_FAIL_THRESHOLD : SUBSEQUENT_FAIL_THRESHOLD;

  if (failCount >= threshold) {
    if (stage === 0) {
      stage = 1;
      failCount = 0;
      lockedUntil = new Date(nowMs + LOCKOUT_STAGE_1_MS).toISOString();
      reason = 'Blocco di 1 ora attivato dopo oltre 3 tentativi con credenziali errate.';
    } else if (stage === 1) {
      stage = 2;
      failCount = 0;
      lockedUntil = new Date(nowMs + LOCKOUT_STAGE_2_MS).toISOString();
      reason = 'Blocco di 17 ore attivato dopo 3 ulteriori tentativi errati.';
    } else {
      stage = 3;
      failCount = 0;
      lockedUntil = '';
      isPermanent = 1;
      reason = 'Blocco permanente attivato dopo 3 tentativi errati successivi alla sospensione di 17 ore.';
    }
  }

  db.prepare(
    `UPDATE auth_lockouts
     SET fail_count = ?, lock_stage = ?, locked_until = ?, is_permanent = ?,
         last_username = ?, last_ip = ?, last_user_agent = ?, last_reason = ?, updated_at = ?
     WHERE lock_key = ?`
  ).run(
    failCount,
    stage,
    lockedUntil,
    isPermanent,
    meta.username,
    meta.ip,
    meta.userAgent,
    reason || String(row.last_reason || ''),
    nowIso,
    lockKey
  );

  const updated = db.prepare('SELECT * FROM auth_lockouts WHERE lock_key = ?').get(lockKey) as Record<string, unknown>;
  return rowToLockoutStatus(updated, nowMs);
}

export function recordLoginFailure(ip: string, username = '', userAgent = ''): LockoutStatusInfo {
  const normIp = normalizeClientIp(ip);
  const cleanUser = username.trim().slice(0, 64);
  const cleanUa = userAgent.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 220);
  const keys = buildLockKeys(normIp, cleanUser);
  const nowMs = Date.now();

  const tx = db.transaction(() => {
    let worst = rowToLockoutStatus(undefined, nowMs);
    for (const item of keys) {
      const nextStatus = incrementSingleLockKey(
        item.lockKey,
        item.keyType,
        item.label,
        { ip: normIp, username: cleanUser, userAgent: cleanUa },
        nowMs
      );
      worst = pickStricterLockout(worst, nextStatus);
    }
    return worst;
  });

  const result = tx();

  if (result.blocked) {
    logSecurityEvent({
      eventType: result.isPermanent ? 'AUTH_PERMANENT_LOCKOUT' : 'AUTH_TIMED_LOCKOUT',
      severity: result.isPermanent ? 'critical' : 'warn',
      ip: normIp,
      path: '/api/auth/login',
      userAgent: cleanUa,
      summary: `${result.reason} (utente: ${cleanUser || 'n/d'})`,
    });
    logOperation(
      result.isPermanent ? 'SECURITY_LOCKOUT_PERMANENT' : 'SECURITY_LOCKOUT_TIMED',
      `Blocco accesso livello ${result.stage} per IP ${normIp}${cleanUser ? ` / utente ${cleanUser}` : ''}`
    );
  } else {
    logSecurityEvent({
      eventType: 'AUTH_FAILED_ATTEMPT',
      severity: 'info',
      ip: normIp,
      path: '/api/auth/login',
      userAgent: cleanUa,
      summary: `Tentativo accesso fallito (${result.attemptsUsed}/${result.attemptsThreshold} prima del blocco da ${result.nextLockDurationLabel})`,
    });
  }

  return result;
}

export function clearLoginFailures(ip: string, username = ''): void {
  const keys = buildLockKeys(ip, username);
  const tx = db.transaction(() => {
    const stmt = db.prepare('DELETE FROM auth_lockouts WHERE lock_key = ?');
    for (const item of keys) {
      stmt.run(item.lockKey);
    }
  });
  tx();
}

export function listAuthLockouts(): AuthLockoutRecord[] {
  const rows = db
    .prepare('SELECT * FROM auth_lockouts ORDER BY is_permanent DESC, lock_stage DESC, updated_at DESC LIMIT 200')
    .all() as Array<Record<string, unknown>>;
  const nowMs = Date.now();

  return rows.map((row) => {
    const status = rowToLockoutStatus(row, nowMs);
    return {
      lock_key: String(row.lock_key),
      key_type: row.key_type === 'user' ? 'user' : 'ip',
      display_label: String(row.display_label || ''),
      fail_count: Number(row.fail_count || 0),
      lock_stage: status.stage,
      locked_until: String(row.locked_until || ''),
      is_permanent: status.isPermanent,
      is_currently_locked: status.blocked,
      remaining_seconds: status.remainingSeconds,
      last_username: String(row.last_username || ''),
      last_ip: String(row.last_ip || ''),
      last_user_agent: String(row.last_user_agent || ''),
      last_reason: String(row.last_reason || ''),
      created_at: String(row.created_at || ''),
      updated_at: String(row.updated_at || ''),
    };
  });
}

export function unlockAuthLockout(lockKey: string): boolean {
  const cleanKey = String(lockKey || '').trim().slice(0, 120);
  if (!cleanKey) return false;
  const info = db.prepare('DELETE FROM auth_lockouts WHERE lock_key = ?').run(cleanKey);
  if (info.changes > 0) {
    logOperation('SECURITY_LOCKOUT_UNLOCK', `Sbloccato manualmente ${cleanKey}`, cleanKey);
    logSecurityEvent({
      eventType: 'AUTH_LOCKOUT_UNLOCKED',
      severity: 'info',
      ip: cleanKey.startsWith('ip:') ? cleanKey.slice(3) : 'admin',
      summary: `Sblocco manuale eseguito su ${cleanKey}.`,
    });
    return true;
  }
  return false;
}

export function unlockAllAuthLockouts(): number {
  const info = db.prepare('DELETE FROM auth_lockouts').run();
  if (info.changes > 0) {
    logOperation('SECURITY_LOCKOUT_UNLOCK_ALL', `Azzerati tutti i blocchi accesso (${info.changes} voci)`);
    logSecurityEvent({
      eventType: 'AUTH_LOCKOUT_UNLOCK_ALL',
      severity: 'info',
      ip: 'admin',
      summary: `Sbloccate manualmente tutte le voci (${info.changes}).`,
    });
  }
  return info.changes;
}

export function verifyEmergencyUnlockSecret(ip: string, providedSecret: string, username = ''): boolean {
  const envSecret = (process.env.AUTH_UNLOCK_SECRET || '').trim();
  if (!envSecret || !providedSecret) {
    return false;
  }
  const match = safeEqualStrings(providedSecret.trim(), envSecret);
  if (!match) {
    return false;
  }
  const normIp = normalizeClientIp(ip);
  const keys = buildLockKeys(normIp, username);
  const tx = db.transaction(() => {
    const del = db.prepare('DELETE FROM auth_lockouts WHERE lock_key = ?');
    for (const k of keys) {
      del.run(k.lockKey);
    }
    if (username.trim()) {
      db.prepare('DELETE FROM auth_lockouts WHERE last_ip = ?').run(normIp);
    }
  });
  tx();

  logOperation('SECURITY_EMERGENCY_UNLOCK', `Sblocco d'emergenza completato per IP ${normIp}`);
  logSecurityEvent({
    eventType: 'AUTH_EMERGENCY_UNLOCK',
    severity: 'warn',
    ip: normIp,
    path: '/api/auth/emergency-unlock',
    summary: `Sblocco d'emergenza eseguito con chiave server per ${normIp}.`,
  });
  return true;
}

export function isDemoLoginModeEnabled(): boolean {
  if (getEnvCredentials()) return false;
  if (String(process.env.DEMO_MODE || '').trim().toLowerCase() === 'false') {
    return false;
  }
  return true;
}

export function getAuthStatus(clientIp = ''): AuthStatusInfo {
  const lockout = clientIp
    ? checkLoginLockout(clientIp)
    : rowToLockoutStatus(undefined);

  const envCreds = getEnvCredentials();
  if (envCreds) {
    return {
      configured: true,
      needsSetup: false,
      envControlled: true,
      demoMode: false,
      emergencyUnlockAvailable: isEmergencyUnlockConfigured(),
      lockout,
    };
  }

  if (isDemoLoginModeEnabled()) {
    return {
      configured: true,
      needsSetup: false,
      envControlled: false,
      demoMode: true,
      emergencyUnlockAvailable: isEmergencyUnlockConfigured(),
      lockout,
    };
  }

  const dbCreds = getStoredDbCredentials();
  const configured = Boolean(dbCreds);
  return {
    configured,
    needsSetup: !configured,
    envControlled: false,
    demoMode: false,
    emergencyUnlockAvailable: isEmergencyUnlockConfigured(),
    lockout,
  };
}

export function verifyUserCredentials(
  username: string,
  password: string
): { ok: boolean; canonicalUser?: string; role?: SessionRole } {
  const cleanUser = username.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64);
  if (!cleanUser || !password) return { ok: false };

  const envCreds = getEnvCredentials();
  if (envCreds) {
    const userMatch = safeEqualStrings(cleanUser.toLowerCase(), envCreds.username.toLowerCase());
    const passMatch = safeEqualStrings(password, envCreds.password);
    return userMatch && passMatch
      ? { ok: true, canonicalUser: envCreds.username, role: 'private' }
      : { ok: false };
  }

  const dbCreds = getStoredDbCredentials();
  if (dbCreds) {
    const userMatch = safeEqualStrings(cleanUser.toLowerCase(), dbCreds.username.toLowerCase());
    if (userMatch) {
      const passMatch = verifyScryptPassword(password, dbCreds.salt, dbCreds.hash);
      return passMatch
        ? { ok: true, canonicalUser: dbCreds.username, role: 'private' }
        : { ok: false };
    }
  }

  if (isDemoLoginModeEnabled()) {
    // Public demo mode: any non-private username + non-empty password enters as demo without storing the password
    return { ok: true, canonicalUser: cleanUser, role: 'demo' };
  }

  return { ok: false };
}

export function setupInitialCredentials(
  username: string,
  password: string
): { ok: true; username: string } | { ok: false; status: number; error: string } {
  const cleanUser = username.trim();
  if (cleanUser.length < 2 || cleanUser.length > 64) {
    return { ok: false, status: 400, error: 'Il nome utente deve contenere tra 2 e 64 caratteri.' };
  }
  if (password.length < 1 || password.length > 128) {
    return { ok: false, status: 400, error: 'Inserisci una password valida (massimo 128 caratteri).' };
  }
  if (WEAK_PASSWORDS.has(password.trim().toLowerCase())) {
    return { ok: false, status: 400, error: 'Scegli una password più complessa (evita password comuni).' };
  }
  if (getEnvCredentials()) {
    return { ok: false, status: 409, error: 'Accesso già configurato tramite variabili ambiente.' };
  }

  const claimTx = db.transaction(() => {
    const existing = getStoredDbCredentials();
    if (existing) {
      return false;
    }
    const { salt, hash } = hashPasswordWithSalt(password);
    setSetting('auth_username', cleanUser);
    setSetting('auth_password_salt', salt);
    setSetting('auth_password_hash', hash);
    return true;
  });

  const claimed = claimTx();
  if (!claimed) {
    return { ok: false, status: 409, error: 'Accesso già configurato sul server.' };
  }
  logOperation('AUTH_INITIAL_SETUP', `Configurate credenziali di accesso iniziali per utente ${cleanUser}`);
  return { ok: true, username: cleanUser };
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [jti, entry] of activeTokens.entries()) {
    if (entry.exp <= now) {
      activeTokens.delete(jti);
    }
  }
  if (activeTokens.size > MAX_ACTIVE_SESSIONS) {
    const sorted = Array.from(activeTokens.values()).sort((a, b) => a.issuedAt - b.issuedAt);
    const excess = activeTokens.size - MAX_ACTIVE_SESSIONS;
    for (let i = 0; i < excess; i += 1) {
      if (sorted[i]) {
        activeTokens.delete(sorted[i].jti);
      }
    }
  }
}

export function issueSessionToken(
  username: string,
  clientIp = '',
  uaHash = '',
  role: SessionRole = 'demo'
): { token: string; username: string; role: SessionRole; expiresAt: string } {
  pruneExpiredSessions();
  const jti = crypto.randomUUID();
  const iat = Date.now();
  const exp = iat + TOKEN_TTL_MS;
  const ipHash = shortHash(normalizeClientIp(clientIp));
  const payload = Buffer.from(JSON.stringify({ sub: username, role, jti, iat, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');

  activeTokens.set(jti, {
    jti,
    username,
    role,
    exp,
    issuedAt: iat,
    ipHash,
    uaHash: uaHash || '',
  });
  pruneExpiredSessions();

  return {
    token: `${payload}.${sig}`,
    username,
    role,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifySessionToken(
  token: string,
  clientIp = '',
  uaHash = ''
): VerifiedSession | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: unknown;
      jti?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.sub !== 'string' || typeof parsed.jti !== 'string' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (parsed.exp <= Date.now()) {
      activeTokens.delete(parsed.jti);
      return null;
    }
    const stored = activeTokens.get(parsed.jti);
    if (!stored || stored.exp <= Date.now()) {
      return null;
    }
    if (uaHash && stored.uaHash && stored.uaHash !== uaHash) {
      logSecurityEvent({
        eventType: 'SESSION_UA_MISMATCH',
        severity: 'warn',
        ip: clientIp || 'unknown',
        summary: `Token sessione respinto per cambio impronta browser (${parsed.sub}).`,
      });
      return null;
    }
    if (clientIp && stored.ipHash && stored.ipHash !== shortHash(normalizeClientIp(clientIp))) {
      logSecurityEvent({
        eventType: 'SESSION_IP_MISMATCH',
        severity: 'warn',
        ip: clientIp,
        summary: `Token sessione respinto per cambio indirizzo IP (${parsed.sub}).`,
      });
      return null;
    }
    return { username: parsed.sub, role: stored.role, jti: parsed.jti, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string, clientIp = '', uaHash = ''): void {
  const verified = verifySessionToken(token, clientIp, uaHash);
  if (verified) {
    activeTokens.delete(verified.jti);
  }
}

export function revokeOtherSessions(keepJti: string): number {
  let revoked = 0;
  for (const jti of activeTokens.keys()) {
    if (jti !== keepJti) {
      activeTokens.delete(jti);
      revoked += 1;
    }
  }
  if (revoked > 0) {
    logOperation('SECURITY_REVOKE_SESSIONS', `Disconnesse ${revoked} altre sessioni attive`);
  }
  return revoked;
}

export function countActiveSessions(): number {
  pruneExpiredSessions();
  return activeTokens.size;
}
