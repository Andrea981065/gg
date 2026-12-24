import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { BusinessRecord, CRMStatus, DeletedBusinessRecord, DeletionSource, PresenceCategory, SiteGdprStatus, WebsiteScoreBreakdown } from '../src/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const DB_PATH = path.join(DATA_DIR, 'leadatlas.db');

function removeSidecarFiles(dbPath: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const file = `${dbPath}${suffix}`;
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // ignore cleanup failures
    }
  }
}

function configurePragmas(conn: Database.Database): void {
  conn.pragma('busy_timeout = 10000');
  try {
    const mode = String(conn.pragma('journal_mode', { simple: true }) || '').toLowerCase();
    if (mode === 'wal') {
      conn.pragma('wal_checkpoint(TRUNCATE)');
    }
  } catch {
    // ignore checkpoint errors before switching mode
  }
  conn.pragma('journal_mode = TRUNCATE');
  conn.pragma('synchronous = NORMAL');
  conn.pragma('foreign_keys = ON');
}

function verifyDatabaseHealthy(conn: Database.Database): boolean {
  try {
    const qc = String(conn.pragma('quick_check(1)', { simple: true }) || '').toLowerCase();
    if (qc !== 'ok') return false;

    const tables = conn
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const names = new Set(tables.map((t) => t.name));

    if (names.has('businesses')) {
      conn.prepare('SELECT COUNT(*) as c FROM businesses').get();
    }
    if (names.has('outreach_messages')) {
      conn.prepare("SELECT COUNT(*) as c FROM outreach_messages WHERE channel != 'sales_call'").get();
    }
    if (names.has('businesses') && names.has('outreach_messages')) {
      conn
        .prepare(
          `SELECT COUNT(*) as c
           FROM businesses b
           WHERE b.do_not_contact = 0
             AND NOT EXISTS (
               SELECT 1 FROM outreach_messages m
               WHERE m.business_id = b.id AND m.channel != 'sales_call'
             )
           LIMIT 1`
        )
        .get();
    }
    return true;
  } catch {
    return false;
  }
}

function trySalvageRows(sourcePath: string, destPath: string): boolean {
  let src: Database.Database | null = null;
  let dst: Database.Database | null = null;
  try {
    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    removeSidecarFiles(destPath);

    src = new Database(sourcePath, { readonly: true, fileMustExist: true });
    dst = new Database(destPath);
    dst.pragma('journal_mode = TRUNCATE');
    dst.pragma('synchronous = OFF');

    const schemaRows = src
      .prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE WHEN type='table' THEN 0 ELSE 1 END")
      .all() as Array<{ type: string; name: string; sql: string }>;

    const tableSchemas = schemaRows.filter((r) => r.type === 'table');
    if (tableSchemas.length === 0) return false;

    for (const tbl of tableSchemas) {
      dst.exec(tbl.sql);
      try {
        const rows = src.prepare(`SELECT * FROM "${tbl.name.replace(/"/g, '""')}" NOT INDEXED`).all() as Array<Record<string, unknown>>;
        if (rows.length > 0) {
          const cols = Object.keys(rows[0]);
          const colList = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
          const placeholders = cols.map(() => '?').join(', ');
          const insertStmt = dst.prepare(`INSERT OR IGNORE INTO "${tbl.name.replace(/"/g, '""')}" (${colList}) VALUES (${placeholders})`);
          const tx = dst.transaction((batch: Array<Record<string, unknown>>) => {
            for (const row of batch) {
              insertStmt.run(...cols.map((c) => row[c]));
            }
          });
          tx(rows);
        }
      } catch {
        // skip unreadable table rows and continue salvaging other tables
      }
    }

    for (const idx of schemaRows.filter((r) => r.type === 'index')) {
      try {
        dst.exec(idx.sql);
      } catch {
        // ignore index creation errors; initDatabase will recreate missing indexes
      }
    }

    dst.pragma('synchronous = NORMAL');
    return verifyDatabaseHealthy(dst);
  } catch {
    return false;
  } finally {
    try { src?.close(); } catch { /* ignore */ }
    try { dst?.close(); } catch { /* ignore */ }
  }
}

function openHealthyDatabase(): Database.Database {
  const tryOpen = (): Database.Database => {
    const conn = new Database(DB_PATH);
    configurePragmas(conn);
    return conn;
  };

  try {
    const conn = tryOpen();
    if (verifyDatabaseHealthy(conn)) {
      return conn;
    }

    // Attempt 1: rebuild indexes in case only index B-trees were corrupted
    console.warn('[DB] Integrity check failed on leadatlas.db, attempting REINDEX...');
    try {
      conn.exec('REINDEX;');
      if (verifyDatabaseHealthy(conn)) {
        console.warn('[DB] REINDEX repaired leadatlas.db successfully.');
        return conn;
      }
    } catch {
      // continue to row salvage
    }

    try { conn.close(); } catch { /* ignore */ }
  } catch (err) {
    console.warn('[DB] Failed initial open/check of leadatlas.db:', err instanceof Error ? err.message : err);
  }

  // Attempt 2: salvage intact rows into a fresh database file
  const recoverPath = path.join(DATA_DIR, 'leadatlas.recovering.db');
  const salvaged = fs.existsSync(DB_PATH) && trySalvageRows(DB_PATH, recoverPath);

  if (fs.existsSync(DB_PATH)) {
    const quarantinePath = path.join(DATA_DIR, `leadatlas.corrupt-${Date.now()}.db`);
    try {
      fs.renameSync(DB_PATH, quarantinePath);
    } catch {
      try { fs.unlinkSync(DB_PATH); } catch { /* ignore */ }
    }
  }
  removeSidecarFiles(DB_PATH);

  if (salvaged && fs.existsSync(recoverPath)) {
    fs.renameSync(recoverPath, DB_PATH);
    console.warn('[DB] Salvaged intact rows into clean leadatlas.db.');
  } else {
    try {
      if (fs.existsSync(recoverPath)) fs.unlinkSync(recoverPath);
    } catch { /* ignore */ }
    removeSidecarFiles(recoverPath);
    console.warn('[DB] Creating fresh leadatlas.db after unrecoverable snapshot corruption.');
  }

  const fresh = new Database(DB_PATH);
  configurePragmas(fresh);
  return fresh;
}

export const db = openHealthyDatabase();

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS businesses (
      id TEXT PRIMARY KEY,
      dedup_key TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT DEFAULT '',
      sector TEXT DEFAULT '',
      country TEXT DEFAULT '',
      region TEXT DEFAULT '',
      city TEXT DEFAULT '',
      postal_code TEXT DEFAULT '',
      address TEXT DEFAULT '',
      lat REAL,
      lon REAL,
      estimated_size TEXT DEFAULT 'Micro / Locale (stima)',
      source TEXT DEFAULT 'OpenStreetMap',
      source_ref TEXT DEFAULT '',
      website_url TEXT DEFAULT '',
      domain TEXT DEFAULT '',
      presence_category TEXT DEFAULT 'H',
      website_score INTEGER,
      score_breakdown_json TEXT DEFAULT '',
      issues_json TEXT DEFAULT '[]',
      opportunities_json TEXT DEFAULT '[]',
      recommended_service TEXT DEFAULT '',
      recommended_category TEXT DEFAULT '',
      price_min_eur INTEGER DEFAULT 0,
      price_max_eur INTEGER DEFAULT 0,
      estimated_timeline TEXT DEFAULT '',
      lead_score INTEGER DEFAULT 0,
      lead_score_breakdown_json TEXT DEFAULT '',
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      contact_form_url TEXT DEFAULT '',
      facebook_url TEXT DEFAULT '',
      instagram_url TEXT DEFAULT '',
      linkedin_url TEXT DEFAULT '',
      contact_source TEXT DEFAULT '',
      contact_verified_at TEXT DEFAULT '',
      crm_status TEXT DEFAULT 'Nuovo lead',
      do_not_contact INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      ai_summary TEXT DEFAULT '',
      last_analyzed_at TEXT DEFAULT '',
      website_checked_at TEXT DEFAULT '',
      site_gdpr_status TEXT DEFAULT '',
      site_gdpr_checked_at TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_businesses_city ON businesses(city);
    CREATE INDEX IF NOT EXISTS idx_businesses_country ON businesses(country);
    CREATE INDEX IF NOT EXISTS idx_businesses_presence ON businesses(presence_category);
    CREATE INDEX IF NOT EXISTS idx_businesses_crm ON businesses(crm_status);
    CREATE INDEX IF NOT EXISTS idx_businesses_lead_score ON businesses(lead_score DESC);

    CREATE TABLE IF NOT EXISTS search_jobs (
      id TEXT PRIMARY KEY,
      country TEXT NOT NULL,
      region TEXT DEFAULT '',
      city TEXT NOT NULL,
      postal_code TEXT DEFAULT '',
      category TEXT NOT NULL,
      target_count INTEGER DEFAULT 50,
      priority_mode TEXT DEFAULT 'no_website_or_outdated',
      status TEXT NOT NULL DEFAULT 'running',
      found_count INTEGER DEFAULT 0,
      analyzed_count INTEGER DEFAULT 0,
      deduped_count INTEGER DEFAULT 0,
      sources_log_json TEXT DEFAULT '[]',
      error_message TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outreach_messages (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'email',
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      language TEXT DEFAULT 'it',
      generation_mode TEXT DEFAULT 'rule_engine',
      status TEXT NOT NULL DEFAULT 'pending_approval',
      gdpr_checked INTEGER DEFAULT 0,
      human_approved INTEGER DEFAULT 0,
      follow_up_date TEXT DEFAULT '',
      reply_notes TEXT DEFAULT '',
      error_message TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      sent_at TEXT DEFAULT '',
      FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      title TEXT NOT NULL,
      executive_summary TEXT NOT NULL,
      current_situation TEXT NOT NULL,
      verified_issues_json TEXT DEFAULT '[]',
      opportunities_json TEXT DEFAULT '[]',
      proposed_solution TEXT NOT NULL,
      features_json TEXT DEFAULT '[]',
      price_min_eur INTEGER DEFAULT 0,
      price_max_eur INTEGER DEFAULT 0,
      timeline TEXT DEFAULT '',
      benefits_json TEXT DEFAULT '[]',
      next_steps_json TEXT DEFAULT '[]',
      created_at TEXT NOT NULL,
      FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS api_quota_usage (
      service_id TEXT NOT NULL,
      date_key TEXT NOT NULL,
      month_key TEXT NOT NULL,
      requests_today INTEGER DEFAULT 0,
      requests_month INTEGER DEFAULT 0,
      blocked_count INTEGER DEFAULT 0,
      last_request_at TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      PRIMARY KEY (service_id, date_key)
    );

    CREATE TABLE IF NOT EXISTS operation_logs (
      id TEXT PRIMARY KEY,
      action_type TEXT NOT NULL,
      entity_id TEXT DEFAULT '',
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS smtp_sender_stats (
      sender_key TEXT NOT NULL,
      date_key TEXT NOT NULL,
      sent_count INTEGER DEFAULT 0,
      error_count INTEGER DEFAULT 0,
      cooldown_until TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      PRIMARY KEY (sender_key, date_key)
    );

    CREATE TABLE IF NOT EXISTS deleted_businesses (
      id TEXT PRIMARY KEY,
      dedup_key TEXT DEFAULT '',
      name TEXT NOT NULL,
      category TEXT DEFAULT '',
      sector TEXT DEFAULT '',
      city TEXT DEFAULT '',
      country TEXT DEFAULT '',
      website_url TEXT DEFAULT '',
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      presence_category TEXT DEFAULT 'H',
      lead_score INTEGER DEFAULT 0,
      deletion_source TEXT NOT NULL DEFAULT 'contact_cleanup',
      deletion_reason TEXT DEFAULT '',
      payload_json TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_lockouts (
      lock_key TEXT PRIMARY KEY,
      key_type TEXT NOT NULL DEFAULT 'ip',
      display_label TEXT NOT NULL,
      fail_count INTEGER NOT NULL DEFAULT 0,
      lock_stage INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT DEFAULT '',
      is_permanent INTEGER NOT NULL DEFAULT 0,
      last_username TEXT DEFAULT '',
      last_ip TEXT DEFAULT '',
      last_user_agent TEXT DEFAULT '',
      last_reason TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_blocks (
      ip TEXT PRIMARY KEY,
      reason TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'bot_ua',
      hits INTEGER NOT NULL DEFAULT 1,
      ban_until TEXT DEFAULT '',
      is_permanent INTEGER NOT NULL DEFAULT 0,
      last_path TEXT DEFAULT '',
      last_user_agent TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warn',
      ip TEXT NOT NULL DEFAULT '',
      path TEXT DEFAULT '',
      user_agent TEXT DEFAULT '',
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profit_history (
      id TEXT PRIMARY KEY,
      previous_amount_eur REAL NOT NULL DEFAULT 0,
      new_amount_eur REAL NOT NULL DEFAULT 0,
      delta_eur REAL NOT NULL DEFAULT 0,
      goal_eur REAL NOT NULL DEFAULT 10000,
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_outreach_biz_channel_status ON outreach_messages(business_id, channel, status);
    CREATE INDEX IF NOT EXISTS idx_outreach_channel_status_created ON outreach_messages(channel, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_proposals_biz ON proposals(business_id);
    CREATE INDEX IF NOT EXISTS idx_businesses_domain ON businesses(domain);
    CREATE INDEX IF NOT EXISTS idx_businesses_city_lower ON businesses(LOWER(city));
    CREATE INDEX IF NOT EXISTS idx_businesses_audit_pending ON businesses(website_url, last_analyzed_at, lead_score DESC);
    CREATE INDEX IF NOT EXISTS idx_businesses_missing_sweep ON businesses(website_url, website_checked_at, lead_score DESC);
    CREATE INDEX IF NOT EXISTS idx_deleted_businesses_deleted_at ON deleted_businesses(deleted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_deleted_businesses_source ON deleted_businesses(deletion_source);
    CREATE INDEX IF NOT EXISTS idx_auth_lockouts_updated ON auth_lockouts(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_security_blocks_updated ON security_blocks(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_profit_history_created ON profit_history(created_at DESC);
  `);

  const defaults: Array<[string, string]> = [
    ['language', 'it'],
    ['auto_send_enabled', 'false'],
    ['smtp_warmup_enabled', 'true'],
    ['ollama_url', process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'],
    ['ollama_model', process.env.OLLAMA_MODEL || 'llama3.2'],
    ['sender_name', 'Cato Enterprise'],
    ['sender_company', ''],
    ['sender_email', process.env.SMTP_USER || 'catoenterprise1o@gmail.com'],
    ['sender_phone', '324 543 6327'],
    ['gdpr_default_basis', 'Contatto B2B informativo previa verifica manuale opt-out e legittimo interesse'],
    ['autopilot_enabled', 'false'],
    ['autopilot_cursor', '0'],
    ['autopilot_concurrency', '3'],
    ['autopilot_stats_json', '{"cyclesCompleted":0,"totalDiscovered":0,"startedAt":"","lastError":""}'],
    ['autopilot_targets_json', '{"noWebsite":true,"improvableWebsite":true,"costReduction":true,"wealthPriority":true,"countries":[],"categories":[],"verifyBeforeSave":true}'],
    ['profit_amount_eur', '0'],
    ['profit_goal_eur', '10000'],
  ];

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of defaults) {
    insertSetting.run(k, v);
  }

  // Bind default email bot address once when sender_email was previously left blank
  const migratedFlag = db
    .prepare("SELECT value FROM app_settings WHERE key = 'sender_email_v1_migrated'")
    .get() as { value: string } | undefined;
  if (!migratedFlag || migratedFlag.value !== 'true') {
    const existingSender = db
      .prepare("SELECT value FROM app_settings WHERE key = 'sender_email'")
      .get() as { value: string } | undefined;
    if (!existingSender || !existingSender.value.trim()) {
      db.prepare(
        "INSERT INTO app_settings (key, value) VALUES ('sender_email', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run(process.env.SMTP_USER || 'catoenterprise1o@gmail.com');
    }
    db.prepare(
      "INSERT INTO app_settings (key, value) VALUES ('sender_email_v1_migrated', 'true') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run();
  }

  // Bind "Cato Enterprise" sender name and update existing unsent drafts once
  const catoNameFlag = db
    .prepare("SELECT value FROM app_settings WHERE key = 'sender_name_cato_v1_migrated'")
    .get() as { value: string } | undefined;
  if (!catoNameFlag || catoNameFlag.value !== 'true') {
    const migrateCatoName = db.transaction(() => {
      const existingName = db
        .prepare("SELECT value FROM app_settings WHERE key = 'sender_name'")
        .get() as { value: string } | undefined;
      if (!existingName || !existingName.value.trim()) {
        db.prepare(
          "INSERT INTO app_settings (key, value) VALUES ('sender_name', 'Cato Enterprise') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        ).run();
      }

      const genericLabels = [
        'Il Team Tecnico',
        'Digital Solutions Team',
        'Notre Équipe Technique',
        'Ihr Web-Analyse-Team',
        'Nuestro Equipo Técnico',
        'Nossa Equipa Técnica',
        'Consulente Digitale',
      ];
      for (const lbl of genericLabels) {
        db.prepare(
          `UPDATE outreach_messages
           SET body = REPLACE(body, ?, 'Cato Enterprise')
           WHERE status IN ('draft', 'pending_approval', 'approved')
             AND body LIKE ?`
        ).run(lbl, `%${lbl}%`);
      }

      const emptyOpenings: Array<[string, string]> = [
        ['mein Name ist .', 'mein Name ist Cato Enterprise.'],
        ['My name is .', 'My name is Cato Enterprise.'],
        ["Je m'appelle .", "Je m'appelle Cato Enterprise."],
        ['mi chiamo  e', 'mi chiamo Cato Enterprise e'],
        ['Soy .', 'Soy Cato Enterprise.'],
        ['Chamo-me .', 'Chamo-me Cato Enterprise.'],
      ];
      for (const [fromTxt, toTxt] of emptyOpenings) {
        db.prepare(
          `UPDATE outreach_messages
           SET body = REPLACE(body, ?, ?)
           WHERE status IN ('draft', 'pending_approval', 'approved')
             AND body LIKE ?`
        ).run(fromTxt, toTxt, `%${fromTxt}%`);
      }

      const bareClosings = [
        'Cordiali saluti,',
        'Freundliche Grüße,',
        'Best regards,',
        'Cordialement,',
        'Un saludo cordial,',
        'Cumprimentos,',
      ];
      for (const closing of bareClosings) {
        db.prepare(
          `UPDATE outreach_messages
           SET body = TRIM(body) || char(10) || 'Cato Enterprise'
           WHERE status IN ('draft', 'pending_approval', 'approved')
             AND TRIM(body) LIKE ?`
        ).run(`%${closing}`);
      }

      db.prepare(
        "INSERT INTO app_settings (key, value) VALUES ('sender_name_cato_v1_migrated', 'true') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run();
    });
    migrateCatoName();
  }

  const bizCols = db.prepare('PRAGMA table_info(businesses)').all() as Array<{ name: string }>;
  if (!bizCols.some((c) => c.name === 'website_checked_at')) {
    db.exec("ALTER TABLE businesses ADD COLUMN website_checked_at TEXT DEFAULT ''");
  }
  if (!bizCols.some((c) => c.name === 'owner_name')) {
    db.exec("ALTER TABLE businesses ADD COLUMN owner_name TEXT DEFAULT ''");
  }
  if (!bizCols.some((c) => c.name === 'contact_checked_at')) {
    db.exec("ALTER TABLE businesses ADD COLUMN contact_checked_at TEXT DEFAULT ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_businesses_contact_checked ON businesses(contact_checked_at)');
  if (!bizCols.some((c) => c.name === 'site_gdpr_status')) {
    db.exec("ALTER TABLE businesses ADD COLUMN site_gdpr_status TEXT DEFAULT ''");
  }
  if (!bizCols.some((c) => c.name === 'site_gdpr_checked_at')) {
    db.exec("ALTER TABLE businesses ADD COLUMN site_gdpr_checked_at TEXT DEFAULT ''");
  }
  if (!bizCols.some((c) => c.name === 'sales_dismissed_at')) {
    db.exec("ALTER TABLE businesses ADD COLUMN sales_dismissed_at TEXT DEFAULT ''");
  }
  if (!bizCols.some((c) => c.name === 'sales_dismissed_reason')) {
    db.exec("ALTER TABLE businesses ADD COLUMN sales_dismissed_reason TEXT DEFAULT ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_businesses_it_gdpr ON businesses(site_gdpr_status, site_gdpr_checked_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_businesses_sales_dismissed ON businesses(sales_dismissed_at)');
  const jobCols = db.prepare('PRAGMA table_info(search_jobs)').all() as Array<{ name: string }>;
  if (!jobCols.some((c) => c.name === 'sources_log_json')) {
    db.exec("ALTER TABLE search_jobs ADD COLUMN sources_log_json TEXT DEFAULT '[]'");
  }
  const msgCols = db.prepare('PRAGMA table_info(outreach_messages)').all() as Array<{ name: string }>;
  if (!msgCols.some((c) => c.name === 'error_message')) {
    db.exec("ALTER TABLE outreach_messages ADD COLUMN error_message TEXT DEFAULT ''");
  }
}

export function logOperation(actionType: string, summary: string, entityId = ''): void {
  db.prepare(
    'INSERT INTO operation_logs (id, action_type, entity_id, summary, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), actionType, entityId, summary, new Date().toISOString());
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value
  );
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapBusinessRow(row: Record<string, unknown>): BusinessRecord {
  const scoreBreakdown = safeJsonParse<WebsiteScoreBreakdown | null>(
    row.score_breakdown_json as string,
    null
  );
  const rawGdprStatus = String(row.site_gdpr_status || '').trim() as SiteGdprStatus | '';
  const gdprCompliance = scoreBreakdown?.gdprCompliance || null;
  const resolvedGdprStatus: SiteGdprStatus =
    rawGdprStatus ||
    gdprCompliance?.status ||
    'unchecked';

  return {
    id: String(row.id),
    dedup_key: String(row.dedup_key),
    name: String(row.name),
    owner_name: String(row.owner_name || ''),
    category: String(row.category || ''),
    sector: String(row.sector || ''),
    country: String(row.country || ''),
    region: String(row.region || ''),
    city: String(row.city || ''),
    postal_code: String(row.postal_code || ''),
    address: String(row.address || ''),
    lat: typeof row.lat === 'number' ? row.lat : null,
    lon: typeof row.lon === 'number' ? row.lon : null,
    estimated_size: String(row.estimated_size || ''),
    source: String(row.source || ''),
    source_ref: String(row.source_ref || ''),
    website_url: String(row.website_url || ''),
    domain: String(row.domain || ''),
    presence_category: (row.presence_category as PresenceCategory) || 'H',
    website_score: typeof row.website_score === 'number' ? row.website_score : null,
    score_breakdown: scoreBreakdown,
    issues: safeJsonParse(row.issues_json as string, []),
    opportunities: safeJsonParse(row.opportunities_json as string, []),
    recommended_service: String(row.recommended_service || ''),
    recommended_category: (row.recommended_category as BusinessRecord['recommended_category']) || '',
    price_min_eur: Number(row.price_min_eur || 0),
    price_max_eur: Number(row.price_max_eur || 0),
    estimated_timeline: String(row.estimated_timeline || ''),
    lead_score: Number(row.lead_score || 0),
    lead_score_breakdown: safeJsonParse(row.lead_score_breakdown_json as string, null),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    contact_form_url: String(row.contact_form_url || ''),
    facebook_url: String(row.facebook_url || ''),
    instagram_url: String(row.instagram_url || ''),
    linkedin_url: String(row.linkedin_url || ''),
    contact_source: String(row.contact_source || ''),
    contact_verified_at: String(row.contact_verified_at || ''),
    crm_status: (row.crm_status as CRMStatus) || 'Nuovo lead',
    do_not_contact: Boolean(row.do_not_contact),
    notes: String(row.notes || ''),
    ai_summary: String(row.ai_summary || ''),
    last_analyzed_at: String(row.last_analyzed_at || ''),
    website_checked_at: String(row.website_checked_at || ''),
    contact_checked_at: String(row.contact_checked_at || ''),
    site_gdpr_status: resolvedGdprStatus,
    site_gdpr_checked_at: String(row.site_gdpr_checked_at || gdprCompliance?.checkedAt || ''),
    site_gdpr_compliance: gdprCompliance,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function archiveAndDeleteBusiness(
  businessId: string,
  opts: { source: DeletionSource; reason: string }
): boolean {
  const row = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return false;

  const nowIso = new Date().toISOString();
  const payloadJson = JSON.stringify(row);

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT OR REPLACE INTO deleted_businesses (
         id, dedup_key, name, category, sector, city, country, website_url,
         email, phone, presence_category, lead_score,
         deletion_source, deletion_reason, payload_json, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(row.id),
      String(row.dedup_key || ''),
      String(row.name || 'Azienda senza nome'),
      String(row.category || ''),
      String(row.sector || ''),
      String(row.city || ''),
      String(row.country || ''),
      String(row.website_url || ''),
      String(row.email || ''),
      String(row.phone || ''),
      String(row.presence_category || 'H'),
      Number(row.lead_score || 0),
      opts.source,
      String(opts.reason || '').slice(0, 500),
      payloadJson,
      nowIso
    );
    db.prepare('DELETE FROM businesses WHERE id = ?').run(businessId);
  });

  tx();
  return true;
}

export function listDeletedBusinesses(opts?: {
  q?: string;
  source?: string;
  limit?: number;
}): {
  items: DeletedBusinessRecord[];
  total: number;
  countsBySource: { all: number; contact_cleanup: number; manual: number };
} {
  const sourceFilter =
    opts?.source === 'contact_cleanup' || opts?.source === 'manual' ? opts.source : 'all';
  const queryText = String(opts?.q || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(2000, Math.round(Number(opts?.limit) || 500)));

  const countsRow = db
    .prepare(
      `SELECT
         COUNT(*) as totalAll,
         SUM(CASE WHEN deletion_source = 'contact_cleanup' THEN 1 ELSE 0 END) as countContactCleanup,
         SUM(CASE WHEN deletion_source = 'manual' THEN 1 ELSE 0 END) as countManual
       FROM deleted_businesses`
    )
    .get() as {
    totalAll: number | null;
    countContactCleanup: number | null;
    countManual: number | null;
  };

  const whereClauses: string[] = [];
  const params: Array<string | number> = [];

  if (sourceFilter !== 'all') {
    whereClauses.push('deletion_source = ?');
    params.push(sourceFilter);
  }
  if (queryText) {
    const like = `%${queryText}%`;
    whereClauses.push(
      `(LOWER(name) LIKE ? OR LOWER(city) LIKE ? OR LOWER(country) LIKE ? OR LOWER(category) LIKE ? OR LOWER(email) LIKE ? OR LOWER(phone) LIKE ? OR LOWER(website_url) LIKE ? OR LOWER(deletion_reason) LIKE ?)`
    );
    params.push(like, like, like, like, like, like, like, like);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const totalFilteredRow = db
    .prepare(`SELECT COUNT(*) as c FROM deleted_businesses ${whereSql}`)
    .get(...params) as { c: number };

  const rows = db
    .prepare(
      `SELECT id, name, category, sector, city, country, website_url,
              email, phone, presence_category, lead_score,
              deletion_source, deletion_reason, deleted_at
       FROM deleted_businesses
       ${whereSql}
       ORDER BY deleted_at DESC
       LIMIT ?`
    )
    .all(...params, limit) as Array<Record<string, unknown>>;

  const items: DeletedBusinessRecord[] = rows.map((r) => ({
    id: String(r.id),
    name: String(r.name || ''),
    category: String(r.category || ''),
    sector: String(r.sector || ''),
    city: String(r.city || ''),
    country: String(r.country || ''),
    website_url: String(r.website_url || ''),
    email: String(r.email || ''),
    phone: String(r.phone || ''),
    presence_category: (String(r.presence_category || 'H') as PresenceCategory),
    lead_score: Number(r.lead_score || 0),
    deletion_source: r.deletion_source === 'manual' ? 'manual' : 'contact_cleanup',
    deletion_reason: String(r.deletion_reason || ''),
    deleted_at: String(r.deleted_at || ''),
  }));

  return {
    items,
    total: Number(totalFilteredRow?.c || 0),
    countsBySource: {
      all: Number(countsRow?.totalAll || 0),
      contact_cleanup: Number(countsRow?.countContactCleanup || 0),
      manual: Number(countsRow?.countManual || 0),
    },
  };
}

export function restoreDeletedBusinesses(ids: string[]): {
  restoredCount: number;
  skippedCount: number;
} {
  const cleanIds = Array.from(
    new Set(ids.map((v) => String(v || '').trim()).filter(Boolean))
  ).slice(0, 1000);
  if (cleanIds.length === 0) {
    return { restoredCount: 0, skippedCount: 0 };
  }

  const tableCols = (db.prepare('PRAGMA table_info(businesses)').all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  const validColSet = new Set(tableCols);
  const nowIso = new Date().toISOString();

  let restoredCount = 0;
  let skippedCount = 0;

  const tx = db.transaction(() => {
    const selectArchive = db.prepare('SELECT * FROM deleted_businesses WHERE id = ?');
    const checkIdExists = db.prepare('SELECT id FROM businesses WHERE id = ?');
    const checkDedupExists = db.prepare('SELECT id FROM businesses WHERE dedup_key = ?');
    const deleteArchive = db.prepare('DELETE FROM deleted_businesses WHERE id = ?');

    for (const id of cleanIds) {
      const archived = selectArchive.get(id) as Record<string, unknown> | undefined;
      if (!archived) {
        skippedCount += 1;
        continue;
      }

      const payload = safeJsonParse<Record<string, unknown> | null>(
        String(archived.payload_json || ''),
        null
      );
      if (!payload || typeof payload !== 'object') {
        skippedCount += 1;
        continue;
      }

      const existingById = checkIdExists.get(id) as { id: string } | undefined;
      if (existingById) {
        // Already present in active businesses; remove stale archive entry
        deleteArchive.run(id);
        skippedCount += 1;
        continue;
      }

      const record: Record<string, unknown> = { ...payload };
      record.id = id;
      record.name = String(record.name || archived.name || 'Azienda');
      record.created_at = String(record.created_at || archived.deleted_at || nowIso);
      record.updated_at = nowIso;
      // Mark contact_checked_at so automatic cleanup doesn't immediately re-delete a manually restored lead
      record.contact_checked_at = nowIso;

      let dedupKey = String(record.dedup_key || archived.dedup_key || `restored_${id}`);
      const dupDedup = checkDedupExists.get(dedupKey) as { id: string } | undefined;
      if (dupDedup && dupDedup.id !== id) {
        dedupKey = `${dedupKey}__restored_${id.slice(0, 8)}`;
      }
      record.dedup_key = dedupKey;

      const cols = Object.keys(record).filter((k) => validColSet.has(k));
      if (!cols.includes('id') || !cols.includes('dedup_key') || !cols.includes('name')) {
        skippedCount += 1;
        continue;
      }

      const placeholders = cols.map(() => '?').join(', ');
      const values = cols.map((c) => {
        const val = record[c];
        if (val === undefined) return null;
        if (typeof val === 'boolean') return val ? 1 : 0;
        if (val !== null && typeof val === 'object') return JSON.stringify(val);
        return val;
      });

      db.prepare(`INSERT INTO businesses (${cols.join(', ')}) VALUES (${placeholders})`).run(...values);
      deleteArchive.run(id);
      restoredCount += 1;
    }
  });

  tx();

  if (restoredCount > 0) {
    logOperation(
      'RESTORE_DELETED_BUSINESSES',
      `Ripristinate ${restoredCount} aziende dalla Lista Eliminate nell'archivio attivo`
    );
  }

  return { restoredCount, skippedCount };
}

export function purgeDeletedBusinesses(opts: { ids?: string[]; all?: boolean }): number {
  if (opts.all) {
    const row = db.prepare('SELECT COUNT(*) as c FROM deleted_businesses').get() as { c: number };
    const total = Number(row?.c || 0);
    if (total === 0) return 0;
    const info = db.prepare('DELETE FROM deleted_businesses').run();
    logOperation(
      'PURGE_DELETED_BUSINESSES',
      `Svuotata definitivamente la Lista Eliminate (${info.changes} aziende rimosse)`
    );
    return info.changes;
  }

  const cleanIds = Array.from(
    new Set((opts.ids || []).map((v) => String(v || '').trim()).filter(Boolean))
  );
  if (cleanIds.length === 0) return 0;

  let totalDeleted = 0;
  const tx = db.transaction(() => {
    for (let i = 0; i < cleanIds.length; i += 200) {
      const chunk = cleanIds.slice(i, i + 200);
      const placeholders = chunk.map(() => '?').join(',');
      const info = db
        .prepare(`DELETE FROM deleted_businesses WHERE id IN (${placeholders})`)
        .run(...chunk);
      totalDeleted += info.changes;
    }
  });
  tx();

  if (totalDeleted > 0) {
    logOperation(
      'PURGE_DELETED_BUSINESSES',
      `Eliminate definitivamente ${totalDeleted} aziende dalla Lista Eliminate`
    );
  }
  return totalDeleted;
}

function escapeDeletedCsvCell(raw: unknown): string {
  let val = String(raw ?? '');
  if (/^[=+\-@\t\r]/.test(val)) {
    val = `'${val}`;
  }
  return `"${val.replace(/"/g, '""')}"`;
}

export function buildSafeDeletedBusinessesCsv(): string {
  const rows = db
    .prepare(
      `SELECT id, name, category, sector, city, country, website_url,
              email, phone, presence_category, lead_score,
              deletion_source, deletion_reason, deleted_at
       FROM deleted_businesses
       ORDER BY deleted_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const header = [
    'ID_Azienda',
    'Nome',
    'Categoria',
    'Settore',
    'Citta',
    'Paese',
    'Sito_Web',
    'Email',
    'Telefono',
    'Presenza_Web',
    'Lead_Score',
    'Origine_Eliminazione',
    'Motivo_Eliminazione',
    'Data_Eliminazione',
  ];

  const lines = [header.map(escapeDeletedCsvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.name,
        r.category,
        r.sector,
        r.city,
        r.country,
        r.website_url,
        r.email,
        r.phone,
        r.presence_category,
        r.lead_score,
        r.deletion_source === 'manual' ? 'Manuale' : 'Verifica contatti',
        r.deletion_reason,
        r.deleted_at,
      ]
        .map(escapeDeletedCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}
