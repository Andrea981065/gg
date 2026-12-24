import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import {
  archiveAndDeleteBusiness,
  buildSafeDeletedBusinessesCsv,
  db,
  getSetting,
  initDatabase,
  listDeletedBusinesses,
  logOperation,
  mapBusinessRow,
  purgeDeletedBusinesses,
  restoreDeletedBusinesses,
  setSetting,
} from './server/db.ts';
import {
  CATEGORY_PRESETS,
  findWebsiteForSingleBusinessWithDdg,
  getAuditQueueStatus,
  getContactCleanupStatus,
  getItalySalesGdprStatus,
  getMissingWebsiteSweepStatus,
  pauseBackgroundAuditQueue,
  pauseContactCleanupQueue,
  pauseMissingWebsiteSweepQueue,
  pauseSearchJob,
  recalculateAllLeadScores,
  resumeBackgroundAuditQueue,
  resumeContactCleanupQueue,
  resumeMissingWebsiteSweepQueue,
  resumeSearchJob,
  runAutomatedSearchJob,
  runSingleBusinessAudit,
  runSingleItalySalesGdprCheck,
  startBackgroundAuditQueue,
  startContactCleanupQueue,
  startItalySalesGdprSweepQueue,
  startMissingWebsiteSweepQueue,
  stopBackgroundAuditQueue,
  stopContactCleanupQueue,
  stopMissingWebsiteSweepQueue,
  stopSearchJob,
  verifyAndCleanSingleBusinessContacts,
  verifyMissingWebsitesBatch,
} from './server/services/businessSearch.ts';
import {
  getAutopilotStatus,
  initAutopilotAutoResume,
  setAutopilotTargetScope,
  skipAutopilotStep,
  startAutopilot,
  stopAutopilot,
} from './server/services/autopilotEngine.ts';
import {
  approveBulkOutreachMessages,
  buildSafeBusinessesCsv,
  buildSafeOutreachCsv,
  enqueueBulkSmtpSend,
  generateBulkOutreachDrafts,
  getAutoDraftQueueStatus,
  getSmtpStatus,
  getWarmupBatchPlan,
  initAutoDraftAutoStart,
  pauseAutoDraftQueue,
  prepareAndSendWarmupBatch,
  previewWarmupBatch,
  resumeAutoDraftQueue,
  startAutoDraftQueue,
  stopAutoDraftQueue,
  testSmtpConnection,
} from './server/services/bulkOutreach.ts';
import {
  checkOllamaStatus,
  generateItalianSalesCallScript,
  generatePersonalizedOutreach,
  generateStructuredProposal,
} from './server/services/aiEngine.ts';
import { computeLeadScore, evaluateOpportunityAndPricing } from './server/services/opportunityEngine.ts';
import { normalizeDomain, sanitizeText, validateLocalOllamaUrl } from './server/services/security.ts';
import {
  buildCountrySqlCondition,
  canonicalizeCountry,
  getCountryShortCode,
  groupAvailableCountries,
} from './server/services/countryNormalize.ts';
import { getZeroCostMonitorData, setServiceEnabled } from './server/services/zeroCostGuard.ts';
import { getAvailableDiscoveryServers } from './server/services/multiServerDiscovery.ts';
import { importBackupPayload } from './server/services/backupImport.ts';
import { getPreparedBackupPart, prepareChunkedBackupSnapshot } from './server/services/chunkedBackup.ts';
import {
  checkLoginLockout,
  clearLoginFailures,
  countActiveSessions,
  getAuthStatus,
  issueSessionToken,
  listAuthLockouts,
  recordLoginFailure,
  revokeOtherSessions,
  revokeSessionToken,
  setupInitialCredentials,
  unlockAllAuthLockouts,
  unlockAuthLockout,
  verifyEmergencyUnlockSecret,
  verifySessionToken,
  verifyUserCredentials,
} from './server/services/auth.ts';
import {
  botAndScannerShieldMiddleware,
  checkGlobalHourlyAuthLimit,
  clearAllBotBlocks,
  computeUserAgentHash,
  getTrustedClientIp,
  listBotBlocks,
  listSecurityEvents,
  recordBotOrScannerHit,
  securityHeadersMiddleware,
  strictCorsAndOriginGuard,
  unblockBotIp,
} from './server/services/botShield.ts';
import {
  CRM_STATUSES,
  type CRMStatus,
  type DashboardStats,
  type OutreachChannel,
  type OutreachLanguageOption,
  type OutreachPriceMode,
  type PresenceCategory,
  type SalesCallOutcome,
} from './src/types.ts';

import { seedDemoLeadsIfEmpty } from './server/services/demoLeads.ts';

initDatabase();

try {
  const seedResult = seedDemoLeadsIfEmpty();
  if (seedResult.seeded) {
    console.log(`[DemoSeed] Loaded ${seedResult.inserted} synthetic demo leads (total: ${seedResult.totalBusinesses}).`);
  }
} catch (err) {
  console.error('[DemoSeed] Startup seed error:', err instanceof Error ? err.message : err);
}

if (getSetting('lead_score_v3_no_gdpr_migrated') !== 'true') {
  try {
    recalculateAllLeadScores({ respectManualOverrides: true, logResult: true });
    setSetting('lead_score_v3_no_gdpr_migrated', 'true');
  } catch (err) {
    console.error('[Migration] lead_score_v3_no_gdpr_migrated error:', err instanceof Error ? err.message : err);
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(securityHeadersMiddleware);
app.use(strictCorsAndOriginGuard);
app.use(botAndScannerShieldMiddleware);

const defaultJsonParser = express.json({ limit: '1mb' });
const importJsonParser = express.json({ limit: '30mb' });

app.use((req, res, next) => {
  if (req.path === '/api/backup/import') {
    importJsonParser(req, res, (err) => {
      if (err) {
        res.status(413).json({ error: 'Il file caricato supera il limite massimo consentito (20 MB) o non è leggibile.' });
        return;
      }
      next();
    });
    return;
  }
  defaultJsonParser(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: 'Payload JSON non valido o troppo grande.' });
      return;
    }
    next();
  });
});

// Health
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, zeroCostMode: true, timestamp: new Date().toISOString() });
});

function extractBearerToken(req: express.Request): string {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

const emergencyUnlockCooldownByIp = new Map<string, { failures: number; blockedUntil: number }>();

function formatLockoutMessage(lockout: ReturnType<typeof checkLoginLockout>): string {
  if (lockout.isPermanent) {
    return 'Accesso bloccato in modo permanente dopo ripetuti errori. È richiesto lo sblocco amministrativo.';
  }
  if (lockout.stage === 1) {
    return 'Hai superato i 3 tentativi errati: accesso sospeso per 1 ora.';
  }
  return 'Hai sbagliato la password per 3 volte dopo la sospensione: accesso sospeso per 17 ore.';
}

// Public Authentication Routes
app.get('/api/auth/status', (req, res) => {
  const ip = getTrustedClientIp(req);
  res.json(getAuthStatus(ip));
});

app.post('/api/auth/login', async (req, res) => {
  const ip = getTrustedClientIp(req);
  const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  const uaHash = computeUserAgentHash(req);
  const username = typeof req.body?.username === 'string' ? req.body.username.slice(0, 128) : '';
  const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 256) : '';

  // Silent honeypot trap for automated credential-stuffing scripts
  if (typeof req.body?.hp_field === 'string' && req.body.hp_field.trim().length > 0) {
    recordBotOrScannerHit({
      ip,
      category: 'bot_ua',
      reason: 'Bot rilevato tramite campo trappola sul login',
      path: '/api/auth/login',
      userAgent,
      durationMs: 24 * 60 * 60 * 1000,
      escalatePermanentThreshold: 2,
    });
    res.status(403).json({ error: 'Accesso automatizzato non consentito.' });
    return;
  }

  const currentLockout = checkLoginLockout(ip, username);
  if (currentLockout.blocked) {
    if (!currentLockout.isPermanent && currentLockout.remainingSeconds > 0) {
      res.setHeader('Retry-After', String(currentLockout.remainingSeconds));
    }
    res.status(423).json({
      error: formatLockoutMessage(currentLockout),
      lockout: currentLockout,
    });
    return;
  }

  const hourlyGuard = checkGlobalHourlyAuthLimit(ip, uaHash, '/api/auth/login', userAgent);
  if (!hourlyGuard.allowed) {
    res.setHeader('Retry-After', String(hourlyGuard.retryAfterSec));
    res.status(429).json({
      error: hourlyGuard.reason || 'Troppi tentativi di accesso nell’ultima ora. Riprova più tardi.',
      retryAfterSec: hourlyGuard.retryAfterSec,
    });
    return;
  }

  const status = getAuthStatus(ip);
  if (!status.configured) {
    res.status(409).json({ error: 'Accesso iniziale non ancora configurato.', needsSetup: true });
    return;
  }

  const check = verifyUserCredentials(username, password);
  if (!check.ok || !check.canonicalUser) {
    // Small jittered delay to slow down brute-force / timing probes
    const delayMs = 180 + crypto.randomInt(0, 140);
    await new Promise((resolve) => setTimeout(resolve, delayMs));

    const nextLockout = recordLoginFailure(ip, username, userAgent);
    if (nextLockout.blocked) {
      if (!nextLockout.isPermanent && nextLockout.remainingSeconds > 0) {
        res.setHeader('Retry-After', String(nextLockout.remainingSeconds));
      }
      res.status(423).json({
        error: formatLockoutMessage(nextLockout),
        lockout: nextLockout,
      });
      return;
    }

    res.status(401).json({
      error: `Nome utente o password non validi. ${
        nextLockout.attemptsRemaining === 1
          ? `Ultimo tentativo prima del blocco da ${nextLockout.nextLockDurationLabel}.`
          : `Tentativi residui: ${nextLockout.attemptsRemaining} prima del blocco da ${nextLockout.nextLockDurationLabel}.`
      }`,
      lockout: nextLockout,
    });
    return;
  }

  clearLoginFailures(ip, check.canonicalUser);
  const session = issueSessionToken(check.canonicalUser, ip, uaHash, check.role || 'demo');
  res.json({ ok: true, ...session });
});

app.post('/api/auth/setup', (req, res) => {
  const ip = getTrustedClientIp(req);
  const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  const uaHash = computeUserAgentHash(req);
  const username = typeof req.body?.username === 'string' ? req.body.username.slice(0, 128) : '';
  const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 256) : '';

  if (typeof req.body?.hp_field === 'string' && req.body.hp_field.trim().length > 0) {
    recordBotOrScannerHit({
      ip,
      category: 'bot_ua',
      reason: 'Bot rilevato tramite campo trappola sul setup iniziale',
      path: '/api/auth/setup',
      userAgent,
      durationMs: 24 * 60 * 60 * 1000,
      escalatePermanentThreshold: 2,
    });
    res.status(403).json({ error: 'Accesso automatizzato non consentito.' });
    return;
  }

  const currentLockout = checkLoginLockout(ip, username);
  if (currentLockout.blocked) {
    if (!currentLockout.isPermanent && currentLockout.remainingSeconds > 0) {
      res.setHeader('Retry-After', String(currentLockout.remainingSeconds));
    }
    res.status(423).json({ error: formatLockoutMessage(currentLockout), lockout: currentLockout });
    return;
  }

  const hourlyGuard = checkGlobalHourlyAuthLimit(ip, uaHash, '/api/auth/setup', userAgent);
  if (!hourlyGuard.allowed) {
    res.setHeader('Retry-After', String(hourlyGuard.retryAfterSec));
    res.status(429).json({
      error: hourlyGuard.reason || 'Troppi tentativi di accesso nell’ultima ora. Riprova più tardi.',
      retryAfterSec: hourlyGuard.retryAfterSec,
    });
    return;
  }

  const result = setupInitialCredentials(username, password);
  if (!result.ok) {
    if (result.status === 409) {
      recordLoginFailure(ip, username, userAgent);
    }
    res.status(result.status).json({ error: result.error });
    return;
  }

  clearLoginFailures(ip, result.username);
  const session = issueSessionToken(result.username, ip, uaHash, 'private');
  res.json({ ok: true, ...session });
});

app.post('/api/auth/emergency-unlock', (req, res) => {
  const ip = getTrustedClientIp(req);
  const now = Date.now();
  const guard = emergencyUnlockCooldownByIp.get(ip);
  if (guard && guard.blockedUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((guard.blockedUntil - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({ error: 'Troppi tentativi di sblocco errati. Riprova tra 1 ora.' });
    return;
  }

  const secret = typeof req.body?.secret === 'string' ? req.body.secret : '';
  const username = typeof req.body?.username === 'string' ? req.body.username : '';

  if (!verifyEmergencyUnlockSecret(ip, secret, username)) {
    const prevFailures = guard && guard.blockedUntil <= now ? guard.failures : 0;
    const nextFailures = prevFailures + 1;
    emergencyUnlockCooldownByIp.set(ip, {
      failures: nextFailures,
      blockedUntil: nextFailures >= 3 ? now + 60 * 60 * 1000 : 0,
    });
    res.status(403).json({ error: 'Chiave di sblocco emergenza non valida.' });
    return;
  }

  emergencyUnlockCooldownByIp.delete(ip);
  res.json({ ok: true, status: getAuthStatus(ip) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  const ip = getTrustedClientIp(req);
  const uaHash = computeUserAgentHash(req);
  if (token) {
    revokeSessionToken(token, ip, uaHash);
  }
  res.json({ ok: true });
});

// Enforce Bearer Authentication on all remaining /api/* endpoints
app.use('/api', (req, res, next) => {
  if (
    req.path === '/health' ||
    req.path === '/auth/status' ||
    req.path === '/auth/login' ||
    req.path === '/auth/setup' ||
    req.path === '/auth/emergency-unlock' ||
    req.path === '/auth/logout'
  ) {
    next();
    return;
  }
  const ip = getTrustedClientIp(req);
  const uaHash = computeUserAgentHash(req);
  const token = extractBearerToken(req);
  const session = verifySessionToken(token, ip, uaHash);
  if (!session) {
    res.status(401).json({ error: 'Autenticazione richiesta o sessione non valida. Effettua di nuovo il login.' });
    return;
  }
  const typedReq = req as express.Request & { authUser?: string; authRole?: 'private' | 'demo'; authJti?: string };
  typedReq.authUser = session.username;
  typedReq.authRole = session.role;
  typedReq.authJti = session.jti;
  next();
});

app.get('/api/auth/me', (req, res) => {
  const typedReq = req as express.Request & { authUser?: string; authRole?: 'private' | 'demo' };
  res.json({ ok: true, username: typedReq.authUser || '', role: typedReq.authRole || 'demo' });
});

// Dashboard stats & charts from real SQLite data
app.get('/api/dashboard', (_req, res) => {
  const rows = db.prepare('SELECT * FROM businesses').all() as Array<Record<string, unknown>>;
  const businesses = rows.map(mapBusinessRow);

  const msgCounts = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) as replies
       FROM outreach_messages
       WHERE channel != 'sales_call'`
    )
    .get() as { total: number; replies: number | null };

  let superSpecialAPlus = 0;
  let italySalesCallEligible = 0;
  let noWebsite = 0;
  let socialOnly = 0;
  let outdatedWebsites = 0;
  let technicalIssues = 0;
  let appOpportunities = 0;
  let analyzedCount = 0;
  let priorityLeads = 0;
  let verifiedContacts = 0;
  let totalOpportunities = 0;
  let pipelineMinEur = 0;
  let pipelineMaxEur = 0;

  const countryMap = new Map<string, number>();
  const sectorMap = new Map<string, number>();
  const presenceMap = new Map<string, number>();
  const priceTierMap = new Map<string, number>([
    ['< 600 €', 0],
    ['600–1.500 €', 0],
    ['1.500–3.000 €', 0],
    ['> 3.000 €', 0],
  ]);
  const leadTierMap = new Map<string, number>([
    ['96–100 Top Score', 0],
    ['90–95 Prioritari', 0],
    ['75–89 Molto interessanti', 0],
    ['60–74 Interessanti', 0],
    ['40–59 Secondari', 0],
    ['0–39 Bassa priorità', 0],
  ]);
  const trendMap = new Map<string, number>();
  const hourBizMap = new Map<string, { count: number; minMs: number; maxMs: number }>();

  for (const b of businesses) {
    const normCountry = (b.country || '').trim().toLowerCase();
    const isItaly = normCountry === 'italia' || normCountry === 'italy';
    const isEligible = !b.do_not_contact && b.crm_status !== 'Da non ricontattare';
    if (isItaly && b.lead_score > 95 && isEligible) superSpecialAPlus += 1;
    if (
      isItaly &&
      (b.presence_category === 'A' || b.lead_score > 95) &&
      isEligible
    ) {
      italySalesCallEligible += 1;
    }

    if (b.presence_category === 'A') noWebsite += 1;
    if (b.presence_category === 'B') socialOnly += 1;
    if (b.presence_category === 'D' || b.presence_category === 'F' || b.presence_category === 'G') outdatedWebsites += 1;
    if (b.presence_category === 'E') technicalIssues += 1;
    if (b.recommended_category === 'custom_app' || b.opportunities.some((o: string) => o.startsWith('APP/Software'))) {
      appOpportunities += 1;
    }
    if (b.last_analyzed_at) analyzedCount += 1;
    if (b.lead_score >= 75) priorityLeads += 1;
    if (b.email || b.phone || b.contact_form_url) verifiedContacts += 1;
    if (b.presence_category !== 'C' || (b.website_score !== null && b.website_score < 85)) {
      totalOpportunities += 1;
      pipelineMinEur += b.price_min_eur;
      pipelineMaxEur += b.price_max_eur;
    }

    const countryKey = b.country || 'Non specificato';
    countryMap.set(countryKey, (countryMap.get(countryKey) || 0) + 1);

    const sectorKey = b.category || b.sector || 'Altro';
    sectorMap.set(sectorKey, (sectorMap.get(sectorKey) || 0) + 1);

    presenceMap.set(b.presence_category, (presenceMap.get(b.presence_category) || 0) + 1);

    const avgPrice = (b.price_min_eur + b.price_max_eur) / 2;
    if (avgPrice < 600) priceTierMap.set('< 600 €', (priceTierMap.get('< 600 €') || 0) + 1);
    else if (avgPrice <= 1500) priceTierMap.set('600–1.500 €', (priceTierMap.get('600–1.500 €') || 0) + 1);
    else if (avgPrice <= 3000) priceTierMap.set('1.500–3.000 €', (priceTierMap.get('1.500–3.000 €') || 0) + 1);
    else priceTierMap.set('> 3.000 €', (priceTierMap.get('> 3.000 €') || 0) + 1);

    if (b.lead_score > 95) leadTierMap.set('96–100 Top Score', (leadTierMap.get('96–100 Top Score') || 0) + 1);
    else if (b.lead_score >= 90) leadTierMap.set('90–95 Prioritari', (leadTierMap.get('90–95 Prioritari') || 0) + 1);
    else if (b.lead_score >= 75) leadTierMap.set('75–89 Molto interessanti', (leadTierMap.get('75–89 Molto interessanti') || 0) + 1);
    else if (b.lead_score >= 60) leadTierMap.set('60–74 Interessanti', (leadTierMap.get('60–74 Interessanti') || 0) + 1);
    else if (b.lead_score >= 40) leadTierMap.set('40–59 Secondari', (leadTierMap.get('40–59 Secondari') || 0) + 1);
    else leadTierMap.set('0–39 Bassa priorità', (leadTierMap.get('0–39 Bassa priorità') || 0) + 1);

    const day = b.created_at.slice(0, 10);
    trendMap.set(day, (trendMap.get(day) || 0) + 1);

    const hr = b.created_at.slice(0, 13);
    const tsMs = Date.parse(b.created_at);
    const prevHr = hourBizMap.get(hr);
    if (!prevHr) {
      hourBizMap.set(hr, {
        count: 1,
        minMs: Number.isFinite(tsMs) ? tsMs : 0,
        maxMs: Number.isFinite(tsMs) ? tsMs : 0,
      });
    } else {
      prevHr.count += 1;
      if (Number.isFinite(tsMs)) {
        if (prevHr.minMs === 0 || tsMs < prevHr.minMs) prevHr.minMs = tsMs;
        if (tsMs > prevHr.maxMs) prevHr.maxMs = tsMs;
      }
    }
  }

  // Merge active search_jobs intervals per UTC hour to measure real acquisition time per hour
  const jobRows = db
    .prepare('SELECT created_at, updated_at FROM search_jobs')
    .all() as Array<{ created_at: string; updated_at: string }>;

  const hourJobIntervals = new Map<string, { intervals: Array<[number, number]>; jobsCount: number }>();
  for (const jr of jobRows) {
    const startMs = Date.parse(jr.created_at);
    const endMsRaw = Date.parse(jr.updated_at);
    if (!Number.isFinite(startMs)) continue;
    const endMs = Number.isFinite(endMsRaw) && endMsRaw >= startMs ? endMsRaw : startMs + 1000;

    let cursorMs = Math.floor(startMs / 3_600_000) * 3_600_000;
    const lastHrStart = Math.floor(endMs / 3_600_000) * 3_600_000;
    while (cursorMs <= lastHrStart) {
      const hrKey = new Date(cursorMs).toISOString().slice(0, 13);
      const hrEnd = cursorMs + 3_600_000;
      const segStart = Math.max(startMs, cursorMs);
      const segEnd = Math.min(endMs, hrEnd);
      if (segEnd > segStart) {
        let entry = hourJobIntervals.get(hrKey);
        if (!entry) {
          entry = { intervals: [], jobsCount: 0 };
          hourJobIntervals.set(hrKey, entry);
        }
        entry.intervals.push([segStart, segEnd]);
        entry.jobsCount += 1;
      }
      cursorMs += 3_600_000;
    }
  }

  const mergeIntervalsDurationSec = (intervals: Array<[number, number]>): number => {
    if (intervals.length === 0) return 0;
    const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
    let totalMs = 0;
    let curStart = sorted[0][0];
    let curEnd = sorted[0][1];
    for (let i = 1; i < sorted.length; i += 1) {
      const [s, e] = sorted[i];
      if (s <= curEnd) {
        curEnd = Math.max(curEnd, e);
      } else {
        totalMs += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    totalMs += curEnd - curStart;
    return Math.min(3600, Math.max(1, Math.round(totalMs / 1000)));
  };

  const dayDurationMap = new Map<string, number>();
  let totalActiveSecAll = 0;

  const allHourlyAcquisitionDetails = Array.from(hourBizMap.entries())
    .map(([hour, info]) => {
      const jobEntry = hourJobIntervals.get(hour);
      const jobDurationSec = jobEntry ? mergeIntervalsDurationSec(jobEntry.intervals) : 0;
      const bizSpanSec =
        info.maxMs > info.minMs ? Math.min(3600, Math.round((info.maxMs - info.minMs) / 1000)) : 0;
      const durationSec = Math.max(1, jobDurationSec || bizSpanSec || 1);

      totalActiveSecAll += durationSec;
      const dayKey = hour.slice(0, 10);
      dayDurationMap.set(dayKey, (dayDurationMap.get(dayKey) || 0) + durationSec);

      const effectiveMins = Math.max(1, durationSec / 60);
      const perMinute = Number((info.count / effectiveMins).toFixed(1));
      return {
        hour,
        count: info.count,
        durationSec,
        jobsCount: jobEntry?.jobsCount || 0,
        perMinute,
      };
    })
    .sort((a, b) => a.hour.localeCompare(b.hour));

  const activeHours = Math.max(1, allHourlyAcquisitionDetails.length);
  const activeDays = Math.max(1, trendMap.size);
  const activeMinutes = Math.max(1, Number((totalActiveSecAll / 60).toFixed(1)));

  const stats: DashboardStats = {
    totalBusinesses: businesses.length,
    superSpecialAPlus,
    italySalesCallEligible,
    noWebsite,
    socialOnly,
    outdatedWebsites,
    technicalIssues,
    appOpportunities,
    analyzedCount,
    priorityLeads,
    verifiedContacts,
    preparedMessages: msgCounts.total || 0,
    repliesReceived: msgCounts.replies || 0,
    totalOpportunities,
    pipelineMinEur,
    pipelineMaxEur,
    byCountry: Array.from(countryMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    bySector: Array.from(sectorMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    byPresence: (['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const).map((cat) => ({
      category: cat,
      label: `Cat. ${cat}`,
      count: presenceMap.get(cat) || 0,
    })),
    byPriceTier: Array.from(priceTierMap.entries()).map(([label, count]) => ({ label, count })),
    byLeadTier: Array.from(leadTierMap.entries()).map(([label, count]) => ({ label, count })),
    acquisitionTrend: Array.from(trendMap.entries())
      .map(([date, count]) => ({
        date,
        count,
        durationSec: dayDurationMap.get(date) || 0,
      }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14),
    hourlyAcquisitionDetails: allHourlyAcquisitionDetails.slice(-48),
    acquisitionRates: {
      perMinute: businesses.length > 0 ? Number((businesses.length / activeMinutes).toFixed(1)) : 0,
      perHour: businesses.length > 0 ? Math.round(businesses.length / activeHours) : 0,
      perDay: businesses.length > 0 ? Math.round(businesses.length / activeDays) : 0,
      activeMinutes: Math.round(activeMinutes),
      activeHours: allHourlyAcquisitionDetails.length,
      activeDays: trendMap.size,
    },
  };

  res.json(stats);
});

// Businesses list & filters
app.get('/api/businesses', (req, res) => {
  const q = sanitizeText(req.query.q, 120).toLowerCase();
  const country = sanitizeText(req.query.country, 80);
  const category = sanitizeText(req.query.category, 80);
  const presence = sanitizeText(req.query.presence, 16);
  const crmStatus = sanitizeText(req.query.crm_status, 60);
  const minLeadScore = Number(req.query.min_lead_score) || 0;
  const sortBy = String(req.query.sort || 'lead_score');

  const conditions: string[] = ['1=1'];
  const params: unknown[] = [];

  if (q) {
    conditions.push('(LOWER(name) LIKE ? OR LOWER(city) LIKE ? OR LOWER(domain) LIKE ? OR LOWER(category) LIKE ? OR LOWER(email) LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }
  if (country && country !== 'all') {
    conditions.push('country = ?');
    params.push(country);
  }
  if (category && category !== 'all') {
    conditions.push('category = ?');
    params.push(category);
  }
  if (presence === 'A_PLUS') {
    conditions.push("lead_score > 95 AND LOWER(TRIM(country)) IN ('italia', 'italy') AND do_not_contact = 0 AND crm_status != 'Da non ricontattare'");
  } else if (presence && presence !== 'all') {
    conditions.push('presence_category = ?');
    params.push(presence);
  }
  if (crmStatus && crmStatus !== 'all') {
    conditions.push('crm_status = ?');
    params.push(crmStatus);
  }
  if (minLeadScore > 0) {
    conditions.push('lead_score >= ?');
    params.push(minLeadScore);
  }

  let orderClause = 'lead_score DESC, updated_at DESC';
  if (sortBy === 'website_score_asc') orderClause = 'COALESCE(website_score, -1) ASC, lead_score DESC';
  else if (sortBy === 'price_desc') orderClause = 'price_max_eur DESC';
  else if (sortBy === 'recent') orderClause = 'created_at DESC';
  else if (sortBy === 'name') orderClause = 'name ASC';

  const sql = `SELECT * FROM businesses WHERE ${conditions.join(' AND ')} ORDER BY ${orderClause} LIMIT 1200`;
  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  res.json({ businesses: rows.map(mapBusinessRow) });
});

app.get('/api/businesses/export-csv', (_req, res) => {
  const csv = buildSafeBusinessesCsv();
  const dateStr = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="leadatlas-lead-${dateStr}.csv"`);
  res.send(csv);
});

// Add manual business and optionally analyze immediately
app.post('/api/businesses', async (req, res) => {
  const name = sanitizeText(req.body?.name, 160);
  const city = sanitizeText(req.body?.city, 80);
  const country = sanitizeText(req.body?.country || 'Italia', 80);
  const category = sanitizeText(req.body?.category || 'Imprese di servizi', 80);
  const address = sanitizeText(req.body?.address || '', 200);
  const websiteUrl = sanitizeText(req.body?.website_url || '', 300);
  const email = sanitizeText(req.body?.email || '', 160);
  const phone = sanitizeText(req.body?.phone || '', 60);

  if (!name || !city) {
    res.status(400).json({ error: 'Nome azienda e città sono obbligatori' });
    return;
  }

  const id = crypto.randomUUID();
  const dedupKey = `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}::${city.toLowerCase()}::${id.slice(0, 6)}`;
  const now = new Date().toISOString();
  const initialPresence: PresenceCategory = websiteUrl ? 'H' : 'A';

  const opp = evaluateOpportunityAndPricing({
    name,
    category,
    sector: category,
    country,
    city,
    presenceCategory: initialPresence,
    websiteScore: null,
    breakdown: null,
    issues: websiteUrl ? [] : ['Nessun sito web indicato all\'inserimento'],
  });

  const leadBd = computeLeadScore({
    presenceCategory: initialPresence,
    websiteScore: null,
    websiteUrl,
    sector: category,
    email,
    phone,
    facebookUrl: '',
    instagramUrl: '',
    contactFormUrl: '',
    priceMaxEur: opp.priceMaxEur,
    address,
    city,
    country,
    appNeeded: opp.appOpportunity?.needed,
  });

  db.prepare(
    `INSERT INTO businesses (
      id, dedup_key, name, category, sector, country, city, address, source, website_url, domain,
      presence_category, issues_json, opportunities_json, recommended_service, recommended_category,
      price_min_eur, price_max_eur, estimated_timeline, lead_score, lead_score_breakdown_json,
      email, phone, crm_status, ai_summary, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Inserimento manuale', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Nuovo lead', ?, ?, ?)`
  ).run(
    id,
    dedupKey,
    name,
    category,
    category,
    country,
    city,
    address,
    websiteUrl,
    normalizeDomain(websiteUrl),
    initialPresence,
    JSON.stringify(websiteUrl ? [] : ['Nessun sito web inserito']),
    JSON.stringify(opp.suggestedFeatures),
    opp.recommendedService,
    opp.recommendedCategory,
    opp.priceMinEur,
    opp.priceMaxEur,
    opp.timeline,
    leadBd.total,
    JSON.stringify(leadBd),
    email,
    phone,
    opp.rationale,
    now,
    now
  );

  if (websiteUrl) {
    await runSingleBusinessAudit(id, websiteUrl);
  }

  logOperation('MANUAL_ADD', `Azienda aggiunta manualmente: ${name} (${city})`, id);
  const created = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({ business: mapBusinessRow(created) });
});

app.post('/api/businesses/:id/analyze', async (req, res) => {
  const id = sanitizeText(req.params.id, 64);
  const overrideUrl = typeof req.body?.website_url === 'string' ? req.body.website_url : undefined;
  const ok = await runSingleBusinessAudit(id, overrideUrl);
  if (!ok) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }
  const updated = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Record<string, unknown>;
  res.json({ business: mapBusinessRow(updated) });
});

app.post('/api/businesses/:id/find-website-ddg', async (req, res) => {
  const id = sanitizeText(req.params.id, 64);
  const result = await findWebsiteForSingleBusinessWithDdg(id);
  if (!result.ok) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }
  const updated = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Record<string, unknown>;
  res.json({
    ok: true,
    action: result.action,
    url: result.url,
    method: result.method,
    regeneratedEmails: result.regeneratedEmails || 0,
    business: mapBusinessRow(updated),
  });
});

app.post('/api/businesses/batch-analyze', async (req, res) => {
  const limit = Math.min(15, Math.max(1, Number(req.body?.limit) || 10));
  const pending = db
    .prepare("SELECT id FROM businesses WHERE (last_analyzed_at = '' OR presence_category = 'H') AND website_url != '' LIMIT ?")
    .all(limit) as Array<{ id: string }>;

  let analyzed = 0;
  for (const row of pending) {
    await runSingleBusinessAudit(row.id);
    analyzed += 1;
  }
  res.json({ analyzed });
});

app.post('/api/businesses/:id/verify-contacts', async (req, res) => {
  const id = sanitizeText(req.params.id, 64);
  const result = await verifyAndCleanSingleBusinessContacts(id);
  if (result.action === 'not_found') {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }
  const updated =
    result.action !== 'deleted'
      ? (db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Record<string, unknown> | undefined)
      : undefined;
  res.json({
    ...result,
    business: updated ? mapBusinessRow(updated) : undefined,
  });
});

app.patch('/api/businesses/:id', (req, res) => {
  const id = sanitizeText(req.params.id, 64);
  const existing = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }

  const updates: string[] = [];
  const params: unknown[] = [];

  if (typeof req.body?.crm_status === 'string' && (CRM_STATUSES as readonly string[]).includes(req.body.crm_status)) {
    const newStatus = req.body.crm_status as CRMStatus;
    updates.push('crm_status = ?');
    params.push(newStatus);
    if (newStatus === 'Da non ricontattare') {
      updates.push('do_not_contact = 1');
    }
  }
  if (typeof req.body?.do_not_contact === 'boolean') {
    updates.push('do_not_contact = ?');
    params.push(req.body.do_not_contact ? 1 : 0);
    if (req.body.do_not_contact) {
      updates.push("crm_status = 'Da non ricontattare'");
    }
  }
  if (typeof req.body?.notes === 'string') {
    updates.push('notes = ?');
    params.push(sanitizeText(req.body.notes, 2000));
  }
  if (typeof req.body?.email === 'string') {
    updates.push('email = ?');
    params.push(sanitizeText(req.body.email, 160));
  }
  if (typeof req.body?.phone === 'string') {
    updates.push('phone = ?');
    params.push(sanitizeText(req.body.phone, 60));
  }
  if (typeof req.body?.website_url === 'string') {
    const url = sanitizeText(req.body.website_url, 300);
    updates.push('website_url = ?', 'domain = ?');
    params.push(url, normalizeDomain(url));
  }
  if (typeof req.body?.lead_score === 'number' && req.body.lead_score >= 0 && req.body.lead_score <= 100) {
    const score = Math.round(req.body.lead_score);
    updates.push('lead_score = ?');
    params.push(score);
    let nextBd: Record<string, unknown> = {
      webGap: 0,
      contactability: 0,
      sectorFit: 0,
      projectValue: 0,
      total: score,
      tier: score > 95 ? 'Super Speciale A+ (>95)' : 'Modificato manualmente',
      manualOverride: true,
    };
    try {
      const rawBd = String(existing.lead_score_breakdown_json || '').trim();
      if (rawBd) {
        nextBd = { ...(JSON.parse(rawBd) as Record<string, unknown>), total: score, manualOverride: true };
      }
    } catch {
      // keep fallback breakdown object
    }
    updates.push('lead_score_breakdown_json = ?');
    params.push(JSON.stringify(nextBd));
  }

  if (updates.length === 0) {
    res.json({ business: mapBusinessRow(existing) });
    return;
  }

  updates.push('updated_at = ?');
  params.push(new Date().toISOString(), id);

  db.prepare(`UPDATE businesses SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  logOperation('CRM_UPDATE', `Scheda aggiornata per ${existing.name}`, id);

  const updated = db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Record<string, unknown>;
  res.json({ business: mapBusinessRow(updated) });
});

app.delete('/api/businesses/:id', (req, res) => {
  const id = sanitizeText(req.params.id, 64);
  const existing = db.prepare('SELECT name FROM businesses WHERE id = ?').get(id) as { name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }
  archiveAndDeleteBusiness(id, {
    source: 'manual',
    reason: 'Eliminata manualmente dall\'utente',
  });
  logOperation('GDPR_DELETE', `Azienda spostata nella Lista Eliminate: ${existing.name}`, id);
  res.json({ ok: true });
});

// Separate archive list of deleted businesses (from automatic contact cleanup & manual deletions)
app.get('/api/deleted-businesses', (req, res) => {
  const q = sanitizeText(req.query.q || '', 120);
  const source = sanitizeText(req.query.source || 'all', 32);
  const limit = Number(req.query.limit) || 500;
  res.json(listDeletedBusinesses({ q, source, limit }));
});

app.post('/api/deleted-businesses/restore', (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = rawIds.map((v: unknown) => sanitizeText(v, 64)).filter(Boolean);
  if (ids.length === 0) {
    res.status(400).json({ error: 'Seleziona almeno un\'azienda da ripristinare' });
    return;
  }
  const result = restoreDeletedBusinesses(ids);
  res.json({ ok: true, ...result });
});

app.post('/api/deleted-businesses/purge', (req, res) => {
  const all = req.body?.all === true;
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = rawIds.map((v: unknown) => sanitizeText(v, 64)).filter(Boolean);
  if (!all && ids.length === 0) {
    res.status(400).json({ error: 'Specifica le aziende da eliminare definitivamente o all: true' });
    return;
  }
  const deletedCount = purgeDeletedBusinesses({ ids, all });
  res.json({ ok: true, deletedCount });
});

app.get('/api/deleted-businesses/export-csv', (_req, res) => {
  const csv = buildSafeDeletedBusinessesCsv();
  const dateStamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="leadatlas_aziende_eliminate_${dateStamp}.csv"`);
  res.send(csv);
});

// Search presets & automated OSM queue
app.get('/api/search/presets', (_req, res) => {
  const presets = Object.entries(CATEGORY_PRESETS).map(([key, val]) => ({
    key,
    label: val.label,
  }));
  res.json({ presets });
});

app.get('/api/search/servers', (_req, res) => {
  res.json({ servers: getAvailableDiscoveryServers() });
});

app.get('/api/search/jobs', (_req, res) => {
  const rawJobs = db.prepare('SELECT * FROM search_jobs ORDER BY created_at DESC LIMIT 30').all() as Array<
    Record<string, unknown>
  >;
  const jobs = rawJobs.map((j) => {
    let parsedLog = [];
    try {
      parsedLog = JSON.parse(String(j.sources_log_json || '[]'));
    } catch {
      parsedLog = [];
    }
    return {
      ...j,
      sources_log: parsedLog,
    };
  });
  res.json({ jobs });
});

app.post('/api/search/start', async (req, res) => {
  const country = sanitizeText(req.body?.country || 'Italia', 80);
  const region = sanitizeText(req.body?.region || '', 80);
  const city = sanitizeText(req.body?.city || '', 80);
  const postalCode = sanitizeText(req.body?.postalCode || '', 20);
  const categoryKey = sanitizeText(req.body?.categoryKey || 'ristoranti', 60);
  const customSector = sanitizeText(req.body?.customSector || '', 80);
  const targetCount = Number(req.body?.targetCount) || 25;
  const priorityMode = sanitizeText(req.body?.priorityMode || 'no_website_or_outdated', 60);
  const autoAnalyze = req.body?.autoAnalyze !== false;
  const verifyBeforeSave = req.body?.verifyBeforeSave === true;
  const auditMode = req.body?.auditMode === 'immediate' || verifyBeforeSave ? 'immediate' : 'queued';
  const enabledServers = Array.isArray(req.body?.enabledServers)
    ? req.body.enabledServers.map((s: unknown) => sanitizeText(s, 40)).filter(Boolean)
    : undefined;
  const websiteFilter =
    req.body?.websiteFilter === 'with_website' || req.body?.websiteFilter === 'without_website'
      ? req.body.websiteFilter
      : 'all';

  if (!city) {
    res.status(400).json({ error: 'Inserisci una città o area geografica valida' });
    return;
  }

  const result = await runAutomatedSearchJob({
    country,
    region,
    city,
    postalCode,
    categoryKey,
    customSector,
    targetCount,
    priorityMode,
    autoAnalyze,
    auditMode,
    verifyBeforeSave,
    enabledServers,
    websiteFilter,
  });

  res.status(202).json(result);
});

app.post('/api/search/start-batch', async (req, res) => {
  const country = sanitizeText(req.body?.country || 'Italia', 80);
  const region = sanitizeText(req.body?.region || '', 80);
  const postalCode = sanitizeText(req.body?.postalCode || '', 20);
  const customSector = sanitizeText(req.body?.customSector || '', 80);
  const targetCount = Number(req.body?.targetCount) || 50;
  const priorityMode = sanitizeText(req.body?.priorityMode || 'no_website_or_outdated', 60);
  const autoAnalyze = req.body?.autoAnalyze !== false;
  const verifyBeforeSave = req.body?.verifyBeforeSave === true;
  const auditMode = req.body?.auditMode === 'immediate' || verifyBeforeSave ? 'immediate' : 'queued';
  const enabledServers = Array.isArray(req.body?.enabledServers)
    ? req.body.enabledServers.map((s: unknown) => sanitizeText(s, 40)).filter(Boolean)
    : undefined;
  const websiteFilter =
    req.body?.websiteFilter === 'with_website' || req.body?.websiteFilter === 'without_website'
      ? req.body.websiteFilter
      : 'all';

  const rawCities: string[] = Array.isArray(req.body?.cities)
    ? req.body.cities.map((c: unknown) => sanitizeText(c, 80)).filter(Boolean)
    : String(req.body?.city || '')
        .split(/[,;\n]+/)
        .map((c) => sanitizeText(c, 80))
        .filter(Boolean);

  const uniqueCities = Array.from(new Set(rawCities));
  if (uniqueCities.length === 0) {
    res.status(400).json({ error: 'Inserisci almeno una città valida' });
    return;
  }

  const rawCategories: string[] =
    Array.isArray(req.body?.categoryKeys) && req.body.categoryKeys.length > 0
      ? req.body.categoryKeys.map((k: unknown) => sanitizeText(k, 60)).filter(Boolean)
      : [sanitizeText(req.body?.categoryKey || 'ristoranti', 60)];
  const uniqueCategories = Array.from(new Set(rawCategories));

  const pairs: Array<{ city: string; categoryKey: string }> = [];
  for (const cityName of uniqueCities) {
    for (const catKey of uniqueCategories) {
      pairs.push({ city: cityName, categoryKey: catKey });
      if (pairs.length >= 15) break;
    }
    if (pairs.length >= 15) break;
  }

  const started = await Promise.all(
    pairs.map((pair) =>
      runAutomatedSearchJob({
        country,
        region,
        city: pair.city,
        postalCode,
        categoryKey: pair.categoryKey,
        customSector,
        targetCount,
        priorityMode,
        autoAnalyze,
        auditMode,
        verifyBeforeSave,
        enabledServers,
        websiteFilter,
      })
    )
  );

  res.status(202).json({
    jobIds: started.map((s) => s.jobId),
    count: started.length,
  });
});

app.post('/api/search/:id/pause', (req, res) => {
  pauseSearchJob(sanitizeText(req.params.id, 64));
  res.json({ ok: true });
});

app.post('/api/search/:id/resume', (req, res) => {
  resumeSearchJob(sanitizeText(req.params.id, 64));
  res.json({ ok: true });
});

app.post('/api/search/:id/stop', (req, res) => {
  stopSearchJob(sanitizeText(req.params.id, 64));
  res.json({ ok: true });
});

// Background Website Audit Queue
app.get('/api/audit-queue/status', (_req, res) => {
  res.json(getAuditQueueStatus());
});

app.post('/api/audit-queue/start', (_req, res) => {
  res.json(startBackgroundAuditQueue());
});

app.post('/api/audit-queue/pause', (_req, res) => {
  res.json(pauseBackgroundAuditQueue());
});

app.post('/api/audit-queue/resume', (_req, res) => {
  res.json(resumeBackgroundAuditQueue());
});

app.post('/api/audit-queue/stop', (_req, res) => {
  res.json(stopBackgroundAuditQueue());
});

// Contact Validation (Email DNS MX + Phone) & Uncontactable Cleanup Queue
app.get('/api/contact-cleanup/status', (_req, res) => {
  res.json(getContactCleanupStatus());
});

app.post('/api/contact-cleanup/start', (req, res) => {
  const recheckAll = req.body?.recheckAll === true;
  res.json(startContactCleanupQueue({ recheckAll }));
});

app.post('/api/contact-cleanup/pause', (_req, res) => {
  res.json(pauseContactCleanupQueue());
});

app.post('/api/contact-cleanup/resume', (_req, res) => {
  res.json(resumeContactCleanupQueue());
});

app.post('/api/contact-cleanup/stop', (_req, res) => {
  res.json(stopContactCleanupQueue());
});

// Global Continuous Autopilot Discovery (0 EUR)
app.get('/api/autopilot/status', (_req, res) => {
  res.json(getAutopilotStatus());
});

function requirePrivateAutopilotRole(req: express.Request, res: express.Response): boolean {
  const authRole = (req as express.Request & { authRole?: 'private' | 'demo' }).authRole;
  if (authRole !== 'private') {
    res.status(403).json({
      error: 'Autopilot disattivato in modalità demo. Accedi alla sezione privata per attivarlo.',
      status: getAutopilotStatus(),
    });
    return false;
  }
  return true;
}

app.post('/api/autopilot/start', (req, res) => {
  if (!requirePrivateAutopilotRole(req, res)) return;
  if (
    (req.body?.targetScope && typeof req.body.targetScope === 'object') ||
    typeof req.body?.parallelWorkers === 'number'
  ) {
    const cfg = setAutopilotTargetScope({
      ...(req.body?.targetScope || {}),
      ...(typeof req.body?.parallelWorkers === 'number'
        ? { parallelWorkers: req.body.parallelWorkers }
        : {}),
    });
    if (!cfg.ok) {
      res.status(400).json({ error: cfg.error });
      return;
    }
  }
  res.json(startAutopilot());
});

app.post('/api/autopilot/config', (req, res) => {
  if (!requirePrivateAutopilotRole(req, res)) return;
  const cfg = setAutopilotTargetScope(req.body || {});
  if (!cfg.ok) {
    res.status(400).json({ error: cfg.error, status: getAutopilotStatus() });
    return;
  }
  res.json(getAutopilotStatus());
});

app.post('/api/autopilot/stop', (req, res) => {
  if (!requirePrivateAutopilotRole(req, res)) return;
  res.json(stopAutopilot());
});

app.post('/api/autopilot/skip', (req, res) => {
  if (!requirePrivateAutopilotRole(req, res)) return;
  res.json(skipAutopilotStep());
});

app.get('/api/missing-websites-sweep/status', (_req, res) => {
  res.json(getMissingWebsiteSweepStatus());
});

app.post('/api/missing-websites-sweep/start', (req, res) => {
  const recheckAll = Boolean(req.body?.recheckAll);
  const scope = req.body?.scope === 'without_website' ? 'without_website' : 'all';
  res.json(startMissingWebsiteSweepQueue({ recheckAll, scope }));
});

app.post('/api/missing-websites-sweep/pause', (_req, res) => {
  res.json(pauseMissingWebsiteSweepQueue());
});

app.post('/api/missing-websites-sweep/resume', (_req, res) => {
  res.json(resumeMissingWebsiteSweepQueue());
});

app.post('/api/missing-websites-sweep/stop', (_req, res) => {
  res.json(stopMissingWebsiteSweepQueue());
});

app.post('/api/businesses/verify-missing-websites', async (req, res) => {
  if (req.body?.mode === 'all' || req.body?.recheckAll) {
    res.json(startMissingWebsiteSweepQueue({ recheckAll: Boolean(req.body?.recheckAll) }));
    return;
  }
  const limit = Math.max(1, Math.min(40, Number(req.body?.limit) || 15));
  const result = await verifyMissingWebsitesBatch(limit);
  res.json(result);
});

app.post('/api/businesses/recalculate-scores', (req, res) => {
  const includeManual = Boolean(req.body?.includeManual);
  const summary = recalculateAllLeadScores({
    respectManualOverrides: !includeManual,
    logResult: true,
  });
  res.json({ ok: true, ...summary });
});

function parseCountryListInput(rawCountries: unknown, rawCountry?: unknown): string[] {
  const rawList: string[] = [];
  if (Array.isArray(rawCountries)) {
    for (const item of rawCountries) {
      const clean = sanitizeText(item, 80);
      if (clean) rawList.push(clean);
    }
  } else if (typeof rawCountries === 'string' && rawCountries.trim()) {
    for (const part of rawCountries.split(',')) {
      const clean = sanitizeText(part, 80);
      if (clean) rawList.push(clean);
    }
  }
  const single = sanitizeText(rawCountry, 80);
  if (single) rawList.push(single);

  const canonical = rawList.map((v) => canonicalizeCountry(v)).filter(Boolean);
  return Array.from(new Set(canonical)).slice(0, 50);
}

function parseIdListInput(rawIds: unknown, maxCount = 200): string[] {
  const rawList: string[] = [];
  if (Array.isArray(rawIds)) {
    for (const item of rawIds) {
      const clean = sanitizeText(item, 64);
      if (clean) rawList.push(clean);
    }
  } else if (typeof rawIds === 'string' && rawIds.trim()) {
    for (const part of rawIds.split(',')) {
      const clean = sanitizeText(part, 64);
      if (clean) rawList.push(clean);
    }
  }
  return Array.from(new Set(rawList)).slice(0, maxCount);
}

// Outreach Messages, Auto-Draft Background Queue, Italian Sales Calls, Bulk Approval/SMTP & CSV Export
app.get('/api/outreach', (req, res) => {
  const statusFilter = sanitizeText(req.query.status, 30);
  const limit = Math.max(50, Math.min(1000, Number(req.query.limit) || 400));
  const selectedCountries = parseCountryListInput(req.query.countries, req.query.country);
  const searchQuery = sanitizeText(req.query.q, 120).toLowerCase();

  const statusWhere =
    statusFilter === 'pending_approval'
      ? "AND m.status IN ('draft', 'pending_approval')"
      : statusFilter === 'approved'
        ? "AND m.status = 'approved'"
        : statusFilter === 'queued_or_sent'
          ? "AND m.status IN ('queued', 'sent', 'replied')"
          : statusFilter === 'error'
            ? "AND m.status = 'error'"
            : '';

  const filterClauses: string[] = [];
  const filterParams: unknown[] = [];

  if (selectedCountries.length > 0) {
    const countryCond = buildCountrySqlCondition('b.country', selectedCountries);
    if (countryCond.sql) {
      filterClauses.push(countryCond.sql);
      filterParams.push(...countryCond.params);
    }
  }

  if (searchQuery) {
    const like = `%${searchQuery}%`;
    filterClauses.push(
      '(LOWER(b.name) LIKE ? OR LOWER(b.city) LIKE ? OR LOWER(b.email) LIKE ? OR LOWER(b.phone) LIKE ? OR LOWER(m.subject) LIKE ? OR LOWER(b.country) LIKE ?)'
    );
    filterParams.push(like, like, like, like, like, like);
  }

  const sharedFilterWhere = filterClauses.length > 0 ? `AND ${filterClauses.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `SELECT m.*,
              b.name as business_name,
              b.city as business_city,
              b.country as business_country,
              b.email as business_email,
              b.phone as business_phone,
              b.lead_score as business_lead_score,
              b.presence_category as business_presence_category,
              b.owner_name as business_owner_name,
              b.do_not_contact
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel != 'sales_call' ${statusWhere} ${sharedFilterWhere}
       ORDER BY
         CASE
           WHEN m.status = 'approved' THEN 0
           WHEN b.lead_score > 95 THEN 1
           WHEN b.presence_category = 'A' THEN 2
           ELSE 3
         END ASC,
         b.lead_score DESC,
         m.created_at DESC
       LIMIT ?`
    )
    .all(...filterParams, limit);

  const counts = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN m.status IN ('draft', 'pending_approval') THEN 1 ELSE 0 END) as pending_approval,
         SUM(CASE WHEN m.status = 'approved' THEN 1 ELSE 0 END) as approved,
         SUM(CASE WHEN m.status IN ('queued', 'sent', 'replied') THEN 1 ELSE 0 END) as queued_or_sent,
         SUM(CASE WHEN m.status = 'error' THEN 1 ELSE 0 END) as error
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel != 'sales_call' ${sharedFilterWhere}`
    )
    .get(...filterParams) as {
    total: number;
    pending_approval: number | null;
    approved: number | null;
    queued_or_sent: number | null;
    error: number | null;
  };

  const rawCountryRows = db
    .prepare(
      `SELECT TRIM(b.country) as value, COUNT(*) as count
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel != 'sales_call'
         AND b.do_not_contact = 0
         AND b.crm_status != 'Da non ricontattare'
         AND TRIM(b.country) != ''
       GROUP BY TRIM(b.country)
       ORDER BY count DESC`
    )
    .all() as Array<{ value: string; count: number }>;

  res.json({
    messages: rows,
    counts: {
      total: counts.total || 0,
      pending_approval: counts.pending_approval || 0,
      approved: counts.approved || 0,
      queued_or_sent: counts.queued_or_sent || 0,
      error: counts.error || 0,
    },
    availableCountries: groupAvailableCountries(rawCountryRows),
  });
});

app.get('/api/outreach/search-leads', (req, res) => {
  const searchQuery = sanitizeText(req.query.q, 120).toLowerCase();
  const selectedCountries = parseCountryListInput(req.query.countries, req.query.country);
  const onlyWithEmail = req.query.only_with_email === 'true';
  const limit = Math.max(5, Math.min(60, Number(req.query.limit) || 30));

  const clauses: string[] = [
    'b.do_not_contact = 0',
    "b.crm_status != 'Da non ricontattare'",
  ];
  const params: unknown[] = [];

  if (onlyWithEmail) {
    clauses.push("TRIM(b.email) != '' AND b.email LIKE '%@%.%'");
  }

  if (selectedCountries.length > 0) {
    const countryCond = buildCountrySqlCondition('b.country', selectedCountries);
    if (countryCond.sql) {
      clauses.push(countryCond.sql);
      params.push(...countryCond.params);
    }
  }

  if (searchQuery) {
    const like = `%${searchQuery}%`;
    clauses.push(
      '(LOWER(b.name) LIKE ? OR LOWER(b.city) LIKE ? OR LOWER(b.email) LIKE ? OR LOWER(b.phone) LIKE ? OR LOWER(b.category) LIKE ? OR LOWER(b.country) LIKE ?)'
    );
    params.push(like, like, like, like, like, like);
  }

  const exactOrderParams = searchQuery ? [searchQuery, `${searchQuery}%`, `${searchQuery}%`] : [];
  const orderSql = searchQuery
    ? `CASE
         WHEN LOWER(b.name) = ? THEN 0
         WHEN LOWER(b.name) LIKE ? THEN 1
         WHEN LOWER(b.city) LIKE ? THEN 2
         ELSE 3
       END ASC,`
    : '';

  const rows = db
    .prepare(
      `SELECT
         b.id,
         b.name,
         b.city,
         b.country,
         b.email,
         b.phone,
         b.category,
         b.presence_category,
         b.lead_score,
         (
           SELECT m.id FROM outreach_messages m
           WHERE m.business_id = b.id AND m.channel != 'sales_call'
           ORDER BY m.created_at DESC
           LIMIT 1
         ) as message_id,
         (
           SELECT m.status FROM outreach_messages m
           WHERE m.business_id = b.id AND m.channel != 'sales_call'
           ORDER BY m.created_at DESC
           LIMIT 1
         ) as message_status
       FROM businesses b
       WHERE ${clauses.join(' AND ')}
       ORDER BY
         ${orderSql}
         CASE WHEN TRIM(b.email) != '' AND b.email LIKE '%@%.%' THEN 0 ELSE 1 END ASC,
         CASE WHEN message_id IS NOT NULL THEN 0 ELSE 1 END ASC,
         b.lead_score DESC,
         b.name ASC
       LIMIT ?`
    )
    .all(...params, ...exactOrderParams, limit) as Array<Record<string, unknown>>;

  const leads = rows.map((r) => {
    const rawCountry = String(r.country || '').trim();
    const canonicalCountry = canonicalizeCountry(rawCountry);
    return {
      id: String(r.id),
      name: String(r.name || ''),
      city: String(r.city || ''),
      country: canonicalCountry || rawCountry,
      country_code: getCountryShortCode(canonicalCountry || rawCountry),
      email: String(r.email || '').trim(),
      phone: String(r.phone || '').trim(),
      category: String(r.category || '').trim(),
      presence_category: String(r.presence_category || ''),
      lead_score: Number(r.lead_score || 0),
      message_id: r.message_id ? String(r.message_id) : undefined,
      message_status: r.message_status ? String(r.message_status) : undefined,
    };
  });

  res.json({ leads });
});

app.get('/api/outreach/auto-draft/status', (_req, res) => {
  res.json(getAutoDraftQueueStatus());
});

app.post('/api/outreach/auto-draft/start', (req, res) => {
  const validLangs: OutreachLanguageOption[] = ['auto', 'it', 'en', 'fr', 'de', 'es', 'pt'];
  const language: OutreachLanguageOption = validLangs.includes(req.body?.language) ? req.body.language : 'auto';
  const priceMode: OutreachPriceMode = ['auto', 'include', 'omit'].includes(req.body?.price_mode) ? req.body.price_mode : 'auto';
  res.json(startAutoDraftQueue({ language, priceMode }));
});

app.post('/api/outreach/auto-draft/pause', (_req, res) => {
  res.json(pauseAutoDraftQueue());
});

app.post('/api/outreach/auto-draft/resume', (_req, res) => {
  res.json(resumeAutoDraftQueue());
});

app.post('/api/outreach/auto-draft/stop', (_req, res) => {
  res.json(stopAutoDraftQueue());
});

type FailedSalesOutcome = 'declined' | 'no_answer' | 'do_not_contact';

const FAILED_SALES_OUTCOME_LABELS: Record<FailedSalesOutcome, string> = {
  declined: 'Non interessato',
  no_answer: 'Non risponde',
  do_not_contact: 'Bloccato GDPR / Da non ricontattare',
};

function resolveSalesCallOutcomeFromRows(
  biz: { crm_status: string; do_not_contact?: boolean | number },
  call?: Record<string, unknown>
): SalesCallOutcome {
  const rawNotes = String(call?.reply_notes || '');
  const callStatus = call ? String(call.status || '') : '';
  const lastCallAt = call ? String(call.sent_at || '') : '';
  const outcomeMatch = rawNotes.match(/^\[(called|no_answer|callback|interested|declined|do_not_contact)\]/);
  if (outcomeMatch) {
    return outcomeMatch[1] as SalesCallOutcome;
  }
  if (biz.crm_status === 'Interessato' || biz.crm_status === 'Ha risposto') {
    return 'interested';
  }
  if (biz.crm_status === 'Non interessato') {
    return 'declined';
  }
  if (biz.crm_status === 'Da non ricontattare' || Boolean(biz.do_not_contact)) {
    return 'do_not_contact';
  }
  if (lastCallAt || callStatus === 'sent' || callStatus === 'replied') {
    return 'called';
  }
  return 'pending';
}

function getLatestItalySalesCallsMap(): Map<string, Record<string, unknown>> {
  const callRows = db
    .prepare(
      `SELECT m.*
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel = 'sales_call'
         AND LOWER(TRIM(b.country)) IN ('italia', 'italy')
       ORDER BY COALESCE(NULLIF(m.sent_at, ''), m.created_at) DESC, m.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const latestCallByBiz = new Map<string, Record<string, unknown>>();
  for (const cr of callRows) {
    const bizId = String(cr.business_id);
    if (!latestCallByBiz.has(bizId)) {
      latestCallByBiz.set(bizId, cr);
    }
  }
  return latestCallByBiz;
}

function getFailedSalesCallLeads(latestCallByBiz: Map<string, Record<string, unknown>>) {
  const bizRows = db
    .prepare(
      `SELECT id, name, crm_status, do_not_contact
       FROM businesses
       WHERE LOWER(TRIM(country)) IN ('italia', 'italy')
         AND (presence_category = 'A' OR lead_score > 95)
         AND COALESCE(sales_dismissed_at, '') = ''`
    )
    .all() as Array<{ id: string; name: string; crm_status: string; do_not_contact: number }>;

  const failedItems: Array<{ id: string; name: string; crm_status: string; outcome: FailedSalesOutcome }> = [];
  let declinedCount = 0;
  let noAnswerCount = 0;
  let doNotContactCount = 0;

  for (const b of bizRows) {
    const outcome = resolveSalesCallOutcomeFromRows(b, latestCallByBiz.get(b.id));
    if (outcome === 'declined') {
      declinedCount += 1;
      failedItems.push({ id: b.id, name: b.name, crm_status: b.crm_status, outcome });
    } else if (outcome === 'no_answer') {
      noAnswerCount += 1;
      failedItems.push({ id: b.id, name: b.name, crm_status: b.crm_status, outcome });
    } else if (outcome === 'do_not_contact') {
      doNotContactCount += 1;
      failedItems.push({ id: b.id, name: b.name, crm_status: b.crm_status, outcome });
    }
  }

  return {
    failedItems,
    declinedCount,
    noAnswerCount,
    doNotContactCount,
    failedCount: declinedCount + noAnswerCount + doNotContactCount,
  };
}

// Chiamata Sales ONLY for Italian Category A & Category A+ (>95, exclusive to Italian Sales)
app.get('/api/sales-calls/leads', (req, res) => {
  const filter = sanitizeText(req.query.filter, 30) || 'with_phone';
  const searchQuery = sanitizeText(req.query.q, 120).trim().toLowerCase();
  const hasSearch = searchQuery.length > 0;

  const countRow = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN TRIM(b.phone) != '' THEN 1 ELSE 0 END) as with_phone,
         SUM(CASE WHEN TRIM(COALESCE(b.website_url, '')) != '' THEN 1 ELSE 0 END) as with_website_count,
         SUM(CASE WHEN TRIM(COALESCE(b.website_url, '')) != '' AND b.site_gdpr_status IN ('non_compliant', 'partial') THEN 1 ELSE 0 END) as gdpr_non_compliant_count,
         SUM(CASE WHEN TRIM(COALESCE(b.website_url, '')) != '' AND b.site_gdpr_status = 'compliant' THEN 1 ELSE 0 END) as gdpr_compliant_count,
         SUM(CASE WHEN TRIM(COALESCE(b.website_url, '')) != '' AND (b.site_gdpr_checked_at IS NULL OR b.site_gdpr_checked_at = '') THEN 1 ELSE 0 END) as gdpr_pending_count,
         SUM(CASE WHEN b.lead_score > 95 THEN 1 ELSE 0 END) as a_plus_count,
         SUM(CASE WHEN b.presence_category = 'A' THEN 1 ELSE 0 END) as cat_a_count,
         SUM(
           CASE WHEN NOT EXISTS (
             SELECT 1 FROM outreach_messages m
             WHERE m.business_id = b.id
               AND m.channel = 'sales_call'
               AND (m.sent_at != '' OR m.status IN ('sent', 'replied', 'cancelled'))
           ) THEN 1 ELSE 0 END
         ) as to_call_count
       FROM businesses b
       WHERE LOWER(TRIM(b.country)) IN ('italia', 'italy')
         AND (b.presence_category = 'A' OR b.lead_score > 95)
         AND COALESCE(b.sales_dismissed_at, '') = ''
         AND b.do_not_contact = 0
         AND b.crm_status != 'Da non ricontattare'`
    )
    .get() as {
    total: number;
    with_phone: number | null;
    with_website_count: number | null;
    gdpr_non_compliant_count: number | null;
    gdpr_compliant_count: number | null;
    gdpr_pending_count: number | null;
    a_plus_count: number | null;
    cat_a_count: number | null;
    to_call_count: number | null;
  };

  const dismissedRow = db
    .prepare(
      `SELECT COUNT(*) as c
       FROM businesses b
       WHERE COALESCE(b.sales_dismissed_at, '') != ''`
    )
    .get() as { c: number } | undefined;

  if (Number(countRow.gdpr_pending_count || 0) > 0) {
    startItalySalesGdprSweepQueue();
  }

  const whereParts = [
    "LOWER(TRIM(b.country)) IN ('italia', 'italy')",
    "(b.presence_category = 'A' OR b.lead_score > 95)",
    "COALESCE(b.sales_dismissed_at, '') = ''",
  ];
  const queryParams: unknown[] = [];

  if (hasSearch) {
    const likeTerm = `%${searchQuery}%`;
    const compactPhoneSearch = `%${searchQuery.replace(/\s+/g, '')}%`;
    whereParts.push(
      `(
        LOWER(b.name) LIKE ?
        OR LOWER(b.city) LIKE ?
        OR LOWER(b.category) LIKE ?
        OR LOWER(b.phone) LIKE ?
        OR REPLACE(LOWER(b.phone), ' ', '') LIKE ?
        OR LOWER(b.notes) LIKE ?
        OR EXISTS (
          SELECT 1 FROM outreach_messages m
          WHERE m.business_id = b.id
            AND m.channel = 'sales_call'
            AND LOWER(m.reply_notes) LIKE ?
        )
      )`
    );
    queryParams.push(likeTerm, likeTerm, likeTerm, likeTerm, compactPhoneSearch, likeTerm, likeTerm);
  } else {
    if (filter !== 'called' && filter !== 'with_notes' && filter !== 'failed') {
      whereParts.push('b.do_not_contact = 0', "b.crm_status != 'Da non ricontattare'");
    }

    if (filter === 'with_phone') {
      whereParts.push("TRIM(b.phone) != ''");
    } else if (filter === 'to_call') {
      whereParts.push(
        `NOT EXISTS (
          SELECT 1 FROM outreach_messages m
          WHERE m.business_id = b.id
            AND m.channel = 'sales_call'
            AND (m.sent_at != '' OR m.status IN ('sent', 'replied', 'cancelled'))
        )`
      );
    } else if (filter === 'a_plus') {
      whereParts.push('b.lead_score > 95');
    } else if (filter === 'gdpr_issues') {
      whereParts.push("TRIM(COALESCE(b.website_url, '')) != ''", "b.site_gdpr_status IN ('non_compliant', 'partial')");
    } else if (filter === 'called') {
      whereParts.push(
        `EXISTS (
          SELECT 1 FROM outreach_messages m
          WHERE m.business_id = b.id
            AND m.channel = 'sales_call'
            AND (m.sent_at != '' OR m.status IN ('sent', 'replied', 'cancelled'))
        )`
      );
    } else if (filter === 'with_notes') {
      whereParts.push(
        `EXISTS (
          SELECT 1 FROM outreach_messages m
          WHERE m.business_id = b.id
            AND m.channel = 'sales_call'
            AND TRIM(
              REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(m.reply_notes, '[called]', ''), '[no_answer]', ''), '[callback]', ''), '[interested]', ''), '[declined]', ''), '[do_not_contact]', '')
            ) != ''
        )`
      );
    }
  }

  const orderClause = hasSearch
    ? `CASE WHEN LOWER(b.name) LIKE ? THEN 0 ELSE 1 END ASC, b.lead_score DESC, b.updated_at DESC`
    : filter === 'a_plus'
      ? `CASE WHEN TRIM(b.phone) != '' THEN 0 ELSE 1 END ASC, b.lead_score DESC, b.updated_at DESC`
      : filter === 'gdpr_issues'
        ? `CASE WHEN b.site_gdpr_status = 'non_compliant' THEN 0 ELSE 1 END ASC, b.lead_score DESC, b.updated_at DESC`
        : `CASE WHEN TRIM(b.phone) != '' THEN 0 ELSE 1 END ASC, CASE WHEN b.lead_score > 95 THEN 0 ELSE 1 END ASC, b.lead_score DESC, b.updated_at DESC`;

  if (hasSearch) {
    queryParams.push(`${searchQuery}%`);
  }

  const rowLimit = hasSearch
    ? 400
    : filter === 'callback' || filter === 'called' || filter === 'with_notes' || filter === 'failed'
      ? 1500
      : 800;

  const rows = db
    .prepare(
      `SELECT b.*
       FROM businesses b
       WHERE ${whereParts.join(' AND ')}
       ORDER BY ${orderClause}
       LIMIT ${rowLimit}`
    )
    .all(...queryParams) as Array<Record<string, unknown>>;

  const latestCallByBiz = getLatestItalySalesCallsMap();
  const failedSummary = getFailedSalesCallLeads(latestCallByBiz);

  const activeBizIds = new Set(
    (
      db
        .prepare(
          `SELECT id FROM businesses
           WHERE LOWER(TRIM(country)) IN ('italia', 'italy')
             AND (presence_category = 'A' OR lead_score > 95)
             AND COALESCE(sales_dismissed_at, '') = ''`
        )
        .all() as Array<{ id: string }>
    ).map((r) => r.id)
  );

  let callbacksTotal = 0;
  let calledTotal = 0;
  let notesTotal = 0;
  for (const [bizId, cr] of latestCallByBiz.entries()) {
    if (!activeBizIds.has(bizId)) continue;
    const rawNotes = String(cr.reply_notes || '');
    const cleanNote = rawNotes
      .replace(/^\[(called|no_answer|callback|interested|declined|do_not_contact)\]\s*/, '')
      .trim();
    const st = String(cr.status || '');
    const sentAt = String(cr.sent_at || '');
    const isCallbackNote = /^\[callback\]/.test(rawNotes);
    if (isCallbackNote || Boolean(String(cr.follow_up_date || '').trim())) {
      callbacksTotal += 1;
    }
    if (Boolean(sentAt) || st === 'sent' || st === 'replied' || st === 'cancelled') {
      calledTotal += 1;
    }
    if (cleanNote.length > 0) {
      notesTotal += 1;
    }
  }

  const allLeads = rows.map((row) => {
    const biz = mapBusinessRow(row);
    const call = latestCallByBiz.get(biz.id);
    const rawNotes = String(call?.reply_notes || '');
    const callStatus = call ? String(call.status || '') : '';
    const lastCallAt = call ? String(call.sent_at || '') : '';
    const callOutcome = resolveSalesCallOutcomeFromRows(biz, call);

    return {
      id: biz.id,
      name: biz.name,
      category: biz.category,
      city: biz.city,
      region: biz.region,
      country: biz.country,
      address: biz.address,
      phone: biz.phone,
      email: biz.email,
      website_url: biz.website_url,
      presence_category: biz.presence_category,
      website_score: biz.website_score,
      lead_score: biz.lead_score,
      is_a_plus: biz.lead_score > 95,
      price_min_eur: biz.price_min_eur,
      price_max_eur: biz.price_max_eur,
      recommended_service: biz.recommended_service,
      recommended_category: biz.recommended_category,
      estimated_timeline: biz.estimated_timeline,
      issues: biz.issues,
      opportunities: biz.opportunities,
      crm_status: biz.crm_status,
      notes: biz.notes,
      site_gdpr_status: biz.site_gdpr_status || 'unchecked',
      site_gdpr_checked_at: biz.site_gdpr_checked_at || '',
      site_gdpr_compliance: biz.site_gdpr_compliance || null,
      script_id: call ? String(call.id) : '',
      script_subject: call ? String(call.subject || '') : '',
      script_body: call ? String(call.body || '') : '',
      call_status: callStatus,
      call_outcome: callOutcome,
      call_date: lastCallAt ? lastCallAt.slice(0, 10) : '',
      follow_up_date: call ? String(call.follow_up_date || '') : '',
      reply_notes: rawNotes.replace(/^\[(called|no_answer|callback|interested|declined|do_not_contact)\]\s*/, ''),
      last_call_at: lastCallAt || (call ? String(call.created_at || '') : ''),
      business: biz,
    };
  });

  const filtered = hasSearch
    ? allLeads
    : filter === 'callback'
      ? allLeads.filter((l) => l.call_outcome === 'callback' || Boolean(l.follow_up_date))
      : filter === 'called'
        ? allLeads
            .filter(
              (l) =>
                l.call_outcome !== 'pending' ||
                Boolean(l.call_date) ||
                l.call_status === 'sent' ||
                l.call_status === 'replied' ||
                l.call_status === 'cancelled'
            )
            .sort((a, b) => (b.call_date || b.last_call_at).localeCompare(a.call_date || a.last_call_at))
        : filter === 'with_notes'
          ? allLeads
              .filter((l) => l.reply_notes.trim().length > 0)
              .sort((a, b) =>
                (b.last_call_at || b.business.updated_at).localeCompare(a.last_call_at || a.business.updated_at)
              )
          : filter === 'failed'
            ? allLeads
                .filter(
                  (l) =>
                    l.call_outcome === 'declined' ||
                    l.call_outcome === 'no_answer' ||
                    l.call_outcome === 'do_not_contact'
                )
                .sort((a, b) => (b.call_date || b.last_call_at).localeCompare(a.call_date || a.last_call_at))
            : allLeads;

  res.json({
    leads: filtered,
    searchActive: hasSearch,
    gdprSweep: getItalySalesGdprStatus(),
    counts: {
      total: countRow.total || 0,
      withPhone: countRow.with_phone || 0,
      withWebsiteCount: countRow.with_website_count || 0,
      gdprNonCompliantCount: countRow.gdpr_non_compliant_count || 0,
      gdprCompliantCount: countRow.gdpr_compliant_count || 0,
      gdprPendingCount: countRow.gdpr_pending_count || 0,
      toCallCount: countRow.to_call_count || 0,
      aPlusCount: countRow.a_plus_count || 0,
      catACount: countRow.cat_a_count || 0,
      callbacksCount: callbacksTotal,
      calledCount: calledTotal,
      notesCount: notesTotal,
      failedCount: failedSummary.failedCount,
      declinedCount: failedSummary.declinedCount,
      noAnswerCount: failedSummary.noAnswerCount,
      doNotContactCount: failedSummary.doNotContactCount,
      dismissedCount: dismissedRow?.c || 0,
    },
  });
});

app.get('/api/sales-calls/gdpr-status', (_req, res) => {
  res.json(getItalySalesGdprStatus());
});

app.post('/api/sales-calls/gdpr-check', async (req, res) => {
  const businessId = sanitizeText(req.body?.business_id, 80);
  if (!businessId) {
    res.status(400).json({ error: 'business_id mancante' });
    return;
  }
  const result = await runSingleItalySalesGdprCheck(businessId);
  if (!result.ok) {
    res.status(result.error === 'Azienda non trovata' ? 404 : 400).json({ error: result.error });
    return;
  }
  const updatedRow = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as Record<string, unknown> | undefined;
  const biz = updatedRow ? mapBusinessRow(updatedRow) : null;
  res.json({
    ok: true,
    site_gdpr_status: result.site_gdpr_status,
    site_gdpr_checked_at: result.site_gdpr_checked_at,
    site_gdpr_compliance: biz?.site_gdpr_compliance || null,
    business: biz,
  });
});

app.post('/api/sales-calls/generate', (req, res) => {
  const mode =
    req.body?.mode === 'bulk_a_plus'
      ? 'bulk_a_plus'
      : req.body?.mode === 'bulk_with_phone'
        ? 'bulk_with_phone'
        : 'single';
  const now = new Date().toISOString();

  if (mode === 'bulk_with_phone' || mode === 'bulk_a_plus') {
    const scopeCondition =
      mode === 'bulk_a_plus'
        ? 'b.lead_score > 95'
        : "(b.presence_category = 'A' OR b.lead_score > 95) AND TRIM(b.phone) != ''";

    const rows = db
      .prepare(
        `SELECT b.*
         FROM businesses b
         WHERE LOWER(TRIM(b.country)) IN ('italia', 'italy')
           AND ${scopeCondition}
           AND b.do_not_contact = 0
           AND b.crm_status != 'Da non ricontattare'
           AND NOT EXISTS (
             SELECT 1 FROM outreach_messages m
             WHERE m.business_id = b.id AND m.channel = 'sales_call'
           )
         ORDER BY CASE WHEN TRIM(b.phone) != '' THEN 0 ELSE 1 END ASC, b.lead_score DESC
         LIMIT 500`
      )
      .all() as Array<Record<string, unknown>>;

    const insertStmt = db.prepare(
      `INSERT INTO outreach_messages (id, business_id, channel, subject, body, language, generation_mode, status, gdpr_checked, human_approved, created_at)
       VALUES (?, ?, 'sales_call', ?, ?, 'it', 'rule_engine', 'pending_approval', 0, 0, ?)`
    );

    const tx = db.transaction(() => {
      let created = 0;
      for (const row of rows) {
        const biz = mapBusinessRow(row);
        const script = generateItalianSalesCallScript(biz);
        insertStmt.run(crypto.randomUUID(), biz.id, script.subject, script.body, now);
        created += 1;
      }
      return created;
    });
    const createdCount = tx();
    logOperation(
      'SALES_CALL_SCRIPTS',
      mode === 'bulk_a_plus'
        ? `Preparati ${createdCount} copioni Chiamata Sales per Categoria A+ Italia`
        : `Preparati ${createdCount} copioni Chiamata Sales per aziende italiane Cat. A / A+`
    );
    res.json({ ok: true, createdCount });
    return;
  }

  const businessId = sanitizeText(req.body?.business_id, 64);
  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }
  const biz = mapBusinessRow(row);
  const normCountry = (biz.country || '').trim().toLowerCase();
  if (normCountry !== 'italia' && normCountry !== 'italy') {
    res.status(400).json({ error: 'Chiamata Sales attiva esclusivamente per aziende in Italia.' });
    return;
  }
  if (biz.presence_category !== 'A' && biz.lead_score <= 95) {
    res.status(400).json({ error: 'Chiamata Sales riservata esclusivamente alle aziende italiane di categoria A o A+ (> 95).' });
    return;
  }

  const script = generateItalianSalesCallScript(biz);
  const existing = db
    .prepare("SELECT id FROM outreach_messages WHERE business_id = ? AND channel = 'sales_call' ORDER BY created_at DESC LIMIT 1")
    .get(biz.id) as { id: string } | undefined;

  let scriptId = existing?.id || '';
  if (scriptId && !req.body?.regenerate) {
    const current = db.prepare('SELECT * FROM outreach_messages WHERE id = ?').get(scriptId);
    res.json({ script: current });
    return;
  }

  if (scriptId) {
    db.prepare('UPDATE outreach_messages SET subject = ?, body = ? WHERE id = ?').run(script.subject, script.body, scriptId);
  } else {
    scriptId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO outreach_messages (id, business_id, channel, subject, body, language, generation_mode, status, gdpr_checked, human_approved, created_at)
       VALUES (?, ?, 'sales_call', ?, ?, 'it', 'rule_engine', 'pending_approval', 0, 0, ?)`
    ).run(scriptId, biz.id, script.subject, script.body, now);
  }

  const saved = db.prepare('SELECT * FROM outreach_messages WHERE id = ?').get(scriptId);
  res.json({ script: saved });
});

app.post('/api/sales-calls/outcome', (req, res) => {
  const businessId = sanitizeText(req.body?.business_id, 64);
  const outcome = String(req.body?.outcome || 'called') as SalesCallOutcome;
  const rawCallDate = sanitizeText(req.body?.call_date || '', 20);
  const followUpDate = sanitizeText(req.body?.follow_up_date || '', 30);
  const notesText = sanitizeText(req.body?.reply_notes || '', 900);
  const customSubject = typeof req.body?.subject === 'string' ? sanitizeText(req.body.subject, 240) : '';
  const customBody = typeof req.body?.body === 'string' ? sanitizeText(req.body.body, 5000) : '';

  const validOutcomes: SalesCallOutcome[] = [
    'pending',
    'called',
    'no_answer',
    'callback',
    'interested',
    'declined',
    'do_not_contact',
  ];
  if (!validOutcomes.includes(outcome)) {
    res.status(400).json({ error: 'Esito chiamata non valido' });
    return;
  }

  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }
  const biz = mapBusinessRow(row);
  const normCountry = (biz.country || '').trim().toLowerCase();
  if (normCountry !== 'italia' && normCountry !== 'italy') {
    res.status(400).json({ error: 'Chiamata Sales riservata esclusivamente alle aziende italiane.' });
    return;
  }

  const now = new Date().toISOString();
  const isResetToCall = outcome === 'pending';
  const validCallDate = isResetToCall
    ? ''
    : /^\d{4}-\d{2}-\d{2}$/.test(rawCallDate)
      ? rawCallDate
      : now.slice(0, 10);
  const callTimestamp = isResetToCall
    ? ''
    : validCallDate === now.slice(0, 10)
      ? now
      : `${validCallDate}T12:00:00.000Z`;
  const taggedNotes = isResetToCall ? notesText : `[${outcome}] ${notesText}`.trim();

  let msgStatus = 'sent';
  let nextCrmStatus: CRMStatus = 'Contattato';
  let nextDoNotContact = 0;

  if (isResetToCall) {
    msgStatus = 'pending_approval';
    nextCrmStatus =
      biz.crm_status === 'Contattato' ||
      biz.crm_status === 'Interessato' ||
      biz.crm_status === 'Ha risposto' ||
      biz.crm_status === 'Non interessato' ||
      biz.crm_status === 'Da non ricontattare'
        ? 'Analizzato'
        : biz.crm_status;
    nextDoNotContact = 0;
  } else if (outcome === 'interested') {
    msgStatus = 'replied';
    nextCrmStatus = 'Interessato';
  } else if (outcome === 'declined') {
    msgStatus = 'sent';
    nextCrmStatus = 'Non interessato';
  } else if (outcome === 'do_not_contact') {
    msgStatus = 'cancelled';
    nextCrmStatus = 'Da non ricontattare';
    nextDoNotContact = 1;
  } else if (outcome === 'called' || outcome === 'callback' || outcome === 'no_answer') {
    msgStatus = 'sent';
    nextCrmStatus = 'Contattato';
  }

  const existing = db
    .prepare("SELECT id FROM outreach_messages WHERE business_id = ? AND channel = 'sales_call' ORDER BY created_at DESC LIMIT 1")
    .get(biz.id) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE outreach_messages
       SET status = ?,
           follow_up_date = ?,
           reply_notes = ?,
           sent_at = ?,
           gdpr_checked = 1,
           human_approved = 1
           ${customSubject ? ', subject = ?' : ''}
           ${customBody ? ', body = ?' : ''}
       WHERE id = ?`
    ).run(
      msgStatus,
      followUpDate,
      taggedNotes,
      callTimestamp,
      ...(customSubject ? [customSubject] : []),
      ...(customBody ? [customBody] : []),
      existing.id
    );
  } else {
    const script = generateItalianSalesCallScript(biz);
    db.prepare(
      `INSERT INTO outreach_messages (id, business_id, channel, subject, body, language, generation_mode, status, gdpr_checked, human_approved, follow_up_date, reply_notes, created_at, sent_at)
       VALUES (?, ?, 'sales_call', ?, ?, 'it', 'rule_engine', ?, 1, 1, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      biz.id,
      customSubject || script.subject,
      customBody || script.body,
      msgStatus,
      followUpDate,
      taggedNotes,
      now,
      callTimestamp
    );
  }

  const callNoteLine = isResetToCall
    ? notesText
      ? `[Nota Sales ${now.slice(0, 10)}] ${notesText}`
      : ''
    : notesText
      ? `[Chiamata ${validCallDate}] ${outcome}: ${notesText}`
      : '';
  let nextBusinessNotes = biz.notes || '';
  if (callNoteLine) {
    const existingLines = nextBusinessNotes
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) =>
        isResetToCall
          ? l && !l.startsWith('[Nota Sales ')
          : l && !l.startsWith(`[Chiamata ${validCallDate}] ${outcome}:`)
      );
    existingLines.push(callNoteLine);
    nextBusinessNotes = existingLines.join('\n');
  }

  db.prepare(
    'UPDATE businesses SET crm_status = ?, do_not_contact = ?, notes = ?, updated_at = ? WHERE id = ?'
  ).run(nextCrmStatus, nextDoNotContact, nextBusinessNotes, now, biz.id);

  logOperation(
    'SALES_CALL_OUTCOME',
    isResetToCall
      ? `Lead Sales riportato in "Da chiamare": ${biz.name}`
      : `Chiamata Sales Italia per ${biz.name} (${validCallDate}): ${outcome}${notesText ? ` — ${notesText.slice(0, 80)}` : ''}`,
    biz.id
  );
  res.json({
    ok: true,
    outcome,
    call_date: validCallDate,
    follow_up_date: followUpDate,
    reply_notes: notesText,
    crm_status: nextCrmStatus,
    do_not_contact: Boolean(nextDoNotContact),
  });
});

app.post('/api/sales-calls/note', (req, res) => {
  const businessId = sanitizeText(req.body?.business_id, 64);
  const notesText = sanitizeText(req.body?.reply_notes || '', 900);
  const followUpDate = sanitizeText(req.body?.follow_up_date || '', 30);
  const customSubject = typeof req.body?.subject === 'string' ? sanitizeText(req.body.subject, 240) : '';
  const customBody = typeof req.body?.body === 'string' ? sanitizeText(req.body.body, 5000) : '';

  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }
  const biz = mapBusinessRow(row);
  const normCountry = (biz.country || '').trim().toLowerCase();
  if (normCountry !== 'italia' && normCountry !== 'italy') {
    res.status(400).json({ error: 'Sezione Sales riservata esclusivamente alle aziende italiane.' });
    return;
  }

  const now = new Date().toISOString();
  const existing = db
    .prepare(
      "SELECT id, status, sent_at, reply_notes FROM outreach_messages WHERE business_id = ? AND channel = 'sales_call' ORDER BY COALESCE(NULLIF(sent_at, ''), created_at) DESC, created_at DESC LIMIT 1"
    )
    .get(biz.id) as { id: string; status: string; sent_at: string; reply_notes: string } | undefined;

  const existingOutcomeMatch = existing?.reply_notes?.match(
    /^\[(called|no_answer|callback|interested|declined|do_not_contact)\]/
  );
  const isAlreadyCalled = Boolean(
    existing &&
      (existing.sent_at ||
        ['sent', 'replied', 'cancelled'].includes(existing.status) ||
        existingOutcomeMatch)
  );

  // Preserve call prefix ONLY if this lead was already called; otherwise keep strictly uncalled (pending_approval, empty sent_at)
  const storedReplyNotes =
    isAlreadyCalled && existingOutcomeMatch
      ? `[${existingOutcomeMatch[1]}] ${notesText}`.trim()
      : notesText;

  if (existing) {
    db.prepare(
      `UPDATE outreach_messages
       SET reply_notes = ?,
           follow_up_date = ?
           ${customSubject ? ', subject = ?' : ''}
           ${customBody ? ', body = ?' : ''}
       WHERE id = ?`
    ).run(
      storedReplyNotes,
      followUpDate,
      ...(customSubject ? [customSubject] : []),
      ...(customBody ? [customBody] : []),
      existing.id
    );
  } else {
    const script = generateItalianSalesCallScript(biz);
    db.prepare(
      `INSERT INTO outreach_messages (id, business_id, channel, subject, body, language, generation_mode, status, gdpr_checked, human_approved, follow_up_date, reply_notes, created_at, sent_at)
       VALUES (?, ?, 'sales_call', ?, ?, 'it', 'rule_engine', 'pending_approval', 0, 0, ?, ?, ?, '')`
    ).run(
      crypto.randomUUID(),
      biz.id,
      customSubject || script.subject,
      customBody || script.body,
      followUpDate,
      notesText,
      now
    );
  }

  const todayDate = now.slice(0, 10);
  let nextBusinessNotes = biz.notes || '';
  if (notesText) {
    const noteLine = `[Nota Sales ${todayDate}] ${notesText}`;
    const existingLines = nextBusinessNotes
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l && !l.startsWith('[Nota Sales '));
    existingLines.push(noteLine);
    nextBusinessNotes = existingLines.join('\n');
    db.prepare('UPDATE businesses SET notes = ?, updated_at = ? WHERE id = ?').run(nextBusinessNotes, now, biz.id);
  }

  logOperation(
    'SALES_CALL_NOTE',
    `Nota Sales salvata per ${biz.name} (${isAlreadyCalled ? 'chiamato' : 'non ancora chiamato'}): ${notesText.slice(0, 80)}`,
    biz.id
  );
  res.json({
    ok: true,
    reply_notes: notesText,
    follow_up_date: followUpDate,
    is_called: isAlreadyCalled,
  });
});

app.post('/api/sales-calls/delete-failed', (req, res) => {
  const validFailed: FailedSalesOutcome[] = ['declined', 'no_answer', 'do_not_contact'];
  const requestedOutcomes: FailedSalesOutcome[] = Array.isArray(req.body?.outcomes)
    ? Array.from(
        new Set(
          req.body.outcomes.filter((v: unknown): v is FailedSalesOutcome =>
            typeof v === 'string' && (validFailed as readonly string[]).includes(v)
          )
        )
      )
    : validFailed;

  if (requestedOutcomes.length === 0) {
    res.status(400).json({ error: 'Seleziona almeno un esito di chiamata non riuscita da eliminare.' });
    return;
  }

  const mode: 'dismiss_to_side' | 'archive_business' | 'clear_call_record' =
    req.body?.mode === 'clear_call_record'
      ? 'clear_call_record'
      : req.body?.mode === 'archive_business'
        ? 'archive_business'
        : 'dismiss_to_side';
  const latestCallByBiz = getLatestItalySalesCallsMap();
  const { failedItems } = getFailedSalesCallLeads(latestCallByBiz);
  const outcomeSet = new Set<FailedSalesOutcome>(requestedOutcomes);
  const targets = failedItems.filter((item) => outcomeSet.has(item.outcome));

  if (targets.length === 0) {
    res.json({
      ok: true,
      deletedCount: 0,
      mode,
      breakdown: { declined: 0, no_answer: 0, do_not_contact: 0 },
    });
    return;
  }

  const breakdown = { declined: 0, no_answer: 0, do_not_contact: 0 };
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const deleteCallsStmt = db.prepare("DELETE FROM outreach_messages WHERE business_id = ? AND channel = 'sales_call'");
    const resetBizStmt = db.prepare(
      'UPDATE businesses SET crm_status = ?, do_not_contact = 0, updated_at = ? WHERE id = ?'
    );
    const dismissStmt = db.prepare(
      'UPDATE businesses SET sales_dismissed_at = ?, sales_dismissed_reason = ?, updated_at = ? WHERE id = ?'
    );

    for (const item of targets) {
      if (mode === 'dismiss_to_side') {
        dismissStmt.run(now, `Chiamata non riuscita (${FAILED_SALES_OUTCOME_LABELS[item.outcome]})`, now, item.id);
        breakdown[item.outcome] += 1;
      } else if (mode === 'archive_business') {
        const archived = archiveAndDeleteBusiness(item.id, {
          source: 'manual',
          reason: `Chiamata Sales non riuscita (${FAILED_SALES_OUTCOME_LABELS[item.outcome]})`,
        });
        if (archived) {
          breakdown[item.outcome] += 1;
        }
      } else {
        deleteCallsStmt.run(item.id);
        const nextStatus =
          item.crm_status === 'Contattato' ||
          item.crm_status === 'Non interessato' ||
          item.crm_status === 'Da non ricontattare'
            ? 'Analizzato'
            : item.crm_status;
        resetBizStmt.run(nextStatus, now, item.id);
        breakdown[item.outcome] += 1;
      }
    }
  });

  tx();

  const deletedCount = breakdown.declined + breakdown.no_answer + breakdown.do_not_contact;
  const labelsSummary = requestedOutcomes.map((o) => FAILED_SALES_OUTCOME_LABELS[o]).join(', ');
  logOperation(
    mode === 'dismiss_to_side' ? 'SALES_CALL_DISMISS_FAILED' : 'SALES_CALL_DELETE_FAILED',
    mode === 'dismiss_to_side'
      ? `Spostate in Scartati Sales ${deletedCount} aziende (${labelsSummary})`
      : mode === 'archive_business'
        ? `Eliminate dalle Sales ${deletedCount} aziende con chiamate non riuscite (${labelsSummary})`
        : `Azzerate ${deletedCount} registrazioni di chiamate non riuscite nelle Sales (${labelsSummary})`
  );

  res.json({
    ok: true,
    deletedCount,
    mode,
    breakdown,
  });
});

app.get('/api/sales-calls/dismissed', (req, res) => {
  const searchQuery = sanitizeText(req.query.q, 120).trim().toLowerCase();
  const clauses = ["COALESCE(b.sales_dismissed_at, '') != ''"];
  const params: unknown[] = [];

  if (searchQuery) {
    const likeTerm = `%${searchQuery}%`;
    const compactPhone = `%${searchQuery.replace(/\s+/g, '')}%`;
    clauses.push(
      `(
        LOWER(b.name) LIKE ?
        OR LOWER(b.city) LIKE ?
        OR LOWER(b.category) LIKE ?
        OR LOWER(b.phone) LIKE ?
        OR REPLACE(LOWER(b.phone), ' ', '') LIKE ?
        OR LOWER(COALESCE(b.sales_dismissed_reason, '')) LIKE ?
        OR LOWER(b.notes) LIKE ?
      )`
    );
    params.push(likeTerm, likeTerm, likeTerm, likeTerm, compactPhone, likeTerm, likeTerm);
  }

  const totalRow = db
    .prepare("SELECT COUNT(*) as c FROM businesses WHERE COALESCE(sales_dismissed_at, '') != ''")
    .get() as { c: number } | undefined;

  const rows = db
    .prepare(
      `SELECT b.*
       FROM businesses b
       WHERE ${clauses.join(' AND ')}
       ORDER BY b.sales_dismissed_at DESC, b.updated_at DESC
       LIMIT 500`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const latestCallByBiz = getLatestItalySalesCallsMap();

  const leads = rows.map((row) => {
    const biz = mapBusinessRow(row);
    const call = latestCallByBiz.get(biz.id);
    const rawNotes = String(call?.reply_notes || '');
    const lastCallAt = call ? String(call.sent_at || '') : '';
    const callOutcome = resolveSalesCallOutcomeFromRows(biz, call);
    return {
      id: biz.id,
      name: biz.name,
      category: biz.category,
      city: biz.city,
      region: biz.region,
      country: biz.country,
      phone: biz.phone,
      email: biz.email,
      website_url: biz.website_url,
      presence_category: biz.presence_category,
      lead_score: biz.lead_score,
      is_a_plus: biz.lead_score > 95,
      price_min_eur: biz.price_min_eur,
      price_max_eur: biz.price_max_eur,
      crm_status: biz.crm_status,
      call_outcome: callOutcome,
      call_date: lastCallAt ? lastCallAt.slice(0, 10) : '',
      reply_notes: rawNotes.replace(/^\[(called|no_answer|callback|interested|declined|do_not_contact)\]\s*/, ''),
      sales_dismissed_at: String(row.sales_dismissed_at || ''),
      sales_dismissed_reason: String(row.sales_dismissed_reason || ''),
      business: biz,
    };
  });

  res.json({
    leads,
    count: totalRow?.c || 0,
  });
});

app.post('/api/sales-calls/dismiss', (req, res) => {
  const singleId = sanitizeText(req.body?.business_id, 64);
  const rawIds = parseIdListInput(req.body?.business_ids, 200);
  const ids = Array.from(new Set([...(singleId ? [singleId] : []), ...rawIds])).filter(Boolean);
  const reason = sanitizeText(req.body?.reason, 180) || 'Chiamata andata male';

  if (ids.length === 0) {
    res.status(400).json({ error: 'Seleziona almeno un contatto valido da spostare in Scartati Sales.' });
    return;
  }

  const now = new Date().toISOString();
  const findStmt = db.prepare('SELECT id, name FROM businesses WHERE id = ?');
  const updateStmt = db.prepare(
    'UPDATE businesses SET sales_dismissed_at = ?, sales_dismissed_reason = ?, updated_at = ? WHERE id = ?'
  );

  let movedCount = 0;
  const movedNames: string[] = [];
  const tx = db.transaction(() => {
    for (const id of ids) {
      const existing = findStmt.get(id) as { id: string; name: string } | undefined;
      if (!existing) continue;
      updateStmt.run(now, reason, now, existing.id);
      movedCount += 1;
      if (movedNames.length < 3) movedNames.push(existing.name);
    }
  });
  tx();

  if (movedCount === 0) {
    res.status(404).json({ error: 'Contatto non trovato.' });
    return;
  }

  const countRow = db
    .prepare("SELECT COUNT(*) as c FROM businesses WHERE COALESCE(sales_dismissed_at, '') != ''")
    .get() as { c: number } | undefined;

  logOperation(
    'SALES_CALL_DISMISS',
    `Spostati in Scartati Sales ${movedCount} contatti (${movedNames.join(', ')}${movedCount > 3 ? '...' : ''}) — ${reason}`,
    ids[0]
  );

  res.json({
    ok: true,
    movedCount,
    dismissedCount: countRow?.c || 0,
    reason,
    sales_dismissed_at: now,
  });
});

app.post('/api/sales-calls/restore', (req, res) => {
  const singleId = sanitizeText(req.body?.business_id, 64);
  const rawIds = parseIdListInput(req.body?.business_ids, 200);
  const ids = Array.from(new Set([...(singleId ? [singleId] : []), ...rawIds])).filter(Boolean);

  if (ids.length === 0) {
    res.status(400).json({ error: 'Seleziona almeno un contatto valido da ripristinare in Sales.' });
    return;
  }

  const now = new Date().toISOString();
  const findStmt = db.prepare('SELECT id, name FROM businesses WHERE id = ?');
  const restoreStmt = db.prepare(
    "UPDATE businesses SET sales_dismissed_at = '', sales_dismissed_reason = '', updated_at = ? WHERE id = ?"
  );

  let restoredCount = 0;
  const restoredNames: string[] = [];
  const tx = db.transaction(() => {
    for (const id of ids) {
      const existing = findStmt.get(id) as { id: string; name: string } | undefined;
      if (!existing) continue;
      restoreStmt.run(now, existing.id);
      restoredCount += 1;
      if (restoredNames.length < 3) restoredNames.push(existing.name);
    }
  });
  tx();

  if (restoredCount === 0) {
    res.status(404).json({ error: 'Contatto non trovato.' });
    return;
  }

  const countRow = db
    .prepare("SELECT COUNT(*) as c FROM businesses WHERE COALESCE(sales_dismissed_at, '') != ''")
    .get() as { c: number } | undefined;

  logOperation(
    'SALES_CALL_RESTORE',
    `Ripristinati in Sales ${restoredCount} contatti (${restoredNames.join(', ')}${restoredCount > 3 ? '...' : ''})`,
    ids[0]
  );

  res.json({
    ok: true,
    restoredCount,
    dismissedCount: countRow?.c || 0,
  });
});

app.get('/api/outreach/smtp-status', (_req, res) => {
  res.json(getSmtpStatus());
});

app.post('/api/outreach/smtp-test', async (_req, res) => {
  const result = await testSmtpConnection();
  res.json(result);
});

function parseWarmupFiltersFromInput(src: Record<string, unknown>) {
  const minScoreRaw = Number(src?.min_score || 0);
  const countries = parseCountryListInput(src?.countries, src?.country);
  const businessIds = parseIdListInput(src?.business_ids, 200);
  return {
    minScore: Number.isFinite(minScoreRaw) && minScoreRaw > 0 ? Math.min(100, Math.round(minScoreRaw)) : 0,
    businessCategory: sanitizeText(src?.category, 120),
    presenceScope: sanitizeText(src?.presence_scope, 32),
    country: countries.length === 1 ? countries[0] : '',
    countries,
    searchQuery: sanitizeText(src?.q, 120),
    ...(businessIds.length > 0 ? { businessIds } : {}),
  };
}

app.get('/api/outreach/warmup-batch/plan', (req, res) => {
  const filters = parseWarmupFiltersFromInput(req.query as Record<string, unknown>);
  res.json(getWarmupBatchPlan(filters));
});

app.post('/api/outreach/warmup-batch/preview', async (req, res) => {
  const batchSize = Number(req.body?.batch_size || 10);
  const filters = parseWarmupFiltersFromInput((req.body || {}) as Record<string, unknown>);
  const result = await previewWarmupBatch({ batchSize, filters });
  if (result.error && result.count === 0) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

app.post('/api/outreach/warmup-batch/send', async (req, res) => {
  const batchSize = Number(req.body?.batch_size || 10);
  const gdprChecked = req.body?.gdpr_checked === true;
  const filters = parseWarmupFiltersFromInput((req.body || {}) as Record<string, unknown>);
  const messageIds = Array.isArray(req.body?.message_ids)
    ? req.body.message_ids.map((id: unknown) => sanitizeText(id, 64)).filter(Boolean)
    : undefined;
  const result = await prepareAndSendWarmupBatch({ batchSize, gdprChecked, filters, messageIds });
  if (result.error && result.count === 0) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

app.post('/api/outreach/bulk-generate', async (req, res) => {
  const businessIds = Array.isArray(req.body?.business_ids)
    ? req.body.business_ids.map((id: unknown) => sanitizeText(id, 64)).filter(Boolean)
    : [];
  const validLangs: OutreachLanguageOption[] = ['auto', 'it', 'en', 'fr', 'de', 'es', 'pt'];
  const language: OutreachLanguageOption = validLangs.includes(req.body?.language) ? req.body.language : 'auto';
  const priceMode: OutreachPriceMode = ['auto', 'include', 'omit'].includes(req.body?.price_mode) ? req.body.price_mode : 'auto';
  const channel: OutreachChannel = ['email', 'contact_form', 'social', 'sales_call'].includes(req.body?.channel)
    ? (req.body.channel as OutreachChannel)
    : 'email';

  if (businessIds.length === 0) {
    res.status(400).json({ error: 'Seleziona almeno un lead valido' });
    return;
  }

  const result = await generateBulkOutreachDrafts({
    businessIds,
    language,
    channel,
    priceMode,
  });
  res.status(201).json(result);
});

app.post('/api/outreach/bulk-approve', (req, res) => {
  const messageIds = Array.isArray(req.body?.message_ids)
    ? req.body.message_ids.map((id: unknown) => sanitizeText(id, 64)).filter(Boolean)
    : [];
  const gdprChecked = req.body?.gdpr_checked === true;

  if (!gdprChecked) {
    res.status(400).json({ error: 'Conferma la verifica GDPR prima di approvare i messaggi in blocco' });
    return;
  }
  if (messageIds.length === 0) {
    res.status(400).json({ error: 'Seleziona almeno un messaggio da approvare' });
    return;
  }

  const result = approveBulkOutreachMessages(messageIds, true);
  res.json(result);
});

app.post('/api/outreach/bulk-send', async (req, res) => {
  const messageIds = Array.isArray(req.body?.message_ids)
    ? req.body.message_ids.map((id: unknown) => sanitizeText(id, 64)).filter(Boolean)
    : [];

  if (messageIds.length === 0) {
    res.status(400).json({ error: 'Seleziona almeno un messaggio approvato da inviare' });
    return;
  }

  const result = await enqueueBulkSmtpSend(messageIds);
  if (result.error && result.queuedCount === 0) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

app.get('/api/outreach/export-csv', (req, res) => {
  const idsParam = typeof req.query.ids === 'string' ? req.query.ids : '';
  const ids = idsParam
    .split(',')
    .map((s) => sanitizeText(s, 64))
    .filter(Boolean);
  const csv = buildSafeOutreachCsv(ids.length > 0 ? ids : undefined);
  const dateStr = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="outreach-approvati-${dateStr}.csv"`);
  res.send(csv);
});

app.post('/api/outreach/generate', async (req, res) => {
  const businessId = sanitizeText(req.body?.business_id, 64);
  const validLangs: OutreachLanguageOption[] = ['auto', 'it', 'en', 'fr', 'de', 'es', 'pt'];
  const language: OutreachLanguageOption = validLangs.includes(req.body?.language) ? req.body.language : 'auto';
  const priceMode: OutreachPriceMode = ['auto', 'include', 'omit'].includes(req.body?.price_mode) ? req.body.price_mode : 'auto';
  const channel = ['email', 'contact_form', 'social'].includes(req.body?.channel) ? req.body.channel : 'email';

  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }
  const business = mapBusinessRow(row);
  if (business.do_not_contact || business.crm_status === 'Da non ricontattare') {
    res.status(400).json({ error: 'Contatto bloccato: azienda contrassegnata "Da non ricontattare" (GDPR)' });
    return;
  }

  const generated = await generatePersonalizedOutreach(business, language, { priceMode });
  const msgId = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO outreach_messages (id, business_id, channel, subject, body, language, generation_mode, status, gdpr_checked, human_approved, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_approval', 0, 0, ?)`
  ).run(msgId, business.id, channel, generated.subject, generated.body, generated.languageUsed, generated.generationMode, now);

  db.prepare(
    "UPDATE businesses SET crm_status = 'In attesa di approvazione', updated_at = ? WHERE id = ? AND crm_status IN ('Nuovo lead', 'Analizzato', 'Contatto preparato')"
  ).run(now, business.id);

  logOperation('OUTREACH_DRAFT', `Bozza personalizzata creata per ${business.name} (${generated.languageUsed.toUpperCase()}, ${generated.generationMode})`, msgId);

  const created = db
    .prepare(
      `SELECT m.*, b.name as business_name, b.city as business_city, b.country as business_country, b.email as business_email
       FROM outreach_messages m JOIN businesses b ON b.id = m.business_id WHERE m.id = ?`
    )
    .get(msgId);
  res.status(201).json({
    message: created,
    priceIncluded: generated.priceIncluded,
    priceDecisionReason: generated.priceDecisionReason,
    languageUsed: generated.languageUsed,
  });
});

app.patch('/api/outreach/:id', (req, res) => {
  const id = sanitizeText(req.params.id, 64);
  const existing = db.prepare('SELECT * FROM outreach_messages WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  const business = db.prepare('SELECT do_not_contact, name FROM businesses WHERE id = ?').get(existing.business_id) as
    | { do_not_contact: number; name: string }
    | undefined;

  if (req.body?.status === 'sent') {
    if (business?.do_not_contact) {
      res.status(400).json({ error: 'Invio bloccato: azienda in lista "Da non ricontattare"' });
      return;
    }
    const gdprOk = req.body?.gdpr_checked === true || Boolean(existing.gdpr_checked);
    const humanOk = req.body?.human_approved === true || Boolean(existing.human_approved);
    if (!gdprOk || !humanOk) {
      res.status(400).json({ error: 'Richiesti verifica liceità GDPR e approvazione umana prima di registrare l\'invio' });
      return;
    }
  }

  const updates: string[] = [];
  const params: unknown[] = [];

  if (typeof req.body?.subject === 'string') {
    updates.push('subject = ?');
    params.push(sanitizeText(req.body.subject, 240));
  }
  if (typeof req.body?.body === 'string') {
    updates.push('body = ?');
    params.push(sanitizeText(req.body.body, 5000));
  }
  if (typeof req.body?.gdpr_checked === 'boolean') {
    updates.push('gdpr_checked = ?');
    params.push(req.body.gdpr_checked ? 1 : 0);
  }
  if (typeof req.body?.human_approved === 'boolean') {
    updates.push('human_approved = ?');
    params.push(req.body.human_approved ? 1 : 0);
  }
  if (typeof req.body?.follow_up_date === 'string') {
    updates.push('follow_up_date = ?');
    params.push(sanitizeText(req.body.follow_up_date, 30));
  }
  if (typeof req.body?.reply_notes === 'string') {
    updates.push('reply_notes = ?');
    params.push(sanitizeText(req.body.reply_notes, 1000));
  }
  if (typeof req.body?.status === 'string' && ['draft', 'pending_approval', 'approved', 'sent', 'replied', 'cancelled'].includes(req.body.status)) {
    updates.push('status = ?');
    params.push(req.body.status);
    if (req.body.status === 'sent') {
      const now = new Date().toISOString();
      updates.push('sent_at = ?');
      params.push(now);
      db.prepare("UPDATE businesses SET crm_status = 'Contattato', updated_at = ? WHERE id = ?").run(now, existing.business_id);
      logOperation('OUTREACH_SENT', `Contatto registrato come inviato per ${business?.name || existing.business_id}`, id);
    } else if (req.body.status === 'replied') {
      db.prepare("UPDATE businesses SET crm_status = 'Ha risposto', updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        existing.business_id
      );
      logOperation('OUTREACH_REPLY', `Risposta registrata da ${business?.name || existing.business_id}`, id);
    }
  }

  if (updates.length > 0) {
    params.push(id);
    db.prepare(`UPDATE outreach_messages SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  }

  const updated = db
    .prepare(
      `SELECT m.*, b.name as business_name, b.city as business_city, b.email as business_email
       FROM outreach_messages m JOIN businesses b ON b.id = m.business_id WHERE m.id = ?`
    )
    .get(id);
  res.json({ message: updated });
});

// Commercial Proposals
app.get('/api/proposals', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT p.*, b.name as business_name, b.city as business_city, b.country as business_country, b.website_url as business_website
       FROM proposals p
       JOIN businesses b ON b.id = p.business_id
       ORDER BY p.created_at DESC LIMIT 100`
    )
    .all() as Array<Record<string, unknown>>;

  const proposals = rows.map((r) => ({
    id: r.id,
    business_id: r.business_id,
    business_name: r.business_name,
    business_city: r.business_city,
    business_country: r.business_country,
    business_website: r.business_website,
    title: r.title,
    executive_summary: r.executive_summary,
    current_situation: r.current_situation,
    verified_issues: JSON.parse(String(r.verified_issues_json || '[]')),
    opportunities: JSON.parse(String(r.opportunities_json || '[]')),
    proposed_solution: r.proposed_solution,
    features: JSON.parse(String(r.features_json || '[]')),
    price_min_eur: Number(r.price_min_eur || 0),
    price_max_eur: Number(r.price_max_eur || 0),
    timeline: String(r.timeline || ''),
    benefits: JSON.parse(String(r.benefits_json || '[]')),
    next_steps: JSON.parse(String(r.next_steps_json || '[]')),
    created_at: r.created_at,
  }));

  res.json({ proposals });
});

app.post('/api/proposals/generate', async (req, res) => {
  const businessId = sanitizeText(req.body?.business_id, 64);
  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Azienda non trovata' });
    return;
  }

  const business = mapBusinessRow(row);
  const proposal = await generateStructuredProposal(business);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO proposals (
      id, business_id, title, executive_summary, current_situation, verified_issues_json,
      opportunities_json, proposed_solution, features_json, price_min_eur, price_max_eur,
      timeline, benefits_json, next_steps_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    business.id,
    proposal.title,
    proposal.executive_summary,
    proposal.current_situation,
    JSON.stringify(proposal.verified_issues),
    JSON.stringify(proposal.opportunities),
    proposal.proposed_solution,
    JSON.stringify(proposal.features),
    proposal.price_min_eur,
    proposal.price_max_eur,
    proposal.timeline,
    JSON.stringify(proposal.benefits),
    JSON.stringify(proposal.next_steps),
    now
  );

  logOperation('PROPOSAL_CREATED', `Proposta commerciale generata per ${business.name}`, id);
  res.status(201).json({
    proposal: {
      id,
      business_id: business.id,
      business_name: business.name,
      business_city: business.city,
      business_country: business.country,
      business_website: business.website_url,
      ...proposal,
      created_at: now,
    },
  });
});

app.delete('/api/proposals/:id', (req, res) => {
  const id = sanitizeText(req.params.id, 64);
  db.prepare('DELETE FROM proposals WHERE id = ?').run(id);
  res.json({ ok: true });
});

// Zero-Cost Monitor
app.get('/api/zero-cost', (_req, res) => {
  res.json({
    services: getZeroCostMonitorData(),
    totalSpentEur: 0,
    budgetCapEur: 0,
  });
});

app.post('/api/zero-cost/toggle', (req, res) => {
  const serviceId = sanitizeText(req.body?.service_id, 60);
  const enabled = Boolean(req.body?.enabled);
  const ok = setServiceEnabled(serviceId, enabled);
  if (!ok) {
    res.status(400).json({ error: 'Questo servizio è bloccato permanentemente dal vincolo 0 € e non può essere attivato' });
    return;
  }
  res.json({ ok: true, services: getZeroCostMonitorData() });
});

// Settings & Ollama local status
app.get('/api/settings', (_req, res) => {
  res.json({
    language: getSetting('language', 'it'),
    auto_send_enabled: getSetting('auto_send_enabled', 'false') === 'true',
    smtp_warmup_enabled: getSetting('smtp_warmup_enabled', 'true') !== 'false',
    ollama_url: getSetting('ollama_url', 'http://127.0.0.1:11434'),
    ollama_model: getSetting('ollama_model', 'llama3.2'),
    sender_name: getSetting('sender_name', 'Cato Enterprise'),
    sender_company: getSetting('sender_company', ''),
    sender_email: getSetting('sender_email', ''),
    sender_phone: getSetting('sender_phone', '324 543 6327'),
    gdpr_default_basis: getSetting('gdpr_default_basis', ''),
  });
});

app.patch('/api/settings', (req, res) => {
  if (req.body?.language === 'it' || req.body?.language === 'en') {
    setSetting('language', req.body.language);
  }
  if (typeof req.body?.auto_send_enabled === 'boolean') {
    setSetting('auto_send_enabled', req.body.auto_send_enabled ? 'true' : 'false');
  }
  if (typeof req.body?.smtp_warmup_enabled === 'boolean') {
    setSetting('smtp_warmup_enabled', req.body.smtp_warmup_enabled ? 'true' : 'false');
  }
  if (typeof req.body?.ollama_url === 'string') {
    const check = validateLocalOllamaUrl(req.body.ollama_url);
    if (!check.ok) {
      res.status(400).json({ error: check.reason });
      return;
    }
    setSetting('ollama_url', req.body.ollama_url.trim());
  }
  if (typeof req.body?.ollama_model === 'string') {
    setSetting('ollama_model', sanitizeText(req.body.ollama_model, 80));
  }
  if (typeof req.body?.sender_name === 'string') {
    setSetting('sender_name', sanitizeText(req.body.sender_name, 120));
  }
  if (typeof req.body?.sender_company === 'string') {
    setSetting('sender_company', sanitizeText(req.body.sender_company, 120));
  }
  if (typeof req.body?.sender_email === 'string') {
    const cleanEmail = sanitizeText(req.body.sender_email, 120).trim();
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Inserisci un indirizzo email mittente valido (es. catoenterprise1o@gmail.com).' });
      return;
    }
    setSetting('sender_email', cleanEmail);
  }
  if (typeof req.body?.sender_phone === 'string') {
    setSetting('sender_phone', sanitizeText(req.body.sender_phone, 40).trim());
  }
  if (typeof req.body?.gdpr_default_basis === 'string') {
    setSetting('gdpr_default_basis', sanitizeText(req.body.gdpr_default_basis, 300));
  }
  logOperation('SETTINGS_UPDATE', 'Impostazioni piattaforma aggiornate');
  res.json({ ok: true });
});

function buildProfitState() {
  const rawAmount = Number(getSetting('profit_amount_eur', '0'));
  const rawGoal = Number(getSetting('profit_goal_eur', '10000'));
  const amountEur = Number.isFinite(rawAmount) ? Math.max(0, Math.round(rawAmount * 100) / 100) : 0;
  const goalEur = Number.isFinite(rawGoal) && rawGoal >= 1 ? Math.round(rawGoal * 100) / 100 : 10000;
  const percentage =
    goalEur > 0 ? Math.min(100, Math.max(0, Math.round((amountEur / goalEur) * 1000) / 10)) : 0;
  const remainingEur = Math.max(0, Math.round((goalEur - amountEur) * 100) / 100);
  const history = db
    .prepare(
      `SELECT id, previous_amount_eur, new_amount_eur, delta_eur, goal_eur, note, created_at
       FROM profit_history
       ORDER BY created_at DESC
       LIMIT 40`
    )
    .all();

  return {
    amountEur,
    goalEur,
    percentage,
    remainingEur,
    history,
  };
}

app.get('/api/profit', (_req, res) => {
  res.json(buildProfitState());
});

app.patch('/api/profit', (req, res) => {
  const current = buildProfitState();
  const hasAmount = req.body?.amountEur !== undefined && req.body?.amountEur !== null;
  const hasGoal = req.body?.goalEur !== undefined && req.body?.goalEur !== null;

  let nextAmount = current.amountEur;
  let nextGoal = current.goalEur;

  if (hasAmount) {
    const parsed = Number(req.body.amountEur);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000_000) {
      res.status(400).json({ error: 'Inserisci un importo profitto valido (tra 0 e 1.000.000.000 €).' });
      return;
    }
    nextAmount = Math.round(parsed * 100) / 100;
  }

  if (hasGoal) {
    const parsedGoal = Number(req.body.goalEur);
    if (!Number.isFinite(parsedGoal) || parsedGoal < 1 || parsedGoal > 1_000_000_000) {
      res.status(400).json({ error: 'Inserisci un obiettivo di guadagno valido (almeno 1 €).' });
      return;
    }
    nextGoal = Math.round(parsedGoal * 100) / 100;
  }

  const note = typeof req.body?.note === 'string' ? sanitizeText(req.body.note, 200).trim() : '';
  const delta = Math.round((nextAmount - current.amountEur) * 100) / 100;
  const goalChanged = Math.abs(nextGoal - current.goalEur) >= 0.01;
  const amountChanged = Math.abs(delta) >= 0.01;

  if (!amountChanged && !goalChanged && !note) {
    res.json(current);
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    setSetting('profit_amount_eur', String(nextAmount));
    setSetting('profit_goal_eur', String(nextGoal));
    db.prepare(
      `INSERT INTO profit_history (
        id, previous_amount_eur, new_amount_eur, delta_eur, goal_eur, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      current.amountEur,
      nextAmount,
      delta,
      nextGoal,
      note || (goalChanged && !amountChanged ? `Obiettivo aggiornato a ${nextGoal.toLocaleString('it-IT')} €` : ''),
      now
    );
  });
  tx();

  logOperation(
    'PROFIT_UPDATE',
    `Profitto aggiornato a ${nextAmount.toLocaleString('it-IT')} € (obiettivo ${nextGoal.toLocaleString('it-IT')} €)`
  );
  res.json(buildProfitState());
});

app.get('/api/ollama/status', async (_req, res) => {
  const status = await checkOllamaStatus();
  res.json(status);
});

app.get('/api/logs', (_req, res) => {
  const logs = db.prepare('SELECT * FROM operation_logs ORDER BY created_at DESC LIMIT 80').all();
  res.json({ logs });
});

// Security lockouts, anti-bot shield & session management (authenticated admin)
app.get('/api/security/overview', (_req, res) => {
  res.json({
    lockouts: listAuthLockouts(),
    botBlocks: listBotBlocks(),
    events: listSecurityEvents(60),
    activeSessions: countActiveSessions(),
    emergencyUnlockConfigured: Boolean((process.env.AUTH_UNLOCK_SECRET || '').trim()),
  });
});

app.post('/api/security/lockouts/unlock', (req, res) => {
  const lockKey = sanitizeText(req.body?.lock_key, 120);
  if (!lockKey) {
    res.status(400).json({ error: 'Chiave blocco mancante.' });
    return;
  }
  const unlocked = unlockAuthLockout(lockKey);
  res.json({ ok: true, unlocked });
});

app.post('/api/security/lockouts/unlock-all', (_req, res) => {
  const unlockedCount = unlockAllAuthLockouts();
  res.json({ ok: true, unlockedCount });
});

app.post('/api/security/bots/unblock', (req, res) => {
  const ip = sanitizeText(req.body?.ip, 64);
  if (!ip) {
    res.status(400).json({ error: 'Indirizzo IP mancante.' });
    return;
  }
  const unblocked = unblockBotIp(ip);
  res.json({ ok: true, unblocked });
});

app.post('/api/security/bots/clear-all', (_req, res) => {
  const clearedCount = clearAllBotBlocks();
  res.json({ ok: true, clearedCount });
});

app.post('/api/security/sessions/revoke-others', (req, res) => {
  const keepJti = (req as express.Request & { authJti?: string }).authJti || '';
  const revokedCount = revokeOtherSessions(keepJti);
  res.json({ ok: true, revokedCount });
});

app.get('/api/backup/prepare', (req, res) => {
  const prefix = sanitizeText(req.query.prefix || 'leadatlas-backup', 60);
  const manifest = prepareChunkedBackupSnapshot(prefix);
  res.json(manifest);
});

app.get('/api/backup/part/:backupId/:partIndex', (req, res) => {
  const backupId = sanitizeText(req.params.backupId, 80);
  const partIndex = Number(req.params.partIndex) || 1;
  const part = getPreparedBackupPart(backupId, partIndex);
  if (!part) {
    res.status(404).json({ error: 'Parte di backup scaduta o non trovata. Riavvia la preparazione.' });
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${part.filename}"`);
  res.setHeader('Content-Length', String(part.buffer.byteLength));
  res.send(part.buffer);
});

app.get('/api/backup', (_req, res) => {
  const backup = {
    exportedAt: new Date().toISOString(),
    businesses: (db.prepare('SELECT * FROM businesses').all() as Array<Record<string, unknown>>).map(mapBusinessRow),
    search_jobs: db.prepare('SELECT * FROM search_jobs').all(),
    outreach_messages: db.prepare('SELECT * FROM outreach_messages').all(),
    proposals: db.prepare('SELECT * FROM proposals').all(),
  };
  res.setHeader('Content-Disposition', `attachment; filename="leadatlas-zero-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(backup);
});

app.post('/api/backup/import', (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Richiesta di importazione non valida.' });
      return;
    }

    // Accept either { format, rawText, data } wrapper OR raw backup object directly
    const hasWrapper = 'rawText' in body || 'data' in body || 'format' in body;
    const result = importBackupPayload(
      hasWrapper
        ? {
            format: body.format === 'json' || body.format === 'csv' ? body.format : 'auto',
            rawText: typeof body.rawText === 'string' ? body.rawText : undefined,
            data: body.data,
          }
        : { format: 'json', data: body }
    );
    if (result.insertedBusinesses > 0) {
      startMissingWebsiteSweepQueue();
      startContactCleanupQueue();
    }
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Errore durante importazione del file';
    res.status(400).json({ error: message });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Endpoint API non trovato' });
});

// Start Vite middleware in dev or serve dist/ in production
async function startServer(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`LeadAtlas Zero server listening on http://0.0.0.0:${PORT}`);
    try {
      initAutopilotAutoResume();
    } catch (err) {
      console.error('[Startup] initAutopilotAutoResume skipped:', err instanceof Error ? err.message : err);
    }
    try {
      initAutoDraftAutoStart();
    } catch (err) {
      console.error('[Startup] initAutoDraftAutoStart skipped:', err instanceof Error ? err.message : err);
    }
    try {
      startItalySalesGdprSweepQueue();
    } catch (err) {
      console.error('[Startup] startItalySalesGdprSweepQueue skipped:', err instanceof Error ? err.message : err);
    }
  });

  const gracefulShutdown = () => {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.once('SIGTERM', gracefulShutdown);
  process.once('SIGINT', gracefulShutdown);
}

startServer();
