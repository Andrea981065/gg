import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { db, getSetting, logOperation, mapBusinessRow, setSetting } from '../db.ts';
import { checkOllamaStatus, generatePersonalizedOutreach, resolveLocalCurrency } from './aiEngine.ts';
import { resolveAndPersistOwnerName, resolveLocalOwnerName } from './ownerExtractor.ts';
import { validateEmailWithDnsMx } from './contactValidator.ts';
import { sanitizeText } from './security.ts';
import { assertQuotaAvailable, recordQuotaUsage } from './zeroCostGuard.ts';
import {
  computeWarmupLimitForDay,
  getAdaptiveSendDelayMs,
  getConfiguredSmtpPool,
  getSmtpPoolTelemetry,
  isWarmupEnabled,
  pickNextAvailableSender,
  recordSenderFailure,
  recordSenderSuccess,
} from './smtpPool.ts';
import {
  buildCountrySqlCondition,
  canonicalizeCountry,
  groupAvailableCountries,
} from './countryNormalize.ts';
import type {
  AutoDraftQueueStatus,
  OutreachChannel,
  OutreachLanguageOption,
  OutreachMessage,
  OutreachPriceMode,
  SmtpStatusInfo,
  WarmupBatchFilters,
  WarmupBatchPlan,
} from '../../src/types.ts';

export function getSmtpStatus(): SmtpStatusInfo {
  return getSmtpPoolTelemetry();
}

export async function testSmtpConnection(): Promise<{
  ok: boolean;
  email: string;
  host?: string;
  message: string;
}> {
  const status = getSmtpPoolTelemetry();
  const botEmail = status.botEmail || 'catoenterprise1o@gmail.com';
  const pool = getConfiguredSmtpPool();
  if (pool.length === 0) {
    return {
      ok: false,
      email: botEmail,
      message: `Account collegato ${botEmail} in modalità Gmail 1-Clic. Per l'invio SMTP diretto dal server, imposta la App Password di ${botEmail} nel Secret server SMTP_PASS.`,
    };
  }

  const acc = pool[0];
  const transporter = nodemailer.createTransport({
    host: acc.host,
    port: acc.port,
    secure: acc.secure,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    auth: {
      user: acc.user,
      pass: acc.pass,
    },
  });
  try {
    await transporter.verify();
    logOperation('SMTP_VERIFY_OK', `Connessione SMTP verificata per ${acc.user} (${acc.host})`);
    return {
      ok: true,
      email: acc.user,
      host: acc.host,
      message: `Connessione SMTP attiva e verificata per ${acc.user} su ${acc.host}:${acc.port}.`,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Errore autenticazione SMTP';
    return {
      ok: false,
      email: acc.user,
      host: acc.host,
      message: `Verifica fallita per ${acc.user}: ${errMsg.slice(0, 180)}`,
    };
  } finally {
    try {
      transporter.close();
    } catch {
      // ignore
    }
  }
}

const VALID_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function resolveFilterCountries(filters?: WarmupBatchFilters): string[] {
  const collected: string[] = [];
  if (Array.isArray(filters?.countries)) {
    for (const c of filters.countries) {
      const clean = sanitizeText(c, 100);
      if (clean) collected.push(canonicalizeCountry(clean));
    }
  }
  const singleCountry = sanitizeText(filters?.country || '', 100);
  if (singleCountry) {
    collected.push(canonicalizeCountry(singleCountry));
  }
  return Array.from(new Set(collected)).slice(0, 50);
}

function buildWarmupFilterSql(filters?: WarmupBatchFilters): { whereSql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];

  const minScore = Number(filters?.minScore || 0);
  if (Number.isFinite(minScore) && minScore > 0) {
    clauses.push('b.lead_score >= ?');
    params.push(Math.min(100, Math.max(0, Math.round(minScore))));
  }

  const category = sanitizeText(filters?.businessCategory || '', 120);
  if (category) {
    clauses.push('TRIM(b.category) = ?');
    params.push(category);
  }

  const selectedCountries = resolveFilterCountries(filters);
  if (selectedCountries.length > 0) {
    const cond = buildCountrySqlCondition('b.country', selectedCountries);
    if (cond.sql) {
      clauses.push(cond.sql);
      params.push(...cond.params);
    }
  }

  const searchQuery = sanitizeText(filters?.searchQuery || '', 120).toLowerCase();
  if (searchQuery) {
    const like = `%${searchQuery}%`;
    clauses.push(
      '(LOWER(b.name) LIKE ? OR LOWER(b.city) LIKE ? OR LOWER(b.email) LIKE ? OR LOWER(b.category) LIKE ? OR LOWER(b.phone) LIKE ? OR LOWER(b.country) LIKE ?)'
    );
    params.push(like, like, like, like, like, like);
  }

  if (Array.isArray(filters?.businessIds) && filters.businessIds.length > 0) {
    const cleanIds = Array.from(
      new Set(filters.businessIds.map((id) => sanitizeText(id, 64)).filter(Boolean))
    ).slice(0, 200);
    if (cleanIds.length > 0) {
      const placeholders = cleanIds.map(() => '?').join(', ');
      clauses.push(`b.id IN (${placeholders})`);
      params.push(...cleanIds);
    }
  }

  const presenceScope = sanitizeText(filters?.presenceScope || '', 32);
  if (presenceScope === 'no_or_social') {
    clauses.push("b.presence_category IN ('A', 'B')");
  } else if (presenceScope === 'outdated_dfg') {
    clauses.push("b.presence_category IN ('D', 'E', 'F', 'G')");
  } else if (['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].includes(presenceScope)) {
    clauses.push('b.presence_category = ?');
    params.push(presenceScope);
  }

  return {
    whereSql: clauses.length > 0 ? ` AND ${clauses.join(' AND ')}` : '',
    params,
  };
}

function mapWarmupRowToMessage(r: Record<string, unknown>, forceApproved = false): OutreachMessage {
  return {
    id: String(r.id),
    business_id: String(r.business_id),
    business_name: String(r.business_name || ''),
    business_owner_name: String(r.business_owner_name || ''),
    business_city: String(r.business_city || ''),
    business_country: String(r.business_country || ''),
    business_email: String(r.business_email || '').trim(),
    business_phone: String(r.business_phone || ''),
    business_category: String(r.business_category || ''),
    business_sector: String(r.business_sector || ''),
    business_website: String(r.business_website || ''),
    business_lead_score: typeof r.business_lead_score === 'number' ? r.business_lead_score : undefined,
    business_presence_category: r.business_presence_category as OutreachMessage['business_presence_category'],
    channel: (r.channel || 'email') as OutreachChannel,
    subject: String(r.subject || ''),
    body: String(r.body || ''),
    language: String(r.language || 'it'),
    generation_mode: (r.generation_mode || 'rule_engine') as OutreachMessage['generation_mode'],
    status: (forceApproved ? 'approved' : r.status || 'pending_approval') as OutreachMessage['status'],
    gdpr_checked: forceApproved ? true : Boolean(r.gdpr_checked),
    human_approved: forceApproved ? true : Boolean(r.human_approved),
    follow_up_date: String(r.follow_up_date || ''),
    reply_notes: String(r.reply_notes || ''),
    error_message: String(r.error_message || ''),
    created_at: String(r.created_at || ''),
    sent_at: String(r.sent_at || ''),
  };
}

export function getWarmupBatchPlan(filters?: WarmupBatchFilters): WarmupBatchPlan {
  const smtp = getSmtpStatus();
  const botEmail = smtp.botEmail || 'catoenterprise1o@gmail.com';
  const todayKey = new Date().toISOString().slice(0, 10);

  let warmupDay = 1;
  let dailySafeCap = 40;
  let sentToday = 0;
  let remainingToday = 40;

  if (smtp.configured) {
    warmupDay = smtp.accounts?.[0]?.warmupDay || 1;
    dailySafeCap = smtp.totalDailyCapacity || 40;
    sentToday = smtp.totalSentToday || 0;
    remainingToday = smtp.totalRemainingToday || 0;
  } else {
    const priorRow = db
      .prepare(
        `SELECT COUNT(DISTINCT substr(sent_at, 1, 10)) as prior_days
         FROM outreach_messages
         WHERE channel != 'sales_call'
           AND status IN ('sent', 'replied')
           AND sent_at != ''
           AND substr(sent_at, 1, 10) < ?`
      )
      .get(todayKey) as { prior_days: number } | undefined;

    const todayRow = db
      .prepare(
        `SELECT COUNT(*) as c
         FROM outreach_messages
         WHERE channel != 'sales_call'
           AND status IN ('sent', 'replied')
           AND sent_at LIKE ?`
      )
      .get(`${todayKey}%`) as { c: number } | undefined;

    warmupDay = (priorRow?.prior_days || 0) + 1;
    dailySafeCap = isWarmupEnabled()
      ? computeWarmupLimitForDay(warmupDay, 140).effectiveDailyLimit
      : 140;
    sentToday = todayRow?.c || 0;
    remainingToday = Math.max(0, dailySafeCap - sentToday);
  }

  const { whereSql, params } = buildWarmupFilterSql(filters);

  const readyRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN m.status = 'approved' THEN 1 ELSE 0 END) as approved_count,
         SUM(CASE WHEN m.status IN ('draft', 'pending_approval') THEN 1 ELSE 0 END) as pending_count
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel != 'sales_call'
         AND m.status IN ('approved', 'pending_approval', 'draft')
         AND b.do_not_contact = 0
         AND b.crm_status != 'Da non ricontattare'
         AND TRIM(b.email) != ''
         AND b.email LIKE '%@%.%'
         ${whereSql}`
    )
    .get(...params) as { approved_count: number | null; pending_count: number | null };

  const selectedCountries = resolveFilterCountries(filters);
  const catCountryCond = buildCountrySqlCondition('b.country', selectedCountries);
  const catCountryWhere = catCountryCond.sql ? ` AND ${catCountryCond.sql}` : '';

  const availableCategories = db
    .prepare(
      `SELECT TRIM(b.category) as value, COUNT(*) as count
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel != 'sales_call'
         AND m.status IN ('approved', 'pending_approval', 'draft')
         AND b.do_not_contact = 0
         AND b.crm_status != 'Da non ricontattare'
         AND TRIM(b.email) != ''
         AND b.email LIKE '%@%.%'
         AND TRIM(b.category) != ''
         ${catCountryWhere}
       GROUP BY TRIM(b.category)
       ORDER BY count DESC
       LIMIT 60`
    )
    .all(...catCountryCond.params) as Array<{ value: string; count: number }>;

  const rawAvailableCountries = db
    .prepare(
      `SELECT TRIM(b.country) as value, COUNT(*) as count
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel != 'sales_call'
         AND m.status IN ('approved', 'pending_approval', 'draft')
         AND b.do_not_contact = 0
         AND b.crm_status != 'Da non ricontattare'
         AND TRIM(b.email) != ''
         AND b.email LIKE '%@%.%'
         AND TRIM(b.country) != ''
       GROUP BY TRIM(b.country)
       ORDER BY count DESC`
    )
    .all() as Array<{ value: string; count: number }>;

  const availableCountries = groupAvailableCountries(rawAvailableCountries);

  const approvedWithEmailCount = readyRow.approved_count || 0;
  const pendingWithEmailCount = readyRow.pending_count || 0;
  const readyWithEmailCount = approvedWithEmailCount + pendingWithEmailCount;

  const baseRecommended =
    warmupDay <= 1 && sentToday === 0
      ? 10
      : warmupDay <= 3
        ? 15
        : warmupDay <= 6
          ? 20
          : warmupDay <= 9
            ? 25
            : 35;

  const recommendedBatchSize =
    remainingToday <= 0
      ? 0
      : Math.max(1, Math.min(baseRecommended, remainingToday, Math.max(1, readyWithEmailCount)));

  return {
    botEmail,
    smtpConfigured: smtp.configured,
    warmupDay,
    dailySafeCap,
    sentToday,
    remainingToday,
    recommendedBatchSize,
    readyWithEmailCount,
    approvedWithEmailCount,
    pendingWithEmailCount,
    availableCategories,
    availableCountries,
  };
}

function queryWarmupCandidates(limit: number, filters?: WarmupBatchFilters): Array<Record<string, unknown>> {
  const { whereSql, params } = buildWarmupFilterSql(filters);
  const candidates = db
    .prepare(
      `SELECT m.*,
              b.name as business_name,
              b.owner_name as business_owner_name,
              b.city as business_city,
              b.country as business_country,
              b.email as business_email,
              b.phone as business_phone,
              b.category as business_category,
              b.sector as business_sector,
              b.website_url as business_website,
              b.lead_score as business_lead_score,
              b.presence_category as business_presence_category
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel != 'sales_call'
         AND m.status IN ('approved', 'pending_approval', 'draft')
         AND b.do_not_contact = 0
         AND b.crm_status != 'Da non ricontattare'
         AND TRIM(b.email) != ''
         AND b.email LIKE '%@%.%'
         ${whereSql}
       ORDER BY
         CASE WHEN m.status = 'approved' THEN 0 ELSE 1 END ASC,
         b.lead_score DESC,
         m.created_at ASC
       LIMIT ?`
    )
    .all(...params, limit * 3) as Array<Record<string, unknown>>;

  return candidates
    .filter((r) => VALID_EMAIL_RE.test(String(r.business_email || '').trim()))
    .slice(0, limit);
}

const LEGACY_TEMPLATE_MARKERS_RE =
  /COME ABBIAMO VISTO|COME POSSIAMO MIGLIORARE|DETTAGLIO STIMA E CONTO TOTALE|HOW WE CURRENTLY SEE|HOW WE OBSERVED YOUR WEBSITE|TRANSPARENT PRICE BREAKDOWN|COMMENT NOUS AVONS|WIE WIR IHR|KOSTENAUFSCHLÜSSELUNG|CÓMO HEMOS VISTO|COMO VIMOS|COMO ANALISÁMOS|mi chiamo Cato Enterprise e analizzo|Wikidata SPARQL|width=device-width|APP\/Software:|intestazione principale <h1>/i;

export async function previewWarmupBatch(params: {
  batchSize: number;
  filters?: WarmupBatchFilters;
}): Promise<{
  count: number;
  messages: OutreachMessage[];
  plan: WarmupBatchPlan;
  error?: string;
}> {
  const plan = getWarmupBatchPlan(params.filters);
  const requested = Math.max(1, Math.min(2000, Math.round(Number(params.batchSize) || 10)));

  const pickedRows = queryWarmupCandidates(requested, params.filters);
  if (pickedRows.length === 0) {
    return {
      count: 0,
      messages: [],
      plan,
      error: 'Nessuna azienda con bozza ed email valida corrisponde ai filtri selezionati.',
    };
  }

  const getBizStmt = db.prepare('SELECT * FROM businesses WHERE id = ?');
  const updateMsgStmt = db.prepare('UPDATE outreach_messages SET subject = ?, body = ? WHERE id = ?');

  const messages = await Promise.all(
    pickedRows.map(async (r, idx) => {
      const msg = mapWarmupRowToMessage(r, false);
      const bizRow = getBizStmt.get(msg.business_id) as Record<string, unknown> | undefined;
      if (!bizRow) return msg;

      const biz = mapBusinessRow(bizRow);
      const ownerName = await resolveAndPersistOwnerName(biz, { allowWebFetch: idx < 25 });
      if (ownerName) {
        msg.business_owner_name = ownerName;
      }

      const botPhone = (getSetting('sender_phone', '324 543 6327') || '324 543 6327').trim();
      const expectedCurrency = resolveLocalCurrency(biz.country, biz.city);
      const needsCurrencyUpgrade = expectedCurrency.code !== 'EUR' && msg.body.includes('€');
      const needsNaturalUpgrade =
        msg.generation_mode !== 'manual' &&
        (LEGACY_TEMPLATE_MARKERS_RE.test(msg.body) ||
          needsCurrencyUpgrade ||
          (botPhone && !msg.body.includes(botPhone)) ||
          (ownerName && !msg.body.toLowerCase().includes(ownerName.toLowerCase())));

      if (needsNaturalUpgrade) {
        const fresh = await generatePersonalizedOutreach(biz, (msg.language || 'auto') as OutreachLanguageOption, {
          skipOllama: true,
        });
        msg.subject = fresh.subject;
        msg.body = fresh.body;
        updateMsgStmt.run(fresh.subject, fresh.body, msg.id);
      }

      return msg;
    })
  );

  return {
    count: messages.length,
    messages,
    plan,
  };
}

export async function prepareAndSendWarmupBatch(params: {
  batchSize: number;
  gdprChecked: boolean;
  filters?: WarmupBatchFilters;
  messageIds?: string[];
}): Promise<{
  mode: 'smtp' | 'gmail_guided';
  count: number;
  messages: OutreachMessage[];
  plan: WarmupBatchPlan;
  error?: string;
}> {
  const planBefore = getWarmupBatchPlan(params.filters);

  if (!params.gdprChecked) {
    return {
      mode: planBefore.smtpConfigured ? 'smtp' : 'gmail_guided',
      count: 0,
      messages: [],
      plan: planBefore,
      error: 'Conferma la verifica GDPR e l’approvazione manuale prima di inviare il blocco.',
    };
  }

  const requested = Math.max(1, Math.min(2000, Math.round(Number(params.batchSize) || 10)));

  let pickedRows: Array<Record<string, unknown>>;
  if (params.messageIds && params.messageIds.length > 0) {
    const cleanIds = Array.from(new Set(params.messageIds.map((id) => sanitizeText(id, 64)).filter(Boolean))).slice(0, 2000);
    if (cleanIds.length === 0) {
      pickedRows = [];
    } else {
      const placeholders = cleanIds.map(() => '?').join(',');
      pickedRows = (
        db
          .prepare(
            `SELECT m.*,
                    b.name as business_name,
                    b.owner_name as business_owner_name,
                    b.city as business_city,
                    b.country as business_country,
                    b.email as business_email,
                    b.phone as business_phone,
                    b.category as business_category,
                    b.sector as business_sector,
                    b.website_url as business_website,
                    b.lead_score as business_lead_score,
                    b.presence_category as business_presence_category
             FROM outreach_messages m
             JOIN businesses b ON b.id = m.business_id
             WHERE m.id IN (${placeholders})
               AND m.channel != 'sales_call'
               AND m.status IN ('approved', 'pending_approval', 'draft')
               AND b.do_not_contact = 0
               AND b.crm_status != 'Da non ricontattare'
               AND TRIM(b.email) != ''
               AND b.email LIKE '%@%.%'`
          )
          .all(...cleanIds) as Array<Record<string, unknown>>
      ).filter((r) => VALID_EMAIL_RE.test(String(r.business_email || '').trim()));
    }
  } else {
    pickedRows = queryWarmupCandidates(requested, params.filters);
  }

  if (pickedRows.length === 0) {
    return {
      mode: planBefore.smtpConfigured ? 'smtp' : 'gmail_guided',
      count: 0,
      messages: [],
      plan: planBefore,
      error: 'Nessuna bozza pronta con indirizzo email valido corrisponde ai filtri selezionati.',
    };
  }

  const botPhone = (getSetting('sender_phone', '324 543 6327') || '324 543 6327').trim();
  const getBizStmt = db.prepare('SELECT * FROM businesses WHERE id = ?');
  const updateMsgStmt = db.prepare('UPDATE outreach_messages SET subject = ?, body = ? WHERE id = ?');
  const approveStmt = db.prepare(
    `UPDATE outreach_messages
     SET gdpr_checked = 1, human_approved = 1, status = 'approved'
     WHERE id = ? AND status IN ('draft', 'pending_approval', 'approved')`
  );

  const pickedMessages: OutreachMessage[] = [];
  for (const r of pickedRows) {
    const msg = mapWarmupRowToMessage(r, true);
    const bizRow = getBizStmt.get(msg.business_id) as Record<string, unknown> | undefined;
    if (bizRow) {
      const biz = mapBusinessRow(bizRow);
      const ownerName = resolveLocalOwnerName(biz);
      if (ownerName) msg.business_owner_name = ownerName;
      const expectedCurrency = resolveLocalCurrency(biz.country, biz.city);
      const needsCurrencyUpgrade = expectedCurrency.code !== 'EUR' && msg.body.includes('€');
      const needsUpgrade =
        msg.generation_mode !== 'manual' &&
        (LEGACY_TEMPLATE_MARKERS_RE.test(msg.body) ||
          needsCurrencyUpgrade ||
          (botPhone && !msg.body.includes(botPhone)) ||
          (ownerName && !msg.body.toLowerCase().includes(ownerName.toLowerCase())));
      if (needsUpgrade) {
        const fresh = await generatePersonalizedOutreach(biz, (msg.language || 'auto') as OutreachLanguageOption, {
          skipOllama: true,
        });
        msg.subject = fresh.subject;
        msg.body = fresh.body;
        updateMsgStmt.run(fresh.subject, fresh.body, msg.id);
      }
    }
    approveStmt.run(msg.id);
    pickedMessages.push(msg);
  }

  const pickedIds = pickedMessages.map((m) => m.id);

  if (planBefore.smtpConfigured) {
    const sendRes = await enqueueBulkSmtpSend(pickedIds, { bypassAdvisoryLimit: true });
    logOperation(
      'WARMUP_BATCH_SMTP',
      `Avviato invio blocco da ${sendRes.queuedCount} email via SMTP (${planBefore.botEmail}, giorno ${planBefore.warmupDay})`
    );
    return {
      mode: 'smtp',
      count: sendRes.queuedCount,
      messages: pickedMessages,
      plan: getWarmupBatchPlan(params.filters),
      error: sendRes.error,
    };
  }

  logOperation(
    'WARMUP_BATCH_GUIDED',
    `Preparato invio in blocco da ${pickedMessages.length} email pronte su ${planBefore.botEmail} (giorno ${planBefore.warmupDay})`
  );
  return {
    mode: 'gmail_guided',
    count: pickedMessages.length,
    messages: pickedMessages,
    plan: getWarmupBatchPlan(params.filters),
  };
}

export async function generateBulkOutreachDrafts(params: {
  businessIds: string[];
  language: OutreachLanguageOption;
  channel: OutreachChannel;
  priceMode?: OutreachPriceMode;
}): Promise<{ createdCount: number; skippedCount: number }> {
  const uniqueIds = Array.from(new Set(params.businessIds.map((id) => sanitizeText(id, 64)).filter(Boolean))).slice(0, 2000);
  let createdCount = 0;
  let skippedCount = 0;

  const ollamaStatus = await checkOllamaStatus();
  const skipOllama = !ollamaStatus.available;

  const selectBizStmt = db.prepare('SELECT * FROM businesses WHERE id = ?');
  const existingMsgStmt = db.prepare(
    "SELECT id FROM outreach_messages WHERE business_id = ? AND channel != 'sales_call' AND status IN ('draft', 'pending_approval', 'approved', 'queued', 'sent', 'replied') LIMIT 1"
  );
  const insertMsgStmt = db.prepare(
    `INSERT INTO outreach_messages (id, business_id, channel, subject, body, language, generation_mode, status, gdpr_checked, human_approved, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_approval', 0, 0, ?)`
  );
  const updateCrmStmt = db.prepare(
    "UPDATE businesses SET crm_status = 'In attesa di approvazione', updated_at = ? WHERE id = ? AND crm_status IN ('Nuovo lead', 'Analizzato', 'Da analizzare', 'Contatto preparato')"
  );

  for (const bizId of uniqueIds) {
    const row = selectBizStmt.get(bizId) as Record<string, unknown> | undefined;
    if (!row) {
      skippedCount += 1;
      continue;
    }
    const business = mapBusinessRow(row);
    if (business.do_not_contact || business.crm_status === 'Da non ricontattare') {
      skippedCount += 1;
      continue;
    }

    const existingMsg = existingMsgStmt.get(bizId) as { id: string } | undefined;
    if (existingMsg) {
      skippedCount += 1;
      continue;
    }

    const generated = await generatePersonalizedOutreach(business, params.language, {
      priceMode: params.priceMode || 'auto',
      skipOllama,
    });
    const msgId = crypto.randomUUID();
    const now = new Date().toISOString();

    insertMsgStmt.run(
      msgId,
      business.id,
      params.channel,
      generated.subject,
      generated.body,
      generated.languageUsed,
      generated.generationMode,
      now
    );

    updateCrmStmt.run(now, business.id);
    createdCount += 1;
  }

  logOperation(
    'BULK_OUTREACH_DRAFT',
    `Generate ${createdCount} bozze personalizzate in blocco (${skippedCount} saltate o già presenti)`
  );
  return { createdCount, skippedCount };
}

// Persistent Non-Blocking Background Auto-Drafting Queue (A+ & A first, NEVER auto-sends)
let autoDraftRunning = false;
let autoDraftPaused = false;
let autoDraftStopRequested = false;
let autoDraftProcessed = 0;
let autoDraftCreated = 0;
let autoDraftSkipped = 0;
let autoDraftCurrentName = '';
let autoDraftLanguage: OutreachLanguageOption = 'auto';
let autoDraftPriceMode: OutreachPriceMode = 'auto';

function countAutoDraftMetrics(): {
  pendingTotal: number;
  pendingAPlus: number;
  pendingCatA: number;
  totalEligible: number;
  totalPrepared: number;
} {
  const row = db
    .prepare(
      `SELECT
         COUNT(*) as totalEligible,
         SUM(CASE WHEN EXISTS (
           SELECT 1 FROM outreach_messages m
           WHERE m.business_id = b.id
             AND m.channel != 'sales_call'
             AND m.status IN ('draft', 'pending_approval', 'approved', 'queued', 'sent', 'replied')
         ) THEN 1 ELSE 0 END) as totalPrepared,
         SUM(CASE WHEN b.lead_score > 95 AND NOT EXISTS (
           SELECT 1 FROM outreach_messages m
           WHERE m.business_id = b.id
             AND m.channel != 'sales_call'
             AND m.status IN ('draft', 'pending_approval', 'approved', 'queued', 'sent', 'replied')
         ) THEN 1 ELSE 0 END) as pendingAPlus,
         SUM(CASE WHEN b.presence_category = 'A' AND NOT EXISTS (
           SELECT 1 FROM outreach_messages m
           WHERE m.business_id = b.id
             AND m.channel != 'sales_call'
             AND m.status IN ('draft', 'pending_approval', 'approved', 'queued', 'sent', 'replied')
         ) THEN 1 ELSE 0 END) as pendingCatA
       FROM businesses b
       WHERE b.do_not_contact = 0 AND b.crm_status != 'Da non ricontattare'`
    )
    .get() as {
    totalEligible: number;
    totalPrepared: number | null;
    pendingAPlus: number | null;
    pendingCatA: number | null;
  };

  const totalEligible = row.totalEligible || 0;
  const totalPrepared = row.totalPrepared || 0;
  return {
    totalEligible,
    totalPrepared,
    pendingTotal: Math.max(0, totalEligible - totalPrepared),
    pendingAPlus: row.pendingAPlus || 0,
    pendingCatA: row.pendingCatA || 0,
  };
}

export function getAutoDraftQueueStatus(): AutoDraftQueueStatus {
  const counts = countAutoDraftMetrics();
  return {
    running: autoDraftRunning,
    paused: autoDraftPaused,
    processed: autoDraftProcessed,
    createdCount: autoDraftCreated,
    skippedCount: autoDraftSkipped,
    pendingTotal: counts.pendingTotal,
    pendingAPlus: counts.pendingAPlus,
    pendingCatA: counts.pendingCatA,
    totalEligible: counts.totalEligible,
    totalPrepared: counts.totalPrepared,
    currentBusinessName: autoDraftCurrentName,
    language: autoDraftLanguage,
    priceMode: autoDraftPriceMode,
  };
}

async function runAutoDraftWorker(): Promise<void> {
  const ollamaStatus = await checkOllamaStatus();
  const skipOllama = !ollamaStatus.available;

  const insertMsgStmt = db.prepare(
    `INSERT INTO outreach_messages (id, business_id, channel, subject, body, language, generation_mode, status, gdpr_checked, human_approved, created_at)
     VALUES (?, ?, 'email', ?, ?, ?, ?, 'pending_approval', 0, 0, ?)`
  );
  const updateCrmStmt = db.prepare(
    "UPDATE businesses SET crm_status = 'In attesa di approvazione', updated_at = ? WHERE id = ? AND crm_status IN ('Nuovo lead', 'Analizzato', 'Da analizzare', 'Contatto preparato')"
  );

  try {
    while (!autoDraftStopRequested) {
      if (autoDraftPaused) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }

      const batch = db
        .prepare(
          `SELECT b.*
           FROM businesses b
           WHERE b.do_not_contact = 0
             AND b.crm_status != 'Da non ricontattare'
             AND NOT EXISTS (
               SELECT 1 FROM outreach_messages m
               WHERE m.business_id = b.id
                 AND m.channel != 'sales_call'
                 AND m.status IN ('draft', 'pending_approval', 'approved', 'queued', 'sent', 'replied')
             )
           ORDER BY
             CASE
               WHEN b.lead_score > 95 THEN 0
               WHEN b.presence_category = 'A' THEN 1
               ELSE 2
             END ASC,
             CASE WHEN b.email != '' THEN 0 ELSE 1 END ASC,
             b.lead_score DESC,
             b.updated_at DESC
           LIMIT 40`
        )
        .all() as Array<Record<string, unknown>>;

      if (batch.length === 0) break;

      const generatedBatch: Array<{
        bizId: string;
        bizName: string;
        subject: string;
        body: string;
        lang: string;
        mode: string;
      }> = [];

      for (const row of batch) {
        if (autoDraftStopRequested) break;
        const biz = mapBusinessRow(row);
        autoDraftCurrentName = biz.name;
        try {
          const gen = await generatePersonalizedOutreach(biz, autoDraftLanguage, {
            priceMode: autoDraftPriceMode,
            skipOllama,
          });
          generatedBatch.push({
            bizId: biz.id,
            bizName: biz.name,
            subject: gen.subject,
            body: gen.body,
            lang: gen.languageUsed,
            mode: gen.generationMode,
          });
        } catch {
          autoDraftSkipped += 1;
        }
        autoDraftProcessed += 1;
      }

      if (generatedBatch.length > 0) {
        const now = new Date().toISOString();
        const commitBatch = db.transaction(() => {
          for (const item of generatedBatch) {
            insertMsgStmt.run(
              crypto.randomUUID(),
              item.bizId,
              item.subject,
              item.body,
              item.lang,
              item.mode,
              now
            );
            updateCrmStmt.run(now, item.bizId);
            autoDraftCreated += 1;
          }
        });
        commitBatch();
      }

      // Cooperative yield so Express HTTP & backup endpoints stay responsive
      await new Promise((resolve) => setTimeout(resolve, 60));
    }

    if (autoDraftCreated > 0) {
      logOperation(
        'AUTO_DRAFT_QUEUE',
        `Preparate automaticamente ${autoDraftCreated} bozze personalizzate in stato Da approvare (nessun invio automatico)`
      );
    }
  } finally {
    autoDraftRunning = false;
    autoDraftPaused = false;
    autoDraftStopRequested = false;
    autoDraftCurrentName = '';
  }
}

export function startAutoDraftQueue(opts?: {
  language?: OutreachLanguageOption;
  priceMode?: OutreachPriceMode;
}): AutoDraftQueueStatus {
  if (opts?.language) autoDraftLanguage = opts.language;
  if (opts?.priceMode) autoDraftPriceMode = opts.priceMode;
  setSetting('auto_draft_enabled', 'true');

  if (autoDraftRunning) {
    autoDraftPaused = false;
    return getAutoDraftQueueStatus();
  }

  const counts = countAutoDraftMetrics();
  if (counts.pendingTotal === 0) {
    return getAutoDraftQueueStatus();
  }

  autoDraftRunning = true;
  autoDraftPaused = false;
  autoDraftStopRequested = false;
  autoDraftProcessed = 0;
  autoDraftCreated = 0;
  autoDraftSkipped = 0;
  autoDraftCurrentName = '';

  runAutoDraftWorker();
  return getAutoDraftQueueStatus();
}

export function pauseAutoDraftQueue(): AutoDraftQueueStatus {
  if (autoDraftRunning) autoDraftPaused = true;
  return getAutoDraftQueueStatus();
}

export function resumeAutoDraftQueue(): AutoDraftQueueStatus {
  if (autoDraftRunning) autoDraftPaused = false;
  return getAutoDraftQueueStatus();
}

export function stopAutoDraftQueue(): AutoDraftQueueStatus {
  setSetting('auto_draft_enabled', 'false');
  autoDraftStopRequested = true;
  autoDraftPaused = false;
  return getAutoDraftQueueStatus();
}

let legacyUpgradeRunning = false;

async function upgradeLegacyBotDraftsInBackground(): Promise<void> {
  if (legacyUpgradeRunning) return;
  if (getSetting('natural_copy_v5_migrated', 'false') === 'true') return;
  legacyUpgradeRunning = true;

  try {
    const botPhone = (getSetting('sender_phone', '324 543 6327') || '324 543 6327').trim() || '324 543 6327';
    const phonePattern = `%${botPhone}%`;
    const selectBatch = db.prepare(
      `SELECT m.id, m.language, m.business_id
       FROM outreach_messages m
       JOIN businesses b ON b.id = m.business_id
       WHERE m.channel != 'sales_call'
         AND m.generation_mode != 'manual'
         AND m.status IN ('draft', 'pending_approval', 'approved')
         AND (
           m.body NOT LIKE ?
           OR (
             m.body LIKE '%€%'
             AND LOWER(TRIM(b.country)) NOT IN (
               'italia','italy','san marino','germania','germany','deutschland',
               'francia','france','austria','österreich','osterreich','spagna','spain','españa','espana',
               'portogallo','portugal','paesi bassi','nederland','netherlands',
               'belgio','belgium','belgië / belgique / belgien','irlanda','ireland','éire / ireland',
               'finlandia','finland','suomi','lussemburgo','luxembourg','lëtzebuerg','grecia','greece'
             )
           )
           OR m.body LIKE '%COME ABBIAMO VISTO%'
           OR m.body LIKE '%HOW WE CURRENTLY SEE%'
           OR m.body LIKE '%HOW WE OBSERVED YOUR WEBSITE%'
           OR m.body LIKE '%COMMENT NOUS AVONS%'
           OR m.body LIKE '%WIE WIR IHR%'
           OR m.body LIKE '%CÓMO HEMOS VISTO%'
           OR m.body LIKE '%COMO VIMOS%'
           OR m.body LIKE '%COMO ANALISÁMOS%'
           OR m.body LIKE '%mi chiamo Cato Enterprise e analizzo%'
           OR m.body LIKE '%Wikidata SPARQL%'
           OR m.body LIKE '%width=device-width%'
           OR m.body LIKE '%APP/Software:%'
           OR m.body LIKE '%<h1>%'
         )
       LIMIT 250`
    );
    const selectBiz = db.prepare('SELECT * FROM businesses WHERE id = ?');
    const updateMsg = db.prepare('UPDATE outreach_messages SET subject = ?, body = ? WHERE id = ?');
    const updateOwner = db.prepare("UPDATE businesses SET owner_name = ? WHERE id = ? AND (owner_name IS NULL OR owner_name = '')");

    while (true) {
      const rows = selectBatch.all(phonePattern) as Array<{ id: string; language: string; business_id: string }>;
      if (rows.length === 0) {
        setSetting('natural_copy_v5_migrated', 'true');
        break;
      }

      const generatedList: Array<{ id: string; subject: string; body: string; bizId: string; ownerName: string }> = [];
      for (const r of rows) {
        const bizRow = selectBiz.get(r.business_id) as Record<string, unknown> | undefined;
        if (!bizRow) {
          generatedList.push({ id: r.id, subject: '', body: '', bizId: '', ownerName: '' });
          continue;
        }
        const biz = mapBusinessRow(bizRow);
        const ownerName = resolveLocalOwnerName(biz);
        if (ownerName && !biz.owner_name) biz.owner_name = ownerName;
        const fresh = await generatePersonalizedOutreach(biz, (r.language || 'auto') as OutreachLanguageOption, {
          skipOllama: true,
        });
        generatedList.push({
          id: r.id,
          subject: fresh.subject,
          body: fresh.body,
          bizId: biz.id,
          ownerName,
        });
      }

      const tx = db.transaction(() => {
        for (const item of generatedList) {
          if (!item.subject) continue;
          updateMsg.run(item.subject, item.body, item.id);
          if (item.ownerName && item.bizId) {
            updateOwner.run(item.ownerName, item.bizId);
          }
        }
      });
      tx();

      await new Promise((resolve) => setTimeout(resolve, 35));
    }
  } finally {
    legacyUpgradeRunning = false;
  }
}

export function initAutoDraftAutoStart(): void {
  upgradeLegacyBotDraftsInBackground();
  const enabled = getSetting('auto_draft_enabled', 'true') !== 'false';
  if (!enabled) return;
  const counts = countAutoDraftMetrics();
  if (counts.pendingTotal > 0 && !autoDraftRunning) {
    startAutoDraftQueue({ language: 'auto', priceMode: 'auto' });
  }
}

export function approveBulkOutreachMessages(messageIds: string[], gdprChecked: boolean): { approvedCount: number } {
  if (!gdprChecked) {
    return { approvedCount: 0 };
  }
  const uniqueIds = Array.from(new Set(messageIds.map((id) => sanitizeText(id, 64)).filter(Boolean))).slice(0, 2000);
  let approvedCount = 0;

  const stmt = db.prepare(
    `UPDATE outreach_messages
     SET gdpr_checked = 1, human_approved = 1, status = 'approved'
     WHERE id = ?
       AND status IN ('draft', 'pending_approval')
       AND business_id IN (SELECT id FROM businesses WHERE do_not_contact = 0)`
  );

  for (const id of uniqueIds) {
    const info = stmt.run(id);
    if (info.changes > 0) approvedCount += 1;
  }

  logOperation('BULK_APPROVAL', `${approvedCount} messaggi verificati GDPR e approvati in blocco`);
  return { approvedCount };
}

let smtpQueueRunning = false;
let smtpQueueBypassAdvisory = false;

export async function enqueueBulkSmtpSend(
  messageIds: string[],
  opts?: { bypassAdvisoryLimit?: boolean }
): Promise<{
  queuedCount: number;
  skippedCount: number;
  error?: string;
}> {
  const bypassAdvisory = Boolean(opts?.bypassAdvisoryLimit);
  if (bypassAdvisory) {
    smtpQueueBypassAdvisory = true;
  }

  const smtp = getSmtpStatus();
  if (!smtp.configured) {
    return {
      queuedCount: 0,
      skippedCount: messageIds.length,
      error: 'Configurazione SMTP non presente sul server (imposta SMTP_HOST, SMTP_USER, SMTP_PASS o il pool multi-mittente SMTP_HOST_1..20). Puoi comunque esportare il CSV.',
    };
  }

  if (!bypassAdvisory && (smtp.totalRemainingToday || 0) <= 0) {
    return {
      queuedCount: 0,
      skippedCount: messageIds.length,
      error: `Limite consigliato raggiunto per oggi (${smtp.totalSentToday}/${smtp.totalDailyCapacity}). Puoi comunque forzare l'invio usando "Invia in Blocco".`,
    };
  }

  if (!bypassAdvisory) {
    const quota = assertQuotaAvailable('smtp_free');
    if (!quota.allowed) {
      return { queuedCount: 0, skippedCount: messageIds.length, error: quota.reason };
    }
  }

  const uniqueIds = Array.from(new Set(messageIds.map((id) => sanitizeText(id, 64)).filter(Boolean))).slice(0, 2000);
  let queuedCount = 0;
  let skippedCount = 0;

  for (const id of uniqueIds) {
    const row = db
      .prepare(
        `SELECT m.id, m.status, m.gdpr_checked, m.human_approved, b.email, b.do_not_contact
         FROM outreach_messages m
         JOIN businesses b ON b.id = m.business_id
         WHERE m.id = ?`
      )
      .get(id) as
      | { id: string; status: string; gdpr_checked: number; human_approved: number; email: string; do_not_contact: number }
      | undefined;

    if (
      !row ||
      row.do_not_contact ||
      !row.gdpr_checked ||
      !row.human_approved ||
      !row.email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email.trim()) ||
      !['approved', 'error'].includes(row.status)
    ) {
      skippedCount += 1;
      continue;
    }

    const emailCheck = await validateEmailWithDnsMx(row.email);
    if (!emailCheck.valid && !emailCheck.transientDnsError) {
      db.prepare("UPDATE outreach_messages SET status = 'error', error_message = ? WHERE id = ?").run(
        emailCheck.reason || 'Email non valida o senza server di posta DNS MX',
        id
      );
      skippedCount += 1;
      continue;
    }

    db.prepare("UPDATE outreach_messages SET status = 'queued', error_message = '' WHERE id = ?").run(id);
    queuedCount += 1;
  }

  if (queuedCount > 0 && !smtpQueueRunning) {
    processSmtpQueue();
  }

  logOperation(
    'BULK_SMTP_QUEUE',
    `Accodati ${queuedCount} invii email in rotazione su ${smtp.poolCount || 1} server SMTP (${skippedCount} esclusi per mancanza email o approvazione)`
  );
  return { queuedCount, skippedCount };
}

async function processSmtpQueue(): Promise<void> {
  if (smtpQueueRunning) return;
  smtpQueueRunning = true;

  const transporterCache = new Map<string, ReturnType<typeof nodemailer.createTransport>>();
  const retriedMessages = new Set<string>();
  let lastSenderKey = '';

  try {
    const pool = getConfiguredSmtpPool();
    const poolCount = pool.length;

    while (true) {
      const next = db
        .prepare(
          `SELECT m.*, b.email as recipient_email, b.name as business_name, b.do_not_contact
           FROM outreach_messages m
           JOIN businesses b ON b.id = m.business_id
           WHERE m.status = 'queued'
           ORDER BY m.created_at ASC
           LIMIT 1`
        )
        .get() as
        | {
            id: string;
            business_id: string;
            subject: string;
            body: string;
            recipient_email: string;
            business_name: string;
            do_not_contact: number;
            gdpr_checked: number;
            human_approved: number;
          }
        | undefined;

      if (!next) break;

      if (!smtpQueueBypassAdvisory) {
        const quota = assertQuotaAvailable('smtp_free');
        if (!quota.allowed) {
          db.prepare("UPDATE outreach_messages SET status = 'approved', error_message = ? WHERE status = 'queued'").run(
            quota.reason || 'Quota giornaliera pool SMTP raggiunta'
          );
          break;
        }
      }

      if (next.do_not_contact || !next.gdpr_checked || !next.human_approved || !next.recipient_email) {
        db.prepare("UPDATE outreach_messages SET status = 'cancelled', error_message = ? WHERE id = ?").run(
          'Bloccato da controllo GDPR/destinatario',
          next.id
        );
        continue;
      }

      const picked = pickNextAvailableSender(lastSenderKey, smtpQueueBypassAdvisory);
      if (!picked) {
        db.prepare("UPDATE outreach_messages SET status = 'approved', error_message = ? WHERE status = 'queued'").run(
          'Tutti i mittenti nel pool sono momentaneamente in cooldown provider per evitare blocchi spam.'
        );
        break;
      }

      const { account, senderKey } = picked;
      lastSenderKey = senderKey;

      let transporter = transporterCache.get(senderKey);
      if (!transporter) {
        transporter = nodemailer.createTransport({
          host: account.host,
          port: account.port,
          secure: account.secure,
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 15000,
          auth: {
            user: account.user,
            pass: account.pass,
          },
        });
        transporterCache.set(senderKey, transporter);
      }

      try {
        await transporter.sendMail({
          from: account.from,
          to: next.recipient_email.trim(),
          subject: next.subject,
          text: next.body,
        });
        recordQuotaUsage('smtp_free');
        recordSenderSuccess(senderKey);

        const now = new Date().toISOString();
        db.prepare("UPDATE outreach_messages SET status = 'sent', sent_at = ?, error_message = '' WHERE id = ?").run(
          now,
          next.id
        );
        db.prepare("UPDATE businesses SET crm_status = 'Contattato', updated_at = ? WHERE id = ?").run(
          now,
          next.business_id
        );
        logOperation(
          'SMTP_SENT',
          `Email inviata a ${next.business_name} (${next.recipient_email}) via ${account.label}`,
          next.id
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Errore SMTP';
        const failInfo = recordSenderFailure(senderKey, msg);

        // If a provider hit a quota/throttle limit and we have another sender available, re-queue once so the pool auto-switches seamlessly
        const fallbackAvailable = Boolean(pickNextAvailableSender(senderKey));
        if (failInfo.isQuotaOrThrottle && fallbackAvailable && !retriedMessages.has(next.id)) {
          retriedMessages.add(next.id);
          db.prepare("UPDATE outreach_messages SET status = 'queued', error_message = ? WHERE id = ?").run(
            `Failover automatico da ${account.label}: ${msg.slice(0, 180)}`,
            next.id
          );
        } else {
          db.prepare("UPDATE outreach_messages SET status = 'error', error_message = ? WHERE id = ?").run(
            `[${account.label}] ${msg}`.slice(0, 300),
            next.id
          );
          logOperation('SMTP_ERROR', `Errore invio a ${next.business_name} (${account.label}): ${msg.slice(0, 120)}`, next.id);
        }
      }

      const delayMs = getAdaptiveSendDelayMs(account.providerType, poolCount);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  } finally {
    for (const tr of transporterCache.values()) {
      try {
        tr.close();
      } catch {
        // ignore close errors
      }
    }
    smtpQueueRunning = false;
  }
}

function escapeCsvCell(raw: unknown): string {
  let val = String(raw ?? '');
  // Neutralize CSV formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(val)) {
    val = `'${val}`;
  }
  return `"${val.replace(/"/g, '""')}"`;
}

export function buildSafeOutreachCsv(messageIds?: string[]): string {
  let rows: Array<Record<string, unknown>>;
  if (messageIds && messageIds.length > 0) {
    const cleanIds = messageIds.map((id) => sanitizeText(id, 64)).filter(Boolean);
    const placeholders = cleanIds.map(() => '?').join(',');
    rows = db
      .prepare(
        `SELECT m.*, b.name as business_name, b.city, b.country, b.email as business_email,
                b.website_url, b.recommended_service, b.price_min_eur, b.price_max_eur, b.lead_score
         FROM outreach_messages m
         JOIN businesses b ON b.id = m.business_id
         WHERE m.id IN (${placeholders}) AND b.do_not_contact = 0
         ORDER BY b.lead_score DESC`
      )
      .all(...cleanIds) as Array<Record<string, unknown>>;
  } else {
    rows = db
      .prepare(
        `SELECT m.*, b.name as business_name, b.city, b.country, b.email as business_email,
                b.website_url, b.recommended_service, b.price_min_eur, b.price_max_eur, b.lead_score
         FROM outreach_messages m
         JOIN businesses b ON b.id = m.business_id
         WHERE m.channel != 'sales_call'
           AND m.status IN ('approved', 'pending_approval', 'sent')
           AND b.do_not_contact = 0
         ORDER BY b.lead_score DESC`
      )
      .all() as Array<Record<string, unknown>>;
  }

  const header = [
    'ID_Messaggio',
    'Azienda',
    'Citta',
    'Paese',
    'Email_Destinatario',
    'Sito_Web',
    'Servizio_Consigliato',
    'Prezzo_Min_EUR',
    'Prezzo_Max_EUR',
    'Lead_Score',
    'Stato_Messaggio',
    'GDPR_Verificato',
    'Approvazione_Umana',
    'Oggetto_Email',
    'Corpo_Email',
  ];

  const lines = [header.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.business_name,
        r.city,
        r.country,
        r.business_email,
        r.website_url,
        r.recommended_service,
        r.price_min_eur,
        r.price_max_eur,
        r.lead_score,
        r.status,
        r.gdpr_checked ? 'SI' : 'NO',
        r.human_approved ? 'SI' : 'NO',
        r.subject,
        r.body,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function buildSafeBusinessesCsv(): string {
  const rows = db
    .prepare(
      `SELECT id, name, category, sector, country, city, postal_code, address,
              website_url, presence_category, website_score, recommended_service,
              price_min_eur, price_max_eur, lead_score, email, phone,
              facebook_url, instagram_url, crm_status, do_not_contact, source, created_at
       FROM businesses
       ORDER BY lead_score DESC, created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const header = [
    'ID_Azienda',
    'Nome',
    'Categoria',
    'Settore',
    'Paese',
    'Citta',
    'CAP',
    'Indirizzo',
    'Sito_Web',
    'Presenza_Web',
    'Punteggio_Sito',
    'Servizio_Consigliato',
    'Prezzo_Min_EUR',
    'Prezzo_Max_EUR',
    'Lead_Score',
    'Email',
    'Telefono',
    'Facebook',
    'Instagram',
    'Stato_CRM',
    'Da_Non_Ricontattare',
    'Fonti',
    'Data_Creazione',
  ];

  const lines = [header.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.name,
        r.category,
        r.sector,
        r.country,
        r.city,
        r.postal_code,
        r.address,
        r.website_url,
        r.presence_category,
        r.website_score ?? '',
        r.recommended_service,
        r.price_min_eur,
        r.price_max_eur,
        r.lead_score,
        r.email,
        r.phone,
        r.facebook_url,
        r.instagram_url,
        r.crm_status,
        r.do_not_contact ? 'SI' : 'NO',
        r.source,
        r.created_at,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}

export async function regenerateUnsentOutreachForBusiness(businessId: string): Promise<number> {
  const bizRow = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as
    | Record<string, unknown>
    | undefined;
  if (!bizRow) return 0;

  const biz = mapBusinessRow(bizRow);
  if (biz.do_not_contact || biz.crm_status === 'Da non ricontattare') return 0;

  const drafts = db
    .prepare(
      `SELECT id, channel, language, subject, body
       FROM outreach_messages
       WHERE business_id = ?
         AND channel != 'sales_call'
         AND status IN ('draft', 'pending_approval', 'approved')
         AND COALESCE(generation_mode, '') != 'manual'`
    )
    .all(businessId) as Array<{
    id: string;
    channel: OutreachChannel;
    language: string;
    subject: string;
    body: string;
  }>;

  if (drafts.length === 0) return 0;

  const updateStmt = db.prepare(
    `UPDATE outreach_messages
     SET subject = ?, body = ?, language = ?, generation_mode = ?, error_message = ''
     WHERE id = ?`
  );

  let updatedCount = 0;
  for (const d of drafts) {
    const langOpt = (['it', 'en', 'fr', 'de', 'es', 'pt'].includes(String(d.language || '').toLowerCase())
      ? String(d.language).toLowerCase()
      : 'auto') as OutreachLanguageOption;

    const generated = await generatePersonalizedOutreach(biz, langOpt, {
      priceMode: 'auto',
      skipOllama: true,
    });

    updateStmt.run(
      generated.subject,
      generated.body,
      generated.languageUsed || d.language || 'it',
      generated.generationMode || 'rule_engine',
      d.id
    );
    updatedCount += 1;
  }

  if (updatedCount > 0) {
    logOperation(
      'OUTREACH_AUTO_REGENERATED',
      `Rigenerate ${updatedCount} bozze email per ${biz.name} dopo verifica sito web (${biz.website_url || 'nessun sito'})`,
      businessId
    );
  }
  return updatedCount;
}

