export type PresenceCategory = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';

export const PRESENCE_LABELS: Record<PresenceCategory, { it: string; en: string }> = {
  A: { it: 'A · Nessun sito web trovato', en: 'A · No website found' },
  B: { it: 'B · Presenza solo su social network', en: 'B · Social media presence only' },
  C: { it: 'C · Sito moderno e funzionale', en: 'C · Modern functional website' },
  D: { it: 'D · Sito web datato', en: 'D · Outdated website' },
  E: { it: 'E · Sito con problemi tecnici', en: 'E · Technical issues detected' },
  F: { it: 'F · Non ottimizzato per smartphone', en: 'F · Not mobile-optimized' },
  G: { it: 'G · Funzionalità insufficienti', en: 'G · Insufficient features' },
  H: { it: 'H · Verifica manuale richiesta', en: 'H · Manual verification needed' },
};

export const CRM_STATUSES = [
  'Nuovo lead',
  'Da analizzare',
  'Analizzato',
  'Da verificare',
  'Contatto preparato',
  'In attesa di approvazione',
  'Contattato',
  'Ha risposto',
  'Interessato',
  'Non interessato',
  'Cliente',
  'Da non ricontattare',
] as const;

export type CRMStatus = (typeof CRM_STATUSES)[number];

export type SiteGdprStatus = 'compliant' | 'partial' | 'non_compliant' | 'unchecked' | 'error';

export interface WebsiteGdprCompliance {
  status: SiteGdprStatus;
  score: number;
  isHttps: boolean;
  hasPrivacyPolicy: boolean;
  privacyPolicyUrl?: string;
  hasCookiePolicy: boolean;
  hasCookieBanner: boolean;
  cmpVendor?: string;
  hasVatOrLegalNotice: boolean;
  hasFormPrivacyConsent: boolean | null;
  hasUnconsentedTrackers: boolean;
  missingItems: string[];
  checkedAt: string;
}

export interface WebsiteScoreBreakdown {
  design: number;      // /20
  ux: number;          // /20
  mobile: number;      // /20
  performance: number; // /15
  features: number;    // /15
  seoSecurity: number; // /10
  total: number;       // /100
  classification: string;
  responseTimeMs?: number;
  htmlSizeKb?: number;
  isHttps?: boolean;
  hasViewportMeta?: boolean;
  hasContactForm?: boolean;
  hasBookingSystem?: boolean;
  hasEcommerce?: boolean;
  title?: string;
  metaDescription?: string;
  checkedAt?: string;
  detectedPlatform?: string;
  costReductionOpportunity?: boolean;
  costReductionNote?: string;
  gdprCompliance?: WebsiteGdprCompliance;
}

export interface LeadScoreBreakdown {
  webGap: number;            // /40 (Sito web & criticità evidenti)
  siteEase?: number;         // /40 (alias esplicito facilità vendita sito)
  contactability: number;    // /25 (Telefono, email, titolare, moduli)
  sectorFit: number;         // /20 (Domanda locale e chiusura rapida)
  projectValue: number;      // /15 (Valore / risparmio costi ricorrenti)
  dataCompleteness?: number; // legacy opzionale (0 nel nuovo modello)
  hasWebsite?: boolean;
  urgentFlawsCount?: number;
  total: number;             // /100
  tier: string;
  manualOverride?: boolean;
}

export interface OpportunityRecommendation {
  recommendedCategory: 'new_website' | 'restyling' | 'custom_app' | 'cost_reduction';
  recommendedService: string;
  priceMinEur: number;
  priceMaxEur: number;
  timeline: string;
  rationale: string;
  suggestedFeatures: string[];
  appOpportunity?: {
    needed: boolean;
    type: string;
    reason: string;
  };
}

export interface BusinessRecord {
  id: string;
  dedup_key: string;
  name: string;
  owner_name?: string;
  category: string;
  sector: string;
  country: string;
  region: string;
  city: string;
  postal_code: string;
  address: string;
  lat: number | null;
  lon: number | null;
  estimated_size: string;
  source: string;
  source_ref: string;
  website_url: string;
  domain: string;
  presence_category: PresenceCategory;
  website_score: number | null;
  score_breakdown: WebsiteScoreBreakdown | null;
  issues: string[];
  opportunities: string[];
  recommended_service: string;
  recommended_category: 'new_website' | 'restyling' | 'custom_app' | 'cost_reduction' | '';
  price_min_eur: number;
  price_max_eur: number;
  estimated_timeline: string;
  lead_score: number;
  lead_score_breakdown: LeadScoreBreakdown | null;
  email: string;
  phone: string;
  contact_form_url: string;
  facebook_url: string;
  instagram_url: string;
  linkedin_url: string;
  contact_source: string;
  contact_verified_at: string;
  crm_status: CRMStatus;
  do_not_contact: boolean;
  notes: string;
  ai_summary: string;
  last_analyzed_at: string;
  website_checked_at?: string;
  contact_checked_at?: string;
  site_gdpr_status?: SiteGdprStatus;
  site_gdpr_checked_at?: string;
  site_gdpr_compliance?: WebsiteGdprCompliance | null;
  created_at: string;
  updated_at: string;
}

export interface SearchSourceLog {
  server_id: string;
  label: string;
  status: 'querying' | 'ok' | 'skipped' | 'error';
  raw_count: number;
  inserted_count: number;
  merged_count: number;
  duration_ms: number;
  note?: string;
}

export interface SearchJob {
  id: string;
  country: string;
  region: string;
  city: string;
  postal_code: string;
  category: string;
  target_count: number;
  priority_mode: string;
  status: 'running' | 'paused' | 'completed' | 'stopped' | 'error';
  found_count: number;
  analyzed_count: number;
  deduped_count: number;
  sources_log: SearchSourceLog[];
  error_message: string;
  created_at: string;
  updated_at: string;
}

export type OutreachPriceMode = 'auto' | 'include' | 'omit';
export type OutreachLanguageOption = 'auto' | 'it' | 'en' | 'fr' | 'de' | 'es' | 'pt';

export type OutreachChannel = 'email' | 'contact_form' | 'social' | 'sales_call';
export type SalesCallOutcome = 'pending' | 'called' | 'no_answer' | 'callback' | 'interested' | 'declined' | 'do_not_contact';

export interface OutreachMessage {
  id: string;
  business_id: string;
  business_name?: string;
  business_owner_name?: string;
  business_city?: string;
  business_country?: string;
  business_email?: string;
  business_phone?: string;
  business_category?: string;
  business_sector?: string;
  business_website?: string;
  business_lead_score?: number;
  business_presence_category?: PresenceCategory;
  channel: OutreachChannel;
  subject: string;
  body: string;
  language: string;
  generation_mode: 'ollama' | 'rule_engine' | 'manual';
  status: 'draft' | 'pending_approval' | 'approved' | 'queued' | 'sent' | 'replied' | 'cancelled' | 'error';
  gdpr_checked: boolean;
  human_approved: boolean;
  follow_up_date: string;
  reply_notes: string;
  error_message?: string;
  created_at: string;
  sent_at: string;
}

export interface AutoDraftQueueStatus {
  running: boolean;
  paused: boolean;
  processed: number;
  createdCount: number;
  skippedCount: number;
  pendingTotal: number;
  pendingAPlus: number;
  pendingCatA: number;
  totalEligible: number;
  totalPrepared: number;
  currentBusinessName: string;
  language: OutreachLanguageOption;
  priceMode: OutreachPriceMode;
}

export type OutreachWorkspaceMode = 'drafts' | 'sales_dismissed' | 'sales_calls';
export type SalesCallFilter = 'with_phone' | 'to_call' | 'a_plus' | 'with_notes' | 'gdpr_issues' | 'called' | 'callback' | 'failed' | 'all';

export interface SalesDismissedLeadItem {
  id: string;
  name: string;
  category: string;
  city: string;
  region: string;
  country: string;
  phone: string;
  email: string;
  website_url: string;
  presence_category: PresenceCategory;
  lead_score: number;
  is_a_plus: boolean;
  price_min_eur: number;
  price_max_eur: number;
  crm_status: CRMStatus;
  call_outcome: SalesCallOutcome;
  call_date: string;
  reply_notes: string;
  sales_dismissed_at: string;
  sales_dismissed_reason: string;
  business: BusinessRecord;
}

export interface SalesCallLeadItem {
  id: string;
  name: string;
  category: string;
  city: string;
  region: string;
  country: string;
  address: string;
  phone: string;
  email: string;
  website_url: string;
  presence_category: PresenceCategory;
  website_score: number | null;
  lead_score: number;
  is_a_plus: boolean;
  price_min_eur: number;
  price_max_eur: number;
  recommended_service: string;
  recommended_category: string;
  estimated_timeline: string;
  issues: string[];
  opportunities: string[];
  crm_status: CRMStatus;
  notes: string;
  site_gdpr_status: SiteGdprStatus;
  site_gdpr_checked_at: string;
  site_gdpr_compliance: WebsiteGdprCompliance | null;
  script_id: string;
  script_subject: string;
  script_body: string;
  call_status: string;
  call_outcome: SalesCallOutcome;
  call_date: string;
  follow_up_date: string;
  reply_notes: string;
  last_call_at: string;
  business: BusinessRecord;
}

export interface AuditQueueStatus {
  pending: number;
  running: boolean;
  paused: boolean;
  processed: number;
  totalInRun: number;
}

export interface MissingWebsiteSweepStatus {
  pending: number;
  pendingWithoutWebsite?: number;
  pendingWithWebsite?: number;
  totalWithoutWebsite: number;
  totalBusinesses?: number;
  running: boolean;
  paused: boolean;
  processed: number;
  foundCount: number;
  verifiedExistingCount?: number;
  regeneratedEmailsCount?: number;
  totalInRun: number;
  lastStopReason?: string;
  googleCseConfigured?: boolean;
  googleCseUsedToday?: number;
  googleCseDailyLimit?: number;
}

export interface ContactCleanupStatus {
  pending: number;
  totalBusinesses: number;
  withValidEmail: number;
  withValidPhone: number;
  uncontactableCount: number;
  running: boolean;
  paused: boolean;
  processed: number;
  keptValidCount: number;
  recoveredFromSiteCount: number;
  clearedInvalidFieldCount: number;
  deletedBusinessesCount: number;
  totalInRun: number;
  lastDeletedNames?: string[];
  lastStopReason?: string;
  deletedArchiveCount?: number;
}

export interface AutopilotTargetInfo {
  country: string;
  city: string;
  categoryKey: string;
  categoryLabel: string;
  wealthTier?: 1 | 2 | 3;
}

export interface AutopilotTargetScope {
  noWebsite: boolean;
  improvableWebsite: boolean;
  costReduction: boolean;
  wealthPriority?: boolean;
  countries?: string[];
  categories?: string[];
  verifyBeforeSave?: boolean;
}

export interface AutopilotCountryOption {
  country: string;
  citiesCount: number;
  wealthTier: 1 | 2 | 3;
}

export interface AutopilotCategoryOption {
  key: string;
  label: string;
}

export interface AutopilotStatus {
  enabled: boolean;
  running: boolean;
  quotaPaused: boolean;
  pauseReason: string;
  activeJobId: string | null;
  activeJobIds?: string[];
  parallelWorkers?: number;
  cursor: number;
  totalTargets: number;
  cyclesCompleted: number;
  totalDiscovered: number;
  startedAt: string;
  lastError: string;
  targetScope: AutopilotTargetScope;
  currentTarget: AutopilotTargetInfo | null;
  activeTargets?: AutopilotTargetInfo[];
  nextTarget: AutopilotTargetInfo | null;
  availableCountries?: AutopilotCountryOption[];
  availableCategories?: AutopilotCategoryOption[];
}

export interface SmtpPoolAccountStatus {
  id: string;
  label: string;
  host: string;
  user: string;
  from: string;
  providerType: 'gmail' | 'brevo' | 'mailjet' | 'outlook' | 'custom';
  dailyLimit: number;
  maxSafeLimit: number;
  warmupEnabled: boolean;
  warmupDay: number;
  warmupStageLabel: string;
  sentToday: number;
  remainingToday: number;
  errorCount: number;
  inCooldown: boolean;
  cooldownUntil: string;
  lastError: string;
}

export interface SmtpStatusInfo {
  configured: boolean;
  botEmail?: string;
  warmupEnabled?: boolean;
  host?: string;
  user?: string;
  from?: string;
  poolCount?: number;
  totalDailyCapacity?: number;
  totalSentToday?: number;
  totalRemainingToday?: number;
  accounts?: SmtpPoolAccountStatus[];
}

export interface WarmupBatchFilters {
  minScore?: number;
  businessCategory?: string;
  presenceScope?: string;
  country?: string;
  countries?: string[];
  searchQuery?: string;
  businessIds?: string[];
}

export interface WarmupBatchPlan {
  botEmail: string;
  smtpConfigured: boolean;
  warmupDay: number;
  dailySafeCap: number;
  sentToday: number;
  remainingToday: number;
  recommendedBatchSize: number;
  readyWithEmailCount: number;
  approvedWithEmailCount: number;
  pendingWithEmailCount: number;
  availableCategories?: Array<{ value: string; count: number }>;
  availableCountries?: Array<{ value: string; code?: string; count: number }>;
}

export interface ProposalRecord {
  id: string;
  business_id: string;
  business_name?: string;
  business_city?: string;
  business_country?: string;
  business_website?: string;
  title: string;
  executive_summary: string;
  current_situation: string;
  verified_issues: string[];
  opportunities: string[];
  proposed_solution: string;
  features: string[];
  price_min_eur: number;
  price_max_eur: number;
  timeline: string;
  benefits: string[];
  next_steps: string[];
  created_at: string;
}

export interface ZeroCostServiceQuota {
  service_id: string;
  name: string;
  provider: string;
  category: string;
  cost_eur: number;
  requires_credit_card: boolean;
  requires_api_key?: boolean;
  has_api_key?: boolean;
  enabled: boolean;
  prohibited: boolean;
  daily_limit: number;
  monthly_limit: number;
  requests_today: number;
  requests_month: number;
  blocked_count: number;
  last_request_at: string;
  last_error: string;
  terms_note: string;
}

export interface OperationLog {
  id: string;
  action_type: string;
  entity_id: string;
  summary: string;
  created_at: string;
}

export interface HourlyAcquisitionPoint {
  hour: string; // YYYY-MM-DDTHH (UTC)
  count: number;
  durationSec: number;
  jobsCount: number;
  perMinute: number;
}

export interface AcquisitionRateSummary {
  perMinute: number;
  perHour: number;
  perDay: number;
  activeMinutes: number;
  activeHours: number;
  activeDays: number;
}

export interface DashboardStats {
  totalBusinesses: number;
  superSpecialAPlus: number;
  italySalesCallEligible: number;
  noWebsite: number;
  socialOnly: number;
  outdatedWebsites: number;
  technicalIssues: number;
  appOpportunities: number;
  analyzedCount: number;
  priorityLeads: number;
  verifiedContacts: number;
  preparedMessages: number;
  repliesReceived: number;
  totalOpportunities: number;
  pipelineMinEur: number;
  pipelineMaxEur: number;
  byCountry: Array<{ label: string; count: number }>;
  bySector: Array<{ label: string; count: number }>;
  byPresence: Array<{ label: string; category: string; count: number }>;
  byPriceTier: Array<{ label: string; count: number }>;
  byLeadTier: Array<{ label: string; count: number }>;
  acquisitionTrend: Array<{ date: string; count: number; durationSec?: number }>;
  hourlyAcquisitionDetails?: HourlyAcquisitionPoint[];
  acquisitionRates?: AcquisitionRateSummary;
}

export interface AppSettings {
  language: 'it' | 'en';
  auto_send_enabled: boolean;
  smtp_warmup_enabled?: boolean;
  ollama_url: string;
  ollama_model: string;
  sender_name: string;
  sender_company: string;
  sender_email: string;
  sender_phone?: string;
  gdpr_default_basis: string;
}

export type LeadsQuickScope =
  | 'all'
  | 'A_PLUS'
  | 'no_or_social'
  | 'outdated_dfg'
  | 'app_opportunities'
  | 'cost_reduction'
  | 'has_site_improvable'
  | 'active_opportunities'
  | 'verified_contacts'
  | 'analyzed_only'
  | 'A'
  | 'B'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H';

export interface LeadsNavigationFilter {
  scope?: LeadsQuickScope;
  country?: string;
  minScore?: number;
  label?: string;
}

export interface ChunkedBackupPartMeta {
  partIndex: number;
  totalParts: number;
  filename: string;
  bytes: number;
  businessesCount: number;
  messagesCount: number;
  proposalsCount: number;
}

export interface ChunkedBackupManifest {
  backupId: string;
  exportedAt: string;
  totalParts: number;
  totalBytes: number;
  totalBusinesses: number;
  totalMessages: number;
  totalProposals: number;
  parts: ChunkedBackupPartMeta[];
}

export interface BackupImportResult {
  ok: boolean;
  formatDetected: 'json_backup' | 'json_list' | 'csv';
  totalProcessed: number;
  insertedBusinesses: number;
  mergedBusinesses: number;
  skippedInvalid: number;
  restoredMessages: number;
  restoredProposals: number;
  totalInDatabase: number;
}

export type DeletionSource = 'contact_cleanup' | 'manual';

export interface DeletedBusinessRecord {
  id: string;
  name: string;
  category: string;
  sector: string;
  city: string;
  country: string;
  website_url: string;
  email: string;
  phone: string;
  presence_category: PresenceCategory;
  lead_score: number;
  deletion_source: DeletionSource;
  deletion_reason: string;
  deleted_at: string;
}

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

export interface AuthStatusInfo {
  configured: boolean;
  needsSetup: boolean;
  envControlled: boolean;
  demoMode?: boolean;
  emergencyUnlockAvailable: boolean;
  lockout: LockoutStatusInfo;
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

export interface SecurityBotBlockRecord {
  ip: string;
  reason: string;
  category: 'bot_ua' | 'scanner_probe' | 'flood' | 'manual';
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

export interface SecurityOverviewResponse {
  lockouts: AuthLockoutRecord[];
  botBlocks: SecurityBotBlockRecord[];
  events: SecurityEventRecord[];
  activeSessions: number;
  emergencyUnlockConfigured: boolean;
}

export interface ProfitHistoryRecord {
  id: string;
  previous_amount_eur: number;
  new_amount_eur: number;
  delta_eur: number;
  goal_eur: number;
  note: string;
  created_at: string;
}

export interface ProfitStateResponse {
  amountEur: number;
  goalEur: number;
  percentage: number;
  remainingEur: number;
  history: ProfitHistoryRecord[];
}

export type TimeOfDayPhase = 'morning' | 'afternoon' | 'evening' | 'night';
export type ThemePreference = 'auto' | TimeOfDayPhase;
