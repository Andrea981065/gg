import type express from 'express';
import crypto from 'node:crypto';
import { db, logOperation } from '../db.ts';
import { sanitizeText } from './security.ts';

export type SecurityBlockCategory = 'bot_ua' | 'scanner_probe' | 'flood' | 'manual';

export interface SecurityBotBlockRecord {
  ip: string;
  reason: string;
  category: SecurityBlockCategory;
  hits: number;
  ban_until: string;
  is_permanent: boolean;
  last_path: string;
  last_user_agent: string;
  created_at: string;
  updated_at: string;
}

export interface SecurityEventRecord {
  id: string;
  event_type: string;
  severity: 'info' | 'warn' | 'critical';
  ip: string;
  path: string;
  user_agent: string;
  summary: string;
  created_at: string;
}

const SCANNER_EXACT_OR_PREFIX_PATHS = [
  '/.env',
  '/.git',
  '/.svn',
  '/.hg',
  '/.ds_store',
  '/.htaccess',
  '/.htpasswd',
  '/.well-known/security.txt~',
  '/wp-login',
  '/wp-admin',
  '/wp-content',
  '/wp-includes',
  '/xmlrpc.php',
  '/phpmyadmin',
  '/pma',
  '/adminer',
  '/cgi-bin',
  '/actuator',
  '/server-status',
  '/server-info',
  '/boaform',
  '/vendor/phpunit',
  '/config.php',
  '/configuration.php',
  '/backup.sql',
  '/dump.sql',
  '/database.sql',
  '/db.sql',
  '/etc/passwd',
  '/solr',
  '/jmx-console',
  '/manager/html',
  '/console',
  '/telescope',
  '/debug/default/view',
  '/_ignition',
];

const SCANNER_EXTENSION_PATTERN = /\.(php|asp|aspx|jsp|cgi|pl|bak|old|orig|sql|swp|ini|log)$/i;

const BOT_UA_PATTERN =
  /\b(curl|wget|libwww-perl|python-requests|python-urllib|urllib3|aiohttp|httpx|go-http-client|java\/|okhttp|axios\/|node-fetch|undici|got\/|superagent|httpie|insomnia|postmanruntime|powershell|invoke-webrequest|scrapy|mechanize|headlesschrome|phantomjs|puppeteer|playwright|selenium|webdriver|cypress|nightmare|slimerjs|casperjs|nikto|sqlmap|nmap|masscan|nuclei|gobuster|dirbuster|dirb|wfuzz|ffuf|zgrab|nessus|openvas|acunetix|netsparker|burpsuite|wpscan|joomscan|zaproxy|ahrefsbot|semrushbot|mj12bot|dotbot|bytespider|petalbot|gptbot|claudebot|ccbot|yandexbot|baiduspider|bingbot|googlebot|applebot|duckduckbot|slurp|seznambot|sogou|exabot|facebot|ia_archiver)\b/i;

const STATIC_ASSET_PREFIXES = ['/@vite/', '/@react-refresh', '/@fs/', '/src/', '/node_modules/', '/assets/'];
const STATIC_ASSET_EXTENSIONS = /\.(js|mjs|ts|tsx|css|map|svg|png|jpg|jpeg|webp|gif|ico|woff|woff2|ttf)$/i;

const rateBuckets = new Map<string, number[]>();
const floodViolationStrikes = new Map<string, { count: number; resetAt: number }>();
const hourlyAuthClients = new Map<string, number>(); // key: ip|uaHash -> lastSeenMs
let hourlyAuthAttempts: number[] = [];

const ONE_HOUR_MS = 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const FIFTEEN_MIN_MS = 15 * 60 * 1000;

export const MAX_UNIQUE_AUTH_CLIENTS_PER_HOUR = 20;
export const MAX_GLOBAL_AUTH_ATTEMPTS_PER_HOUR = 60;
export const MAX_IP_AUTH_ATTEMPTS_PER_HOUR = 12;
export const MAX_IP_AUTH_ATTEMPTS_PER_MIN = 5;

export function checkGlobalHourlyAuthLimit(
  ip: string,
  uaHash: string,
  reqPath: string,
  userAgent: string
): { allowed: boolean; retryAfterSec: number; reason?: string; uniqueClients: number } {
  const normIp = normalizeClientIp(ip);
  const now = Date.now();
  const cutoff = now - ONE_HOUR_MS;

  // Prune expired client fingerprints & global attempts
  for (const [key, lastSeen] of hourlyAuthClients.entries()) {
    if (lastSeen <= cutoff) {
      hourlyAuthClients.delete(key);
    }
  }
  hourlyAuthAttempts = hourlyAuthAttempts.filter((t) => t > cutoff);

  const clientKey = `${normIp}|${uaHash || 'none'}`;
  const isKnownClient = hourlyAuthClients.has(clientKey);
  const isLoopback = isLoopbackIp(normIp);

  // 1. Global cap: block if more than 20 distinct clients/people try to log in within 1 hour
  if (!isLoopback && !isKnownClient && hourlyAuthClients.size >= MAX_UNIQUE_AUTH_CLIENTS_PER_HOUR) {
    let oldestSeen = now;
    for (const ts of hourlyAuthClients.values()) {
      if (ts < oldestSeen) oldestSeen = ts;
    }
    const retryAfterSec = Math.max(60, Math.ceil((oldestSeen + ONE_HOUR_MS - now) / 1000));
    logSecurityEvent({
      eventType: 'AUTH_GLOBAL_HOURLY_CAP',
      severity: 'warn',
      ip: normIp,
      path: reqPath,
      userAgent,
      summary: `Accesso bloccato: superata la soglia di ${MAX_UNIQUE_AUTH_CLIENTS_PER_HOUR} utenti/client diversi all'ora.`,
    });
    return {
      allowed: false,
      retryAfterSec,
      reason: `Troppi accessi rilevati nell'ultima ora (limite massimo ${MAX_UNIQUE_AUTH_CLIENTS_PER_HOUR} utenti/ora). Riprova più tardi.`,
      uniqueClients: hourlyAuthClients.size,
    };
  }

  // 2. Global total attempts cap (stops rotating-fingerprint distributed bots)
  if (!isLoopback && hourlyAuthAttempts.length >= MAX_GLOBAL_AUTH_ATTEMPTS_PER_HOUR) {
    const oldestAttempt = hourlyAuthAttempts[0] || now;
    const retryAfterSec = Math.max(60, Math.ceil((oldestAttempt + ONE_HOUR_MS - now) / 1000));
    logSecurityEvent({
      eventType: 'AUTH_GLOBAL_FLOOD_BLOCKED',
      severity: 'critical',
      ip: normIp,
      path: reqPath,
      userAgent,
      summary: `Traffico login globale sospetto bloccato (${hourlyAuthAttempts.length} tentativi/ora).`,
    });
    return {
      allowed: false,
      retryAfterSec,
      reason: 'Sistema temporaneamente protetto per traffico anomalo verso il login. Riprova tra qualche minuto.',
      uniqueClients: hourlyAuthClients.size,
    };
  }

  // 3. Per-IP hourly cap (12 attempts / hour)
  if (!isLoopback) {
    const perIpHour = checkSlidingWindowRateLimit(`auth_hour:${normIp}`, MAX_IP_AUTH_ATTEMPTS_PER_HOUR, ONE_HOUR_MS);
    if (!perIpHour.allowed) {
      logSecurityEvent({
        eventType: 'AUTH_IP_HOURLY_LIMIT',
        severity: 'warn',
        ip: normIp,
        path: reqPath,
        userAgent,
        summary: `IP ${normIp} ha superato ${MAX_IP_AUTH_ATTEMPTS_PER_HOUR} tentativi di accesso/ora.`,
      });
      return {
        allowed: false,
        retryAfterSec: perIpHour.retryAfterSec,
        reason: 'Hai superato il limite orario di tentativi di accesso da questo dispositivo. Riprova più tardi.',
        uniqueClients: hourlyAuthClients.size,
      };
    }
  }

  if (!isLoopback) {
    hourlyAuthClients.set(clientKey, now);
    hourlyAuthAttempts.push(now);
  }

  return { allowed: true, retryAfterSec: 0, uniqueClients: hourlyAuthClients.size };
}

export function normalizeClientIp(rawIp: string): string {
  let clean = String(rawIp || '').trim();
  if (!clean) return 'unknown';
  if (clean.startsWith('::ffff:')) {
    clean = clean.slice(7);
  }
  if (clean === '::1') {
    return '127.0.0.1';
  }
  return clean.replace(/[^a-zA-Z0-9.:_-]/g, '').slice(0, 64) || 'unknown';
}

export function isLoopbackIp(rawIp: string): boolean {
  const clean = normalizeClientIp(rawIp);
  return clean === '127.0.0.1' || clean === '::1' || clean === 'localhost' || clean === '0:0:0:0:0:0:0:1';
}

export function getTrustedClientIp(req: express.Request): string {
  // Rely on Express's req.ip configured with trust proxy = 1 (never blindly trust arbitrary leftmost X-Forwarded-For values)
  const candidate = req.ip || req.socket?.remoteAddress || 'unknown';
  return normalizeClientIp(candidate);
}

// Clear any previously persisted loopback/localhost bans at module load so local health checks & previews never stay locked out
try {
  db.prepare("DELETE FROM security_blocks WHERE ip IN ('127.0.0.1', '::1', 'localhost')").run();
} catch {
  // ignore if table is not created yet during cold bootstrap
}

export function computeUserAgentHash(req: express.Request): string {
  const ua = sanitizeText(req.headers['user-agent'], 300);
  return crypto.createHash('sha256').update(ua || 'none').digest('hex').slice(0, 16);
}

export function logSecurityEvent(params: {
  eventType: string;
  severity: 'info' | 'warn' | 'critical';
  ip: string;
  path?: string;
  userAgent?: string;
  summary: string;
}): void {
  try {
    db.prepare(
      `INSERT INTO security_events (id, event_type, severity, ip, path, user_agent, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      sanitizeText(params.eventType, 60),
      params.severity,
      normalizeClientIp(params.ip),
      sanitizeText(params.path || '', 180),
      sanitizeText(params.userAgent || '', 200),
      sanitizeText(params.summary, 400),
      new Date().toISOString()
    );

    // Keep table bounded to latest 500 security events
    db.prepare(
      `DELETE FROM security_events
       WHERE id NOT IN (
         SELECT id FROM security_events ORDER BY created_at DESC LIMIT 500
       )`
    ).run();
  } catch {
    // avoid crashing request path on log failure
  }
}

export function isIpBotBlocked(ip: string): SecurityBotBlockRecord | null {
  const normalized = normalizeClientIp(ip);
  if (isLoopbackIp(normalized)) return null;
  const row = db
    .prepare('SELECT * FROM security_blocks WHERE ip = ?')
    .get(normalized) as Record<string, unknown> | undefined;
  if (!row) return null;

  const isPermanent = Boolean(row.is_permanent);
  const banUntil = String(row.ban_until || '');
  const banUntilMs = banUntil ? Date.parse(banUntil) : 0;

  if (!isPermanent && banUntilMs > 0 && banUntilMs <= Date.now()) {
    return null;
  }

  return {
    ip: String(row.ip),
    reason: String(row.reason || ''),
    category: (String(row.category || 'bot_ua') as SecurityBlockCategory),
    hits: Number(row.hits || 1),
    ban_until: banUntil,
    is_permanent: isPermanent,
    last_path: String(row.last_path || ''),
    last_user_agent: String(row.last_user_agent || ''),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

export function recordBotOrScannerHit(params: {
  ip: string;
  category: SecurityBlockCategory;
  reason: string;
  path: string;
  userAgent: string;
  durationMs: number;
  escalatePermanentThreshold?: number;
}): SecurityBotBlockRecord {
  const normalizedIp = normalizeClientIp(params.ip);
  const now = new Date();
  const nowIso = now.toISOString();
  const cleanPath = sanitizeText(params.path, 180);
  const cleanUa = sanitizeText(params.userAgent, 220);
  const cleanReason = sanitizeText(params.reason, 220);

  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT * FROM security_blocks WHERE ip = ?')
      .get(normalizedIp) as Record<string, unknown> | undefined;

    const prevHits = existing ? Number(existing.hits || 0) : 0;
    const nextHits = prevHits + 1;
    const prevPermanent = existing ? Boolean(existing.is_permanent) : false;
    const escalateThreshold = params.escalatePermanentThreshold ?? 5;
    const isPermanent = prevPermanent || nextHits >= escalateThreshold;
    const duration = prevHits >= 1 ? Math.max(params.durationMs, TWENTY_FOUR_HOURS_MS) : params.durationMs;
    const banUntilIso = isPermanent ? '' : new Date(now.getTime() + duration).toISOString();

    if (existing) {
      db.prepare(
        `UPDATE security_blocks
         SET reason = ?, category = ?, hits = ?, ban_until = ?, is_permanent = ?,
             last_path = ?, last_user_agent = ?, updated_at = ?
         WHERE ip = ?`
      ).run(
        cleanReason,
        params.category,
        nextHits,
        banUntilIso,
        isPermanent ? 1 : 0,
        cleanPath,
        cleanUa,
        nowIso,
        normalizedIp
      );
    } else {
      db.prepare(
        `INSERT INTO security_blocks (
           ip, reason, category, hits, ban_until, is_permanent,
           last_path, last_user_agent, created_at, updated_at
         ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
      ).run(
        normalizedIp,
        cleanReason,
        params.category,
        banUntilIso,
        isPermanent ? 1 : 0,
        cleanPath,
        cleanUa,
        nowIso,
        nowIso
      );
    }

    return {
      ip: normalizedIp,
      reason: cleanReason,
      category: params.category,
      hits: nextHits,
      ban_until: banUntilIso,
      is_permanent: isPermanent,
      last_path: cleanPath,
      last_user_agent: cleanUa,
      created_at: existing ? String(existing.created_at || nowIso) : nowIso,
      updated_at: nowIso,
    };
  });

  const block = tx();
  logSecurityEvent({
    eventType: params.category === 'scanner_probe' ? 'SCANNER_PROBE_BLOCKED' : 'BOT_CONNECTION_BLOCKED',
    severity: block.is_permanent ? 'critical' : 'warn',
    ip: normalizedIp,
    path: cleanPath,
    userAgent: cleanUa,
    summary: `${cleanReason} (tentativi: ${block.hits}${block.is_permanent ? ', ban permanente' : ''})`,
  });
  return block;
}

export function listBotBlocks(): SecurityBotBlockRecord[] {
  const rows = db
    .prepare('SELECT * FROM security_blocks ORDER BY is_permanent DESC, updated_at DESC LIMIT 200')
    .all() as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    ip: String(row.ip),
    reason: String(row.reason || ''),
    category: (String(row.category || 'bot_ua') as SecurityBlockCategory),
    hits: Number(row.hits || 1),
    ban_until: String(row.ban_until || ''),
    is_permanent: Boolean(row.is_permanent),
    last_path: String(row.last_path || ''),
    last_user_agent: String(row.last_user_agent || ''),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  }));
}

export function unblockBotIp(ip: string): boolean {
  const normalizedIp = normalizeClientIp(ip);
  const info = db.prepare('DELETE FROM security_blocks WHERE ip = ?').run(normalizedIp);
  floodViolationStrikes.delete(normalizedIp);
  if (info.changes > 0) {
    logOperation('SECURITY_BOT_UNBLOCK', `Sbloccato IP anti-bot ${normalizedIp}`, normalizedIp);
    logSecurityEvent({
      eventType: 'BOT_IP_UNBLOCKED',
      severity: 'info',
      ip: normalizedIp,
      summary: `IP ${normalizedIp} rimosso manualmente dalla blacklist anti-bot.`,
    });
    return true;
  }
  return false;
}

export function clearAllBotBlocks(): number {
  const info = db.prepare('DELETE FROM security_blocks').run();
  floodViolationStrikes.clear();
  if (info.changes > 0) {
    logOperation('SECURITY_BOT_CLEAR_ALL', `Azzerati ${info.changes} blocchi anti-bot/scanner`);
  }
  return info.changes;
}

export function listSecurityEvents(limit = 60): SecurityEventRecord[] {
  const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
  const rows = db
    .prepare('SELECT * FROM security_events ORDER BY created_at DESC LIMIT ?')
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    event_type: String(r.event_type || ''),
    severity: (r.severity === 'critical' || r.severity === 'info' ? r.severity : 'warn') as SecurityEventRecord['severity'],
    ip: String(r.ip || ''),
    path: String(r.path || ''),
    user_agent: String(r.user_agent || ''),
    summary: String(r.summary || ''),
    created_at: String(r.created_at || ''),
  }));
}

function isScannerProbePath(rawPath: string, rawOriginalUrl: string): string | null {
  const lowerPath = String(rawPath || '').toLowerCase();
  const lowerOriginal = String(rawOriginalUrl || '').toLowerCase();

  if (
    lowerOriginal.includes('../') ||
    lowerOriginal.includes('..\\') ||
    lowerOriginal.includes('..%2f') ||
    lowerOriginal.includes('..%5c') ||
    lowerOriginal.includes('%00')
  ) {
    return 'Tentativo di path traversal bloccato';
  }

  for (const prefix of SCANNER_EXACT_OR_PREFIX_PATHS) {
    if (lowerPath === prefix || lowerPath.startsWith(`${prefix}/`) || lowerPath.startsWith(`${prefix}.`)) {
      return `Accesso a percorso sensibile/scanner non autorizzato (${prefix})`;
    }
  }

  if (!lowerPath.startsWith('/api/') && SCANNER_EXTENSION_PATTERN.test(lowerPath)) {
    return 'Sondaggio estensione exploit/configurazione bloccato';
  }

  return null;
}

function isStaticAssetRequest(reqPath: string): boolean {
  if (STATIC_ASSET_PREFIXES.some((p) => reqPath.startsWith(p))) {
    return true;
  }
  if (!reqPath.startsWith('/api/') && STATIC_ASSET_EXTENSIONS.test(reqPath)) {
    return true;
  }
  return false;
}

function detectSuspiciousUserAgent(req: express.Request): string | null {
  const rawUa = req.headers['user-agent'];
  if (typeof rawUa !== 'string' || !rawUa.trim()) {
    return 'User-Agent assente nella richiesta';
  }
  const cleanUa = rawUa.trim();
  if (cleanUa.length < 8) {
    return 'User-Agent anomalo o troppo corto';
  }
  if (/[\u0000-\u001F\u007F]/.test(cleanUa)) {
    return 'User-Agent con caratteri di controllo non validi';
  }
  if (BOT_UA_PATTERN.test(cleanUa)) {
    const matched = cleanUa.match(BOT_UA_PATTERN)?.[0] || 'bot';
    return `Client automatizzato o scanner rilevato (${matched})`;
  }
  return null;
}

function checkSlidingWindowRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = rateBuckets.get(bucketKey) || [];
  const filtered = timestamps.filter((t) => t > cutoff);

  if (filtered.length >= maxRequests) {
    const oldest = filtered[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(bucketKey, filtered);
    return { allowed: false, retryAfterSec };
  }

  filtered.push(now);
  rateBuckets.set(bucketKey, filtered);

  if (rateBuckets.size > 4000) {
    for (const [key, list] of rateBuckets.entries()) {
      const valid = list.filter((t) => t > cutoff);
      if (valid.length === 0) rateBuckets.delete(key);
      else rateBuckets.set(key, valid);
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

function isOriginAllowedForRequest(req: express.Request, originHeader: string): boolean {
  let originUrl: URL;
  try {
    originUrl = new URL(originHeader);
  } catch {
    return false;
  }

  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    return false;
  }

  const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'].split(',')[0].trim() : '';
  const hostHeader = forwardedHost || (typeof req.headers.host === 'string' ? req.headers.host.trim() : '');

  if (hostHeader && originUrl.host.toLowerCase() === hostHeader.toLowerCase()) {
    return true;
  }

  const extraOrigins = [process.env.APP_URL || '', ...(process.env.ALLOWED_ORIGINS || '').split(',')]
    .map((v) => v.trim())
    .filter(Boolean);

  for (const candidate of extraOrigins) {
    try {
      const parsed = new URL(candidate);
      if (parsed.origin.toLowerCase() === originUrl.origin.toLowerCase()) {
        return true;
      }
    } catch {
      // ignore invalid env URL
    }
  }

  // Dev loopback allowance when server runs on localhost/127.0.0.1
  if (
    process.env.NODE_ENV !== 'production' &&
    (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1') &&
    (req.hostname === 'localhost' || req.hostname === '127.0.0.1')
  ) {
    return true;
  }

  return false;
}

export function securityHeadersMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  // Never emit X-Frame-Options or restrictive frame-ancestors so AI Studio preview iframe works seamlessly.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Content-Security-Policy', "base-uri 'self'; object-src 'none'; form-action 'self'");

  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  }

  next();
}

export function strictCorsAndOriginGuard(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!req.path.startsWith('/api/')) {
    next();
    return;
  }

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (originHeader) {
    if (!isOriginAllowedForRequest(req, originHeader)) {
      const ip = getTrustedClientIp(req);
      logSecurityEvent({
        eventType: 'CROSS_ORIGIN_BLOCKED',
        severity: 'warn',
        ip,
        path: req.path,
        userAgent: String(req.headers['user-agent'] || ''),
        summary: `Richiesta cross-origin non autorizzata respinta da ${sanitizeText(originHeader, 120)}`,
      });
      res.status(403).json({ error: 'Origine della richiesta non autorizzata.' });
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}

export function botAndScannerShieldMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const ip = getTrustedClientIp(req);
  const reqPath = req.path || '/';
  const rawOriginal = req.originalUrl || reqPath;
  const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';

  const isLoopback = isLoopbackIp(ip);
  const isHealthCheck = req.method === 'GET' && reqPath === '/api/health';

  // 1. Immediate trap for vulnerability scanners & path traversal probes
  const probeReason = isScannerProbePath(reqPath, rawOriginal);
  if (probeReason) {
    if (!isLoopback) {
      recordBotOrScannerHit({
        ip,
        category: 'scanner_probe',
        reason: probeReason,
        path: rawOriginal,
        userAgent,
        durationMs: TWENTY_FOUR_HOURS_MS,
        escalatePermanentThreshold: 2,
      });
    }
    res.status(403).json({ error: 'Connessione bloccata dalla protezione anti-scanner.' });
    return;
  }

  // 2. Check existing active IP block in SQLite (never lock out loopback / local proxy)
  const existingBan = isLoopback ? null : isIpBotBlocked(ip);
  if (existingBan) {
    if (reqPath.startsWith('/api/')) {
      res.status(403).json({
        error: 'Connessione bloccata dal sistema di sicurezza anti-bot.',
        blocked: true,
        category: existingBan.category,
      });
    } else {
      res.status(403).type('text/plain').send('403 Forbidden - Connection blocked by security shield.');
    }
    return;
  }

  // Allow static asset bundles/Vite dev modules, health checks, and trusted loopback probes without UA overhead
  if (isStaticAssetRequest(reqPath) || isHealthCheck || isLoopback) {
    next();
    return;
  }

  // 3. Inspect User-Agent on external API routes & main document route (never breaks real browsers inside iframe)
  const isApi = reqPath.startsWith('/api/');
  const isRootDoc = req.method === 'GET' && (reqPath === '/' || reqPath === '/index.html');
  if (isApi || isRootDoc) {
    const botReason = detectSuspiciousUserAgent(req);
    if (botReason) {
      recordBotOrScannerHit({
        ip,
        category: 'bot_ua',
        reason: botReason,
        path: reqPath,
        userAgent,
        durationMs: ONE_HOUR_MS,
        escalatePermanentThreshold: 5,
      });
      if (isApi) {
        res.status(403).json({ error: 'Accesso automatizzato o bot non consentito.' });
      } else {
        res.status(403).type('text/plain').send('403 Forbidden - Automated traffic blocked.');
      }
      return;
    }
  }

  // 4. Sliding-window flood rate limiting on API routes
  if (isApi) {
    let bucketName = 'api';
    let maxReq = 450;
    if (reqPath === '/api/auth/login' || reqPath === '/api/auth/setup' || reqPath === '/api/auth/emergency-unlock') {
      bucketName = 'auth_submit';
      maxReq = MAX_IP_AUTH_ATTEMPTS_PER_MIN;
    } else if (reqPath === '/api/auth/status') {
      bucketName = 'auth_status';
      maxReq = 40;
    }

    const rate = checkSlidingWindowRateLimit(`${bucketName}:${ip}`, maxReq, 60 * 1000);
    if (!rate.allowed) {
      const now = Date.now();
      const strike = floodViolationStrikes.get(ip);
      const nextCount = !strike || strike.resetAt <= now ? 1 : strike.count + 1;
      floodViolationStrikes.set(ip, { count: nextCount, resetAt: now + 5 * 60 * 1000 });

      if (nextCount >= 4) {
        recordBotOrScannerHit({
          ip,
          category: 'flood',
          reason: `Traffico eccessivo / flood API su ${reqPath}`,
          path: reqPath,
          userAgent,
          durationMs: FIFTEEN_MIN_MS,
          escalatePermanentThreshold: 6,
        });
      }

      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: 'Frequenza di richieste troppo elevata. Attendi qualche secondo prima di riprovare.',
        retryAfterSec: rate.retryAfterSec,
      });
      return;
    }
  }

  next();
}
