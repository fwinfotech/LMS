import { z } from 'zod';

/**
 * T015 — Zod-validated environment loader (Article XVII boundary validation).
 * Fails fast at boot with a clear message when a required variable is
 * missing or malformed. `apps/api/.env` is loaded when present (dev
 * convenience); explicit process env always wins.
 */

const base64Bytes = (minBytes: number, exact = false) =>
  z
    .string()
    .min(1)
    .superRefine((value, ctx) => {
      let decoded: Buffer;
      try {
        decoded = Buffer.from(value, 'base64');
      } catch {
        ctx.addIssue({ code: 'custom', message: 'must be valid base64' });
        return;
      }
      if (exact ? decoded.length !== minBytes : decoded.length < minBytes) {
        ctx.addIssue({
          code: 'custom',
          message: exact
            ? `must decode to exactly ${minBytes} bytes`
            : `must decode to at least ${minBytes} bytes`,
        });
      }
    });

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** HS256 signing key for jose JWTs — 32+ bytes, base64 (research R7). */
  JWT_SECRET: base64Bytes(32),
  /** AES-256-GCM key for TOTP secrets at rest — exactly 32 bytes (research R4). */
  MFA_ENC_KEY: base64Bytes(32, true),
  EMAIL_TRANSPORT: z.enum(['dev', 'smtp']).default('dev'),
  /**
   * Feature 025 — the SMS/WhatsApp messaging transport. `dev` (default) binds the in-memory
   * no-live-send DevOutboxAdapter; `twilio`/`gupshup` bind the env-wired ProviderStubAdapter
   * (warn + NO send) — a LIVE provider wiring is a follow-up (no interface change). Parity with
   * EMAIL_TRANSPORT / the standing no-live-send decision.
   */
  MESSAGING_TRANSPORT: z.enum(['dev', 'twilio', 'gupshup']).default('dev'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).default(15),
  REFRESH_IDLE_DAYS: z.coerce.number().int().min(1).default(7),
  REFRESH_ABSOLUTE_DAYS: z.coerce.number().int().min(1).default(30),
  TERMS_CURRENT_VERSION: z.string().min(1).default('2026-06-01'),
  /**
   * argon2id cost tuning (research R5 — OWASP profile by default). Tests
   * lower these for speed; production uses the defaults.
   */
  ARGON2_M_KIB: z.coerce.number().int().min(8).default(19456),
  ARGON2_T: z.coerce.number().int().min(1).default(2),
  ARGON2_P: z.coerce.number().int().min(1).default(1),
  // --- Meetings & scheduling (feature 002, research R6/R7/R9) ---------------
  MEETINGS_MATERIALIZE_HORIZON_DAYS: z.coerce.number().int().min(1).default(90),
  JOIN_WINDOW_OPEN_MIN: z.coerce.number().int().min(0).default(15),
  JOIN_GRACE_MIN: z.coerce.number().int().min(0).default(15),
  /** Comma-separated positive ints (minutes before start), parsed to number[]. */
  REMINDER_OFFSETS_MIN: z
    .string()
    .default('1440,10')
    .transform((value, ctx) => {
      const parts = value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      const offsets: number[] = [];
      for (const part of parts) {
        const n = Number(part);
        if (!Number.isInteger(n) || n <= 0) {
          ctx.addIssue({
            code: 'custom',
            message: `must be comma-separated positive integers (got "${part}")`,
          });
          return z.NEVER;
        }
        offsets.push(n);
      }
      if (offsets.length === 0) {
        ctx.addIssue({ code: 'custom', message: 'must list at least one offset' });
        return z.NEVER;
      }
      return offsets;
    }),
  MEETINGS_JOIN_BASE_URL: z.string().min(1).default('http://localhost:5173'),
  // --- Meeting access hardening (feature 028, FR-001/FR-004) -------------------
  /** Minimum length of a per-meeting passcode (US1). App-validated at set/rotate time. */
  MEETING_PASSCODE_MIN_LEN: z.coerce.number().int().min(1).default(6),
  /**
   * Master switch for the guest reconnect RE-PROOF gate (US3). When false the
   * tryReadmission re-proof gate is bypassed entirely (the legacy fast-path); when true a
   * reproof-required link demands a valid proof before re-admitting. Default true — but a
   * link only requires re-proof when its `reproofRequired` column is set, so this is a
   * global kill-switch, not a per-link enabler.
   */
  MEETING_REPROOF_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // --- Lobby, waiting room & admission (feature 003, research R1/R12) --------
  /** Seconds of idle (lastSeenAt) before a WAITING arrival is swept to LEFT. */
  LOBBY_WAITING_IDLE_SEC: z.coerce.number().int().min(1).default(120),
  /** Mount the socket.io /lobby gateway? false ⇒ REST poll only. */
  LOBBY_REALTIME_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // --- Audio/video session experience (feature 004, research R1/R3/R8/R9) ----
  /**
   * SFU (LiveKit) connection target + credentials. EMPTY in dev/test ⇒ the
   * MediaServerPort default adapter computes tokens locally and never connects
   * (serverUrl returned null). LIVEKIT_API_SECRET is a secret — redacted in
   * logs (Article XIII).
   */
  LIVEKIT_URL: z.string().default(''),
  LIVEKIT_API_KEY: z.string().default(''),
  LIVEKIT_API_SECRET: z.string().default(''),
  /** Short media-credential lifetime (seconds); renewal re-mints (FR-024/FR-025). */
  MEDIA_TOKEN_TTL_SEC: z.coerce.number().int().min(30).default(300),
  /**
   * Bounded auto-reconnect window (seconds): within it presence is preserved,
   * after it the participant is DISCONNECTED and droppedAt is set (R9/FR-017/FR-018).
   */
  MEDIA_RECONNECT_WINDOW_SEC: z.coerce.number().int().min(5).default(60),
  /** Sustained-low-bandwidth duration before the client forces audio-first (R3/FR-015). */
  MEDIA_LOW_BANDWIDTH_SUSTAINED_SEC: z.coerce.number().int().min(1).default(8),
  /** Mount the socket.io /session gateway? false ⇒ REST poll only (tests use false). */
  SESSION_REALTIME_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // --- Screen sharing & visual collaboration (feature 005, FR-016/FR-018) -----
  /** Maximum simultaneous screen shares per room. 1 at MVP; N>1 needs no reshape. */
  SCREEN_SHARE_MAX_CONCURRENT: z.coerce.number().int().min(1).default(1),
  /** Auto-raise the presenter to the room spotlight on share-start (off by default). */
  SCREEN_SHARE_AUTO_SPOTLIGHT: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // --- Chat & message history (feature 006, FR-004/FR-016/Article X) ----------
  /** Maximum chat message length in characters (FR-004). */
  CHAT_MESSAGE_MAX_CHARS: z.coerce.number().int().min(1).default(4000),
  /** Safe-default retention window: meeting-end + N days when 014 supplies none (FR-016). */
  CHAT_RETENTION_DEFAULT_DAYS: z.coerce.number().int().min(0).default(30),
  /** Mount the retention @Cron sweeper? false ⇒ tests invoke it directly (Article X). */
  CHAT_RETENTION_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // --- Breakout rooms & session segmentation (feature 007, FR-013/Article X) --
  /** The grace-warning window (seconds) before a timed breakout auto-return (FR-013). */
  BREAKOUT_CLOSING_WARNING_SEC: z.coerce.number().int().min(0).default(60),
  /** Mount the breakout-timer @Cron sweeper? false ⇒ tests invoke sweepDueTimers() (Article X). */
  BREAKOUT_TIMER_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // --- Recording & playback (feature 008, FR-009/FR-012/FR-019/Article X) ------
  /** Safe-default retention window: meeting-end + N days when 014 supplies none (FR-019). */
  RECORDING_RETENTION_DEFAULT_DAYS: z.coerce.number().int().min(0).default(30),
  /**
   * Optional per-vertical retention override map (JSON string → record). Shorter
   * for therapy, longer for education (FR-019/SC-015). A malformed/absent value is
   * the safe empty map (the default-days applies) — the boundary-validation rule
   * (Article XVII): never throw on a bad override, fall back to {}.
   */
  RECORDING_RETENTION_DEFAULT_BY_VERTICAL: z
    .string()
    .default('{}')
    .transform((value) => {
      try {
        const parsed: unknown = JSON.parse(value);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return {} as Record<string, number>;
        }
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v;
        }
        return out;
      } catch {
        return {} as Record<string, number>;
      }
    }),
  /** The signed access URL lifetime (seconds); after expiry a fresh request is required (FR-012). */
  RECORDING_ACCESS_URL_TTL_SEC: z.coerce.number().int().min(30).default(300),
  /** Mount the retention @Cron sweeper? false ⇒ tests invoke sweepDueRecordings() (Article X). */
  RECORDING_RETENTION_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  /** The filesystem-fallback object-store root for dev/tests (S3 is the prod binding). */
  RECORDING_STORAGE_DIR: z.string().min(1).default('.recordings'),
  /**
   * AES-256-GCM key for encrypt-at-rest (the MFA_ENC_KEY shape: base64, exactly 32
   * bytes). A dev default (32 zero bytes) keeps dev/test runnable; prod overrides.
   */
  RECORDING_ENC_KEY: base64Bytes(32, true).default(
    Buffer.alloc(32, 0).toString('base64'),
  ),
  // --- AI consent & transcription (feature 033, FR-001/FR-006) -----------------
  /**
   * Mount the live ASR/caption streaming + summarization adapters? false ⇒ the mock
   * deterministic adapters are bound (the control-plane is buildable now; live ASR /
   * Claude summarization are a flagged follow-up behind the ports). Today the mock
   * adapters are always used; this flag gates the future real binding (Article XVII).
   */
  TRANSCRIPTION_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Mount the transcript/summary retention @Cron sweeper? false ⇒ tests invoke it directly (Article X). */
  TRANSCRIPTION_RETENTION_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Safe-default retention window: transcription-end + N days (FR-006). The 008 precedent. */
  TRANSCRIPTION_RETENTION_DEFAULT_DAYS: z.coerce.number().int().min(0).default(30),
  /**
   * Optional per-vertical retention override map (JSON string → record). Shorter for
   * therapy, longer for education. A malformed/absent value is the safe empty map (the
   * default-days applies) — the boundary-validation rule (Article XVII): never throw.
   */
  TRANSCRIPTION_RETENTION_DEFAULT_BY_VERTICAL: z
    .string()
    .default('{}')
    .transform((value) => {
      try {
        const parsed: unknown = JSON.parse(value);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return {} as Record<string, number>;
        }
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v;
        }
        return out;
      } catch {
        return {} as Record<string, number>;
      }
    }),
  // --- Tele-therapy clinical documentation (feature 035, FR-009/Article X) -----
  /**
   * Mount the clinical-record retention @Cron sweeper? false ⇒ tests invoke
   * sweepDueClinicalRecords() directly (Article X — server-authoritative, not timing-
   * dependent). Default false; the AppModule disables ALL crons under NODE_ENV=test anyway.
   * The sweeper deletes due version blobs (the encrypted bodies) while preserving the records
   * + the append-only event ledger + the contentHash (FR-009/INV-5); a legal-held record is
   * suppressed (the hold delays, never cancels).
   */
  CLINICAL_RETENTION_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Safe-default retention window (days) for a clinical record's version blobs when no
   * per-vertical/014 policy supplies one. Clinical records are long-retained (statutory
   * tele-health requirements); a high default. The 008/033 retention precedent.
   */
  CLINICAL_RETENTION_DEFAULT_DAYS: z.coerce.number().int().min(0).default(3650),
  // --- Audit logs & compliance evidence (feature 009, FR-032) -----------------
  /**
   * The audit log's OWN retention default. The audit trail is the
   * longest-retained data class and is NOT auto-deleted by default — the safe
   * long "retain" default. A one-value enum today; feature 014 widens it
   * (consumed via the AuditRetentionPort seam) without reshaping this feature.
   */
  AUDIT_RETENTION_DEFAULT: z.enum(['retain']).default('retain'),
  // --- Files & document workflow (feature 010, FR-002/FR-003/FR-004/FR-020) ---
  /** The filesystem-fallback object-store root for dev/tests (S3 is the prod binding). Gitignored. */
  FILE_STORAGE_DIR: z.string().min(1).default('.files'),
  /**
   * AES-256-GCM key for encrypt-at-rest (the MFA_ENC_KEY shape: base64, exactly 32
   * bytes). A dev default (32 zero bytes) keeps dev/test runnable; prod overrides.
   */
  FILE_ENC_KEY: base64Bytes(32, true).default(Buffer.alloc(32, 0).toString('base64')),
  /** The signed upload-target URL lifetime (seconds); single-use + expiring (FR-002). */
  FILE_UPLOAD_URL_TTL_SEC: z.coerce.number().int().min(30).default(300),
  /** The signed preview/download URL lifetime (seconds) (FR-012). */
  FILE_ACCESS_URL_TTL_SEC: z.coerce.number().int().min(30).default(300),
  /** The org-configurable max upload size ceiling — 25 MiB safe default (FR-004). */
  FILE_MAX_SIZE_BYTES: z.coerce.number().int().min(1).default(26214400),
  /** The org-configurable allow-list (comma-separated MIME types → readonly string[]) (FR-004). */
  FILE_ALLOWED_MIME_TYPES: z
    .string()
    .default(
      'application/pdf,image/png,image/jpeg,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    )
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    ),
  /** Safe-default expiry/retention window = createdAt + N days when 014 supplies none (FR-020). */
  FILE_RETENTION_DEFAULT_DAYS: z.coerce.number().int().min(0).default(30),
  /** Mount the retention @Cron sweeper? false ⇒ tests invoke sweepDueFiles() (Article X). */
  FILE_RETENTION_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // --- Attendance & participation tracking (feature 013, FR-007/FR-012/R2) -----
  /**
   * The safe-default min-minutes completion rule when no template/org rule is set
   * (FR-012). 0 = "present if any presence" (the documented SAFE_DEFAULT_ANY_PRESENCE
   * verdict) — every session has a defined verdict.
   */
  ATTENDANCE_DEFAULT_MIN_MINUTES: z.coerce.number().int().min(0).default(0),
  /** Late-join grace (seconds) past the session start before the lateJoin flag is set (FR-007). */
  ATTENDANCE_LATE_JOIN_GRACE_SEC: z.coerce.number().int().min(0).default(300),
  /** Early-leave margin (seconds) before the session end below which earlyLeave is set (FR-007). */
  ATTENDANCE_EARLY_LEAVE_MARGIN_SEC: z.coerce.number().int().min(0).default(300),
  // --- Admin console: per-data-class retention bounds (feature 014, FR-010) -----
  // The platform min/max bounds the retention service validates a configured value
  // against (an out-of-bounds value → 400 RETENTION_OUT_OF_BOUNDS, nothing saved).
  // Safe defaults so dev/test run with none set. AUDIT_LOG has a high floor and no
  // ceiling (RETAIN is allowed); attendance floors at 30 days (evidence).
  CHAT_RETENTION_MIN_DAYS: z.coerce.number().int().min(0).default(1),
  CHAT_RETENTION_MAX_DAYS: z.coerce.number().int().min(0).default(3650),
  RECORDING_RETENTION_MIN_DAYS: z.coerce.number().int().min(0).default(1),
  RECORDING_RETENTION_MAX_DAYS: z.coerce.number().int().min(0).default(3650),
  FILE_RETENTION_MIN_DAYS: z.coerce.number().int().min(0).default(1),
  FILE_RETENTION_MAX_DAYS: z.coerce.number().int().min(0).default(3650),
  ATTENDANCE_RETENTION_MIN_DAYS: z.coerce.number().int().min(0).default(30),
  ATTENDANCE_RETENTION_MAX_DAYS: z.coerce.number().int().min(0).default(3650),
  AUDIT_RETENTION_MIN_DAYS: z.coerce.number().int().min(0).default(365),
  // --- Billing & subscriptions (feature 015, FR-017/FR-018/Article X/XII) -------
  /**
   * The payment processor mode. `mock` (the only value tonight) is the deterministic
   * MockRazorpayAdapter — NO live calls; live-mode is a later operational swap with no
   * interface change.
   */
  RAZORPAY_MODE: z.enum(['mock']).default('mock'),
  /** HMAC secret for the mock webhook signature (a dev default; redacted in logs). */
  WEBHOOK_SIGNING_SECRET: z.string().min(1).default('mock-webhook-secret-dev'),
  /** Default trial length (days) for a new subscription (Article X transition input). */
  TRIAL_DEFAULT_DAYS: z.coerce.number().int().min(0).default(14),
  /** PAST_DUE grace window (days): within it entitlements are retained, beyond it withdrawn. */
  PAST_DUE_GRACE_DAYS: z.coerce.number().int().min(0).default(7),
  /** India GST rate (percent) — a documented flat-rate simplification (FR-022). */
  GST_RATE_PERCENT: z.coerce.number().int().min(0).max(100).default(18),
  /** The billing currency (INR). */
  BILLING_CURRENCY: z.string().min(1).default('INR'),
  /** Mount the trial/period/grant @Cron sweeper? false ⇒ tests invoke sweep() (Article X). */
  BILLING_TRIAL_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // --- Monetization depth: metering / COGS / dunning / coupons (feature 040) ----
  /** The ISO currency codes a plan may price in (CSV; the issuer accepts only these). */
  SUPPORTED_BILLING_CURRENCIES: z.string().min(1).default('INR,USD,EUR,GBP'),
  /** Mount the usage-meter @Cron sweep? false ⇒ tests invoke meterDue() (Article X). */
  USAGE_METER_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Mount the COGS-refresh @Cron sweep? false ⇒ tests invoke refreshCogs() (Article X). */
  COGS_REFRESH_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Mount the dunning @Cron sweep? false ⇒ tests invoke sweep() (Article X). */
  DUNNING_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Max dunning retry attempts before the schedule exhausts → the subscription lapses (FR-006). */
  DUNNING_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(4),
  /** Dunning exponential-backoff base (seconds): backoff(attempt) ≈ base * 2^(attempt-1). */
  DUNNING_BACKOFF_BASE_SEC: z.coerce.number().int().min(1).default(86400),
  /**
   * Per-meter unit cost seed (CSV of meter=unitCostMicro pairs) for the COGS read-model: the cost
   * of ONE micro-unit of the meter in minor units × 1e6 (so costMinor = round(quantityMicro ×
   * unitCostMicro / 1e12)). Seeded into CostRate at boot (upsert by meter; never duplicates).
   */
  COGS_UNIT_COST_BY_METER: z
    .string()
    .min(1)
    .default(
      'SFU_PARTICIPANT_MINUTES=10,RECORDING_GB_STORED=200,AI_TRANSCRIPTION_TOKENS=2',
    ),
  // --- Public booking + client payment collection (feature 034) ----------------
  /**
   * HMAC secret for the SEPARATE booking-collection webhook signature (a dev default;
   * redacted in logs). DISJOINT from WEBHOOK_SIGNING_SECRET so the two pipelines never share a
   * secret — the client→practitioner collection callback is verified with THIS key only.
   */
  BOOKING_PAYMENT_WEBHOOK_SECRET: z.string().min(1).default('booking-webhook-secret-dev'),
  /**
   * Mount the booking fee / expired-hold @Cron sweeper? false ⇒ tests invoke it directly and
   * the explicit admin no-show / cancel ships first (Article X). A flagged follow-up.
   */
  BOOKING_FEE_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Default late-cancel window (minutes) for a page that does not override it (FR-006). */
  BOOKING_DEFAULT_LATE_CANCEL_WINDOW_MIN: z.coerce.number().int().min(0).default(60),
  // --- E-invoicing / IRN (feature 024) ----------------------------------------
  /**
   * The e-invoicing/IRN provider. Only the deterministic NETWORK-FREE 'mock' tonight
   * (MockEInvoiceAdapter — no live IRP call, no vendor SDK). Live-mode is a later operational
   * swap with NO interface change.
   */
  EINVOICE_PROVIDER: z.enum(['mock']).default('mock'),
  /** Whether e-invoice IRN generation is permitted (the POST surface 422s when false). */
  EINVOICE_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // --- Notifications & reminders (feature 016, research env table) -------------
  /** Master NO-LIVE-SEND switch. false everywhere tonight: render + record, never transmit. */
  NOTIFICATION_LIVE_SEND: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** A reminder offset ≤ this (minutes) renders the JOIN_NOW state, else STARTING_SOON. */
  JOIN_NOW_THRESHOLD_MIN: z.coerce.number().int().min(0).default(15),
  /** The someone-waiting coalescing bucket size (seconds): arrivals in one bucket → one alert. */
  WAITING_COALESCE_WINDOW_SEC: z.coerce.number().int().min(1).default(120),
  /** HMAC secret for the provider webhook signature (a dev default; redacted in logs). */
  NOTIFICATION_WEBHOOK_SECRET: z.string().min(1).default('notification-webhook-secret-dev'),
  /** Safe-default retention window (days) for the delivery log when 014 supplies none. */
  NOTIFICATION_LOG_RETENTION_DEFAULT_DAYS: z.coerce.number().int().min(0).default(365),
  // --- Branding & white-labeling (feature 017, research R6/R16) ----------------
  /** The filesystem-fallback brand-asset store root for dev/tests (S3 is the prod binding). Gitignored. */
  BRAND_ASSET_STORAGE_DIR: z.string().min(1).default('.branding'),
  /**
   * AES-256-GCM key for encrypt-at-rest (the MFA_ENC_KEY shape: base64, exactly 32
   * bytes). A dev default (32 zero bytes) keeps dev/test runnable; prod overrides.
   */
  BRAND_ASSET_ENC_KEY: base64Bytes(32, true).default(
    Buffer.alloc(32, 0).toString('base64'),
  ),
  /** Max brand-asset upload size — 2 MiB safe default (FR-004/R16). */
  BRAND_ASSET_MAX_SIZE_BYTES: z.coerce.number().int().min(1).default(2097152),
  // --- Analytics & reporting (feature 018, research R2/R5) --------------------
  /**
   * Mount the analytics-refresh @Cron sweeper? false ⇒ tests invoke refreshDue()
   * directly (Article X — server-authoritative, not timing-dependent). Default true
   * for dev/prod; the AppModule disables ALL crons under NODE_ENV=test anyway.
   */
  ANALYTICS_REFRESH_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  /**
   * Small-cohort suppression threshold k (research R5): a suppressible aggregate whose
   * distinct-individual cohort is < k is suppressed server-side. Default 5 (the standard
   * small-cell-suppression value); min 1.
   */
  ANALYTICS_MIN_COHORT_SIZE: z.coerce.number().int().min(1).default(5),
  // --- Integrations (feature 019, research R2/R5/R6/R7/R10) -------------------
  /** Max webhook delivery attempts before a delivery is marked FAILED (still replayable). */
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(6),
  /** Exponential-backoff base (seconds): backoff(attempt) ≈ base * 2^(attempt-1) + jitter. */
  WEBHOOK_BACKOFF_BASE_SEC: z.coerce.number().int().min(1).default(30),
  /** Mount the @Cron webhook-dispatch sweeper? false ⇒ tests invoke dispatchDue() (Article X). */
  WEBHOOK_DISPATCH_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** OAuth client-credentials access-token lifetime (seconds). */
  OAUTH_TOKEN_TTL_SEC: z.coerce.number().int().min(1).default(900),
  /** Safe-permissive per-credential/org rate limit (requests/min) when no plan entitlement is set. */
  INTEGRATION_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(600),
  /**
   * AES-256-GCM key for the webhook signing-secret-at-rest (the MFA_ENC_KEY shape:
   * base64, exactly 32 bytes). The signing secret is reproducible (encrypted, not hashed)
   * so the HMAC can be recomputed at dispatch. A dev default (32 zero bytes) keeps
   * dev/test runnable; prod overrides.
   */
  INTEGRATION_SIGNING_ENC_KEY: base64Bytes(32, true).default(
    Buffer.alloc(32, 0).toString('base64'),
  ),
  // --- Interop exports + data import (feature 039) -----------------------------
  /**
   * The FHIR (therapy) export provider binding. 'mock' = the deterministic, network-free
   * MockFhirExportAdapter (the only binding tonight). A live ABDM/FHIR-R4 submission is a
   * flagged follow-up behind the SAME FhirExportPort (an operational swap, no interface change —
   * the 019 ConnectorPort V2 precedent).
   */
  INTEROP_FHIR_PROVIDER: z.enum(['mock', 'live']).default('mock'),
  /**
   * The legal DMS (law) export provider binding. 'mock' = the deterministic, network-free
   * MockLegalDmsExportAdapter. A live court-DMS push is a flagged follow-up behind the SAME
   * LegalDmsExportPort.
   */
  INTEROP_DMS_PROVIDER: z.enum(['mock', 'live']).default('mock'),
  /**
   * The LMS grade-passback (education) export provider binding. 'mock' = the deterministic,
   * network-free MockLmsGradeExportAdapter. A live LTI 1.3 + AGS passback is a flagged follow-up
   * behind the SAME LmsGradeExportPort.
   */
  INTEROP_LMS_PROVIDER: z.enum(['mock', 'live']).default('mock'),
  /**
   * The maximum number of data rows accepted in a single import CSV (a safe-default bound; the
   * boundary rejects a larger CSV with VALIDATION_FAILED rather than processing it). Async
   * large-batch import is a flagged follow-up.
   */
  INTEROP_IMPORT_MAX_ROWS: z.coerce.number().int().min(1).default(5000),
  // --- Data-principal rights portal (feature 021) -----------------------------
  /**
   * Mount the @Cron overdue sweeper? false ⇒ tests invoke markOverdueDue() directly
   * (Article X — server-authoritative, not timing-dependent). Default false; the
   * AppModule disables ALL crons under NODE_ENV=test anyway.
   */
  RIGHTS_REQUEST_OVERDUE_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** The DPDP fulfilment SLA window (days): dueAt = createdAt + N days. Default 30. */
  RIGHTS_REQUEST_SLA_DAYS: z.coerce.number().int().min(1).default(30),
  /**
   * Feature 022 — the synthetic, non-routable Data Protection Board notice address used by
   * the breach dispatcher under no-live-send. A live deployment swaps this for the real
   * Board channel (an operational change, no interface change).
   */
  BREACH_BOARD_NOTICE_ADDRESS: z.string().default('dpb@notices.invalid'),
  // --- Verified party/witness identity (feature 029) --------------------------
  /**
   * Whether a LIVE identity-proofing vendor is permitted behind IDENTITY_PROOFING_PORT.
   * Default false EVERYWHERE tonight: the deterministic MockIdentityProofingAdapter is bound,
   * NO live IDV call is made in dev/tests. A live adapter rebinds the port with no interface
   * change when this is true (a documented follow-up — no live vendor integration in this slice).
   */
  IDENTITY_PROOFING_LIVE_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // --- Tele-law privilege & evidence (feature 030, FR-006/Article X) ----------
  /**
   * Mount the @Cron privilege resolve-on-session-end sweeper? false ⇒ tests invoke
   * resolvePending() directly (Article X — server-authoritative, not timing-dependent).
   * Default false; the AppModule disables ALL crons under NODE_ENV=test anyway. The
   * sweeper closes OPEN privilege intervals on ended sessions as RESOLVED_ON_END so no
   * un-redacted privileged span persists past a host disconnect (FR-006).
   */
  PRIVILEGE_RESOLVE_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // --- Enterprise SSO + SCIM (feature 032) ------------------------------------
  /**
   * Whether the inbound SCIM 2.0 provisioning surface (/scim/v2/*) is enabled. Default
   * false EVERYWHERE: an org's SCIM connection is also default-deny until a bearer is
   * issued, but this is the platform-level kill switch. Tests flip it on per-suite. A
   * live deployment enables it once HR/IdP push is provisioned (an operational change,
   * no interface change). When false the @Public SCIM surface default-denies (404).
   */
  SCIM_PROVISIONING_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * The freshness window (seconds) an SSO assertion's issuedAt may be from now before the
   * deterministic MockSamlOidcAdapter rejects it as stale (the replay-window discipline; a
   * live xml-dsig/JWKS adapter applies its own NotBefore/NotOnOrAfter). Default 300 (5 min).
   */
  SSO_ASSERTION_MAX_SKEW_SEC: z.coerce.number().int().min(1).default(300),
  // --- EDUCATION courses, cohorts & enrollment (feature 037, FR-004) -----------
  /**
   * Mount the @Cron cohort-completion sweeper (auto-finalize once every cohort session has
   * ended)? false ⇒ the explicit admin completion:finalize ships first and tests invoke the
   * derivation directly (Article X — server-authoritative, not timing-dependent). Default false;
   * the AppModule disables ALL crons under NODE_ENV=test anyway. A flagged follow-up.
   */
  COURSE_COMPLETION_SWEEP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // --- In-session engagement (feature 038, polls/quizzes, Q&A, reactions) ------
  /**
   * The reaction-aggregate window length (seconds): a reaction increments the count of the
   * current floored window only (FR-006). Per-window aggregates are persisted; there is NO
   * per-participant row. Default 5 seconds (a snappy burst window); min 1.
   */
  REACTION_WINDOW_SEC: z.coerce.number().int().min(1).default(5),
  /**
   * Per-identity reaction rate limit: the max reactions one identity may send inside one
   * window before a 429 REACTION_RATE_LIMITED (FR-006). Best-effort per-instance (in-memory
   * token bucket) at MVP; a cluster-safe limiter is a scale follow-up. Default 5; min 1.
   */
  REACTION_MAX_PER_WINDOW: z.coerce.number().int().min(1).default(5),
});

export interface ApiEnv {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly databaseUrl: string;
  readonly jwtSecret: Uint8Array;
  readonly mfaEncKey: Uint8Array;
  readonly emailTransport: 'dev' | 'smtp';
  // Feature 025 — multichannel notifications (SMS + WhatsApp).
  readonly messagingTransport: 'dev' | 'twilio' | 'gupshup';
  readonly accessTokenTtlMin: number;
  readonly refreshIdleDays: number;
  readonly refreshAbsoluteDays: number;
  readonly termsCurrentVersion: string;
  readonly argon2: { mKib: number; t: number; p: number };
  readonly meetingsMaterializeHorizonDays: number;
  readonly joinWindowOpenMin: number;
  readonly joinGraceMin: number;
  readonly reminderOffsetsMin: readonly number[];
  readonly meetingsJoinBaseUrl: string;
  readonly meetingPasscodeMinLen: number;
  readonly meetingReproofEnabled: boolean;
  readonly lobbyWaitingIdleSec: number;
  readonly lobbyRealtimeEnabled: boolean;
  readonly livekitUrl: string;
  readonly livekitApiKey: string;
  readonly livekitApiSecret: string;
  readonly mediaTokenTtlSec: number;
  readonly mediaReconnectWindowSec: number;
  readonly mediaLowBandwidthSustainedSec: number;
  readonly sessionRealtimeEnabled: boolean;
  readonly screenShareMaxConcurrent: number;
  readonly screenShareAutoSpotlight: boolean;
  readonly chatMessageMaxChars: number;
  readonly chatRetentionDefaultDays: number;
  readonly chatRetentionSweepEnabled: boolean;
  readonly breakoutClosingWarningSec: number;
  readonly breakoutTimerSweepEnabled: boolean;
  readonly recordingRetentionDefaultDays: number;
  readonly recordingRetentionDefaultByVertical: Readonly<Record<string, number>>;
  readonly recordingAccessUrlTtlSec: number;
  readonly recordingRetentionSweepEnabled: boolean;
  readonly recordingStorageDir: string;
  readonly recordingEncKey: Uint8Array;
  readonly transcriptionEnabled: boolean;
  readonly transcriptionRetentionSweepEnabled: boolean;
  readonly transcriptionRetentionDefaultDays: number;
  readonly transcriptionRetentionDefaultByVertical: Readonly<Record<string, number>>;
  // Feature 035 — tele-therapy clinical documentation.
  readonly clinicalRetentionSweepEnabled: boolean;
  readonly clinicalRetentionDefaultDays: number;
  readonly auditRetentionDefault: 'retain';
  readonly fileStorageDir: string;
  readonly fileEncKey: Uint8Array;
  readonly fileUploadUrlTtlSec: number;
  readonly fileAccessUrlTtlSec: number;
  readonly fileMaxSizeBytes: number;
  readonly fileAllowedMimeTypes: readonly string[];
  readonly fileRetentionDefaultDays: number;
  readonly fileRetentionSweepEnabled: boolean;
  readonly attendanceDefaultMinMinutes: number;
  readonly attendanceLateJoinGraceSec: number;
  readonly attendanceEarlyLeaveMarginSec: number;
  // Feature 014 — per-data-class retention bounds (FR-010). `null` max = no ceiling.
  readonly chatRetentionMinDays: number;
  readonly chatRetentionMaxDays: number;
  readonly recordingRetentionMinDays: number;
  readonly recordingRetentionMaxDays: number;
  readonly fileRetentionMinDays: number;
  readonly fileRetentionMaxDays: number;
  readonly attendanceRetentionMinDays: number;
  readonly attendanceRetentionMaxDays: number;
  readonly auditRetentionMinDays: number;
  // Feature 015 — billing & subscriptions.
  readonly razorpayMode: 'mock';
  readonly webhookSigningSecret: string;
  readonly trialDefaultDays: number;
  readonly pastDueGraceDays: number;
  readonly gstRatePercent: number;
  readonly billingCurrency: string;
  readonly billingTrialSweepEnabled: boolean;
  // Feature 040 — monetization depth (multi-currency + metering + COGS + dunning + coupons).
  readonly supportedBillingCurrencies: readonly string[];
  readonly usageMeterSweepEnabled: boolean;
  readonly cogsRefreshSweepEnabled: boolean;
  readonly dunningSweepEnabled: boolean;
  readonly dunningMaxAttempts: number;
  readonly dunningBackoffBaseSec: number;
  readonly cogsUnitCostByMeter: Readonly<Record<string, bigint>>;
  // Feature 034 — public booking + client payment collection.
  readonly bookingPaymentWebhookSecret: string;
  readonly bookingFeeSweepEnabled: boolean;
  readonly bookingDefaultLateCancelWindowMin: number;
  // Feature 024 — e-invoicing / IRN.
  readonly eInvoiceProvider: 'mock';
  readonly eInvoiceEnabled: boolean;
  // Feature 016 — notifications & reminders.
  readonly notificationLiveSend: boolean;
  readonly joinNowThresholdMin: number;
  readonly waitingCoalesceWindowSec: number;
  readonly notificationWebhookSecret: string;
  readonly notificationLogRetentionDefaultDays: number;
  // Feature 017 — branding & white-labeling.
  readonly brandAssetStorageDir: string;
  readonly brandAssetEncKey: Uint8Array;
  readonly brandAssetMaxSizeBytes: number;
  // Feature 018 — analytics & reporting.
  readonly analyticsRefreshSweepEnabled: boolean;
  readonly analyticsMinCohortSize: number;
  // Feature 019 — integrations.
  readonly webhookMaxAttempts: number;
  readonly webhookBackoffBaseSec: number;
  readonly webhookDispatchSweepEnabled: boolean;
  readonly oauthTokenTtlSec: number;
  readonly integrationRateLimitPerMin: number;
  readonly integrationSigningEncKey: Uint8Array;
  // Feature 039 — interop exports + data import.
  readonly interopFhirProvider: 'mock' | 'live';
  readonly interopDmsProvider: 'mock' | 'live';
  readonly interopLmsProvider: 'mock' | 'live';
  readonly interopImportMaxRows: number;
  // Feature 021 — data-principal rights portal.
  readonly rightsRequestOverdueSweepEnabled: boolean;
  readonly rightsRequestSlaDays: number;
  // Feature 022 — personal-data breach notification.
  readonly breachBoardNoticeAddress: string;
  // Feature 029 — verified party/witness identity.
  readonly identityProofingLiveEnabled: boolean;
  // Feature 030 — tele-law privilege & evidence.
  readonly privilegeResolveSweepEnabled: boolean;
  // Feature 032 — enterprise SSO + SCIM.
  readonly scimProvisioningEnabled: boolean;
  readonly ssoAssertionMaxSkewSec: number;
  // Feature 037 — EDUCATION courses, cohorts & enrollment.
  readonly courseCompletionSweepEnabled: boolean;
  // Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions).
  readonly reactionWindowSec: number;
  readonly reactionMaxPerWindow: number;
}

/** Injection token for the validated environment. */
export const API_ENV = Symbol('API_ENV');

/**
 * Feature 040 — parse the COGS_UNIT_COST_BY_METER CSV ('METER=micro,METER=micro,…') into a
 * meter→bigint map (unit cost in minor units × 1e6 per micro-unit). A malformed pair is skipped
 * (the CostRate seed only writes recognized meters; an absent meter simply has no rate row).
 */
function parseUnitCostByMeter(raw: string): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const pair of raw.split(',')) {
    const [meter, value] = pair.split('=').map((s) => s.trim());
    if (meter === undefined || value === undefined || meter.length === 0) continue;
    if (!/^\d+$/.test(value)) continue;
    out[meter] = BigInt(value);
  }
  return out;
}

let cached: ApiEnv | null = null;

/** Loads `.env` once (when present) without overriding explicit env vars. */
function loadDotEnvFile(): void {
  try {
    // Node 24: throws when the file does not exist — that is fine.
    process.loadEnvFile();
  } catch {
    /* no .env file — explicit environment only */
  }
}

export function loadApiEnv(): ApiEnv {
  if (cached !== null) return cached;
  loadDotEnvFile();

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `Invalid API environment (see apps/api/.env.example):\n${problems}`,
    );
  }

  const env = parsed.data;
  cached = {
    nodeEnv: env.NODE_ENV,
    databaseUrl: env.DATABASE_URL,
    jwtSecret: new Uint8Array(Buffer.from(env.JWT_SECRET, 'base64')),
    mfaEncKey: new Uint8Array(Buffer.from(env.MFA_ENC_KEY, 'base64')),
    emailTransport: env.EMAIL_TRANSPORT,
    messagingTransport: env.MESSAGING_TRANSPORT,
    accessTokenTtlMin: env.ACCESS_TOKEN_TTL_MIN,
    refreshIdleDays: env.REFRESH_IDLE_DAYS,
    refreshAbsoluteDays: env.REFRESH_ABSOLUTE_DAYS,
    termsCurrentVersion: env.TERMS_CURRENT_VERSION,
    argon2: { mKib: env.ARGON2_M_KIB, t: env.ARGON2_T, p: env.ARGON2_P },
    meetingsMaterializeHorizonDays: env.MEETINGS_MATERIALIZE_HORIZON_DAYS,
    joinWindowOpenMin: env.JOIN_WINDOW_OPEN_MIN,
    joinGraceMin: env.JOIN_GRACE_MIN,
    reminderOffsetsMin: env.REMINDER_OFFSETS_MIN,
    meetingsJoinBaseUrl: env.MEETINGS_JOIN_BASE_URL,
    meetingPasscodeMinLen: env.MEETING_PASSCODE_MIN_LEN,
    meetingReproofEnabled: env.MEETING_REPROOF_ENABLED,
    lobbyWaitingIdleSec: env.LOBBY_WAITING_IDLE_SEC,
    lobbyRealtimeEnabled: env.LOBBY_REALTIME_ENABLED,
    livekitUrl: env.LIVEKIT_URL,
    livekitApiKey: env.LIVEKIT_API_KEY,
    livekitApiSecret: env.LIVEKIT_API_SECRET,
    mediaTokenTtlSec: env.MEDIA_TOKEN_TTL_SEC,
    mediaReconnectWindowSec: env.MEDIA_RECONNECT_WINDOW_SEC,
    mediaLowBandwidthSustainedSec: env.MEDIA_LOW_BANDWIDTH_SUSTAINED_SEC,
    sessionRealtimeEnabled: env.SESSION_REALTIME_ENABLED,
    screenShareMaxConcurrent: env.SCREEN_SHARE_MAX_CONCURRENT,
    screenShareAutoSpotlight: env.SCREEN_SHARE_AUTO_SPOTLIGHT,
    chatMessageMaxChars: env.CHAT_MESSAGE_MAX_CHARS,
    chatRetentionDefaultDays: env.CHAT_RETENTION_DEFAULT_DAYS,
    chatRetentionSweepEnabled: env.CHAT_RETENTION_SWEEP_ENABLED,
    breakoutClosingWarningSec: env.BREAKOUT_CLOSING_WARNING_SEC,
    breakoutTimerSweepEnabled: env.BREAKOUT_TIMER_SWEEP_ENABLED,
    recordingRetentionDefaultDays: env.RECORDING_RETENTION_DEFAULT_DAYS,
    recordingRetentionDefaultByVertical: env.RECORDING_RETENTION_DEFAULT_BY_VERTICAL,
    recordingAccessUrlTtlSec: env.RECORDING_ACCESS_URL_TTL_SEC,
    recordingRetentionSweepEnabled: env.RECORDING_RETENTION_SWEEP_ENABLED,
    recordingStorageDir: env.RECORDING_STORAGE_DIR,
    recordingEncKey: new Uint8Array(Buffer.from(env.RECORDING_ENC_KEY, 'base64')),
    transcriptionEnabled: env.TRANSCRIPTION_ENABLED,
    transcriptionRetentionSweepEnabled: env.TRANSCRIPTION_RETENTION_SWEEP_ENABLED,
    transcriptionRetentionDefaultDays: env.TRANSCRIPTION_RETENTION_DEFAULT_DAYS,
    transcriptionRetentionDefaultByVertical:
      env.TRANSCRIPTION_RETENTION_DEFAULT_BY_VERTICAL,
    clinicalRetentionSweepEnabled: env.CLINICAL_RETENTION_SWEEP_ENABLED,
    clinicalRetentionDefaultDays: env.CLINICAL_RETENTION_DEFAULT_DAYS,
    auditRetentionDefault: env.AUDIT_RETENTION_DEFAULT,
    fileStorageDir: env.FILE_STORAGE_DIR,
    fileEncKey: new Uint8Array(Buffer.from(env.FILE_ENC_KEY, 'base64')),
    fileUploadUrlTtlSec: env.FILE_UPLOAD_URL_TTL_SEC,
    fileAccessUrlTtlSec: env.FILE_ACCESS_URL_TTL_SEC,
    fileMaxSizeBytes: env.FILE_MAX_SIZE_BYTES,
    fileAllowedMimeTypes: env.FILE_ALLOWED_MIME_TYPES,
    fileRetentionDefaultDays: env.FILE_RETENTION_DEFAULT_DAYS,
    fileRetentionSweepEnabled: env.FILE_RETENTION_SWEEP_ENABLED,
    attendanceDefaultMinMinutes: env.ATTENDANCE_DEFAULT_MIN_MINUTES,
    attendanceLateJoinGraceSec: env.ATTENDANCE_LATE_JOIN_GRACE_SEC,
    attendanceEarlyLeaveMarginSec: env.ATTENDANCE_EARLY_LEAVE_MARGIN_SEC,
    chatRetentionMinDays: env.CHAT_RETENTION_MIN_DAYS,
    chatRetentionMaxDays: env.CHAT_RETENTION_MAX_DAYS,
    recordingRetentionMinDays: env.RECORDING_RETENTION_MIN_DAYS,
    recordingRetentionMaxDays: env.RECORDING_RETENTION_MAX_DAYS,
    fileRetentionMinDays: env.FILE_RETENTION_MIN_DAYS,
    fileRetentionMaxDays: env.FILE_RETENTION_MAX_DAYS,
    attendanceRetentionMinDays: env.ATTENDANCE_RETENTION_MIN_DAYS,
    attendanceRetentionMaxDays: env.ATTENDANCE_RETENTION_MAX_DAYS,
    auditRetentionMinDays: env.AUDIT_RETENTION_MIN_DAYS,
    razorpayMode: env.RAZORPAY_MODE,
    webhookSigningSecret: env.WEBHOOK_SIGNING_SECRET,
    trialDefaultDays: env.TRIAL_DEFAULT_DAYS,
    pastDueGraceDays: env.PAST_DUE_GRACE_DAYS,
    gstRatePercent: env.GST_RATE_PERCENT,
    billingCurrency: env.BILLING_CURRENCY,
    billingTrialSweepEnabled: env.BILLING_TRIAL_SWEEP_ENABLED,
    // Feature 040 — monetization depth.
    supportedBillingCurrencies: env.SUPPORTED_BILLING_CURRENCIES.split(',')
      .map((c) => c.trim().toUpperCase())
      .filter((c) => c.length > 0),
    usageMeterSweepEnabled: env.USAGE_METER_SWEEP_ENABLED,
    cogsRefreshSweepEnabled: env.COGS_REFRESH_SWEEP_ENABLED,
    dunningSweepEnabled: env.DUNNING_SWEEP_ENABLED,
    dunningMaxAttempts: env.DUNNING_MAX_ATTEMPTS,
    dunningBackoffBaseSec: env.DUNNING_BACKOFF_BASE_SEC,
    cogsUnitCostByMeter: parseUnitCostByMeter(env.COGS_UNIT_COST_BY_METER),
    bookingPaymentWebhookSecret: env.BOOKING_PAYMENT_WEBHOOK_SECRET,
    bookingFeeSweepEnabled: env.BOOKING_FEE_SWEEP_ENABLED,
    bookingDefaultLateCancelWindowMin: env.BOOKING_DEFAULT_LATE_CANCEL_WINDOW_MIN,
    eInvoiceProvider: env.EINVOICE_PROVIDER,
    eInvoiceEnabled: env.EINVOICE_ENABLED,
    notificationLiveSend: env.NOTIFICATION_LIVE_SEND,
    joinNowThresholdMin: env.JOIN_NOW_THRESHOLD_MIN,
    waitingCoalesceWindowSec: env.WAITING_COALESCE_WINDOW_SEC,
    notificationWebhookSecret: env.NOTIFICATION_WEBHOOK_SECRET,
    notificationLogRetentionDefaultDays: env.NOTIFICATION_LOG_RETENTION_DEFAULT_DAYS,
    brandAssetStorageDir: env.BRAND_ASSET_STORAGE_DIR,
    brandAssetEncKey: new Uint8Array(Buffer.from(env.BRAND_ASSET_ENC_KEY, 'base64')),
    brandAssetMaxSizeBytes: env.BRAND_ASSET_MAX_SIZE_BYTES,
    analyticsRefreshSweepEnabled: env.ANALYTICS_REFRESH_SWEEP_ENABLED,
    analyticsMinCohortSize: env.ANALYTICS_MIN_COHORT_SIZE,
    webhookMaxAttempts: env.WEBHOOK_MAX_ATTEMPTS,
    webhookBackoffBaseSec: env.WEBHOOK_BACKOFF_BASE_SEC,
    webhookDispatchSweepEnabled: env.WEBHOOK_DISPATCH_SWEEP_ENABLED,
    oauthTokenTtlSec: env.OAUTH_TOKEN_TTL_SEC,
    integrationRateLimitPerMin: env.INTEGRATION_RATE_LIMIT_PER_MIN,
    integrationSigningEncKey: new Uint8Array(
      Buffer.from(env.INTEGRATION_SIGNING_ENC_KEY, 'base64'),
    ),
    interopFhirProvider: env.INTEROP_FHIR_PROVIDER,
    interopDmsProvider: env.INTEROP_DMS_PROVIDER,
    interopLmsProvider: env.INTEROP_LMS_PROVIDER,
    interopImportMaxRows: env.INTEROP_IMPORT_MAX_ROWS,
    rightsRequestOverdueSweepEnabled: env.RIGHTS_REQUEST_OVERDUE_SWEEP_ENABLED,
    rightsRequestSlaDays: env.RIGHTS_REQUEST_SLA_DAYS,
    breachBoardNoticeAddress: env.BREACH_BOARD_NOTICE_ADDRESS,
    identityProofingLiveEnabled: env.IDENTITY_PROOFING_LIVE_ENABLED,
    privilegeResolveSweepEnabled: env.PRIVILEGE_RESOLVE_SWEEP_ENABLED,
    scimProvisioningEnabled: env.SCIM_PROVISIONING_ENABLED,
    ssoAssertionMaxSkewSec: env.SSO_ASSERTION_MAX_SKEW_SEC,
    courseCompletionSweepEnabled: env.COURSE_COMPLETION_SWEEP_ENABLED,
    reactionWindowSec: env.REACTION_WINDOW_SEC,
    reactionMaxPerWindow: env.REACTION_MAX_PER_WINDOW,
  };
  return cached;
}

/** Test-only: clears the memoized env so suites can vary configuration. */
export function resetApiEnvCache(): void {
  cached = null;
}
