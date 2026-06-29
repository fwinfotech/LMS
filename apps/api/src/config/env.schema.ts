import { z } from 'zod';

/**
 * Built-in DEV defaults for the cryptographic secrets — they let the app boot locally without a secrets
 * manager. Kept as a single source of truth so the `superRefine` below can reject them in production: a
 * prod deploy that forgets to override one would otherwise sign every token / seal every IdP secret with
 * a value committed to this repo, making `super_admin` tokens forgeable everywhere (review C2). Mirrors
 * the conferencing stack, which already requires its secrets with no default.
 */
const DEV_SECRET_DEFAULTS = {
  JWT_ACCESS_SECRET: 'dev-access-secret-change-me-please',
  JWT_REFRESH_SECRET: 'dev-refresh-secret-change-me-please',
  NOTIFICATIONS_CALLBACK_SIGNING_SECRET: 'dev-notif-callback-secret-change-me',
  FEDERATION_SECRET_BOX_KEY: 'dev-federation-secret-box-key-change-me-please',
  INTEGRITY_PROCTORING_CALLBACK_SECRET: 'dev-proctoring-callback-secret-change-me',
} as const;

/** Minimum length for those secrets in production (defense-in-depth beyond "not the dev default"). */
const PROD_MIN_SECRET_LENGTH = 32;

/** Validated-at-boot environment (Art. I fail-fast; no secrets in code). */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    LOG_PRETTY: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    REDIS_URL: z.string().url().optional(),
    SENTRY_DSN: z.string().url().optional(),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
    MIN_SUPPORTED_CLIENT_VERSION: z.string().default('1.0.0'),
    // Per-process pg pool ceiling (review H5). The consolidated API opens THREE pools (LMS, conferencing,
    // NovaFlow) against one Postgres, multiplied by replicas + the worker fleet — bound it from here.
    // Read by @repo/database resolvePoolMax() + @repo/novaflow-database; validated/documented here.
    DB_POOL_MAX: z.coerce.number().int().positive().default(10),
    // Dev defaults so the app boots locally; MUST be overridden in production (Art. V — secrets via env).
    JWT_ACCESS_SECRET: z.string().min(16).default(DEV_SECRET_DEFAULTS.JWT_ACCESS_SECRET),
    JWT_REFRESH_SECRET: z.string().min(16).default(DEV_SECRET_DEFAULTS.JWT_REFRESH_SECRET),
    // 035: operator override for the interim entitlement fallback. When UNSET the policy is environment-
    // driven — `deny` in production (fail closed), `allow` otherwise. Only constrains paid-marked courses.
    ENTITLEMENT_FALLBACK_POLICY: z.enum(['allow', 'deny']).optional(),
    // 039: operator-configurable grace window (hours) past a subscription period end before its entitlement
    // is revoked. Default 0 = immediate close at period end (fail-closed, FR-014).
    ENTITLEMENT_GRACE_WINDOW_HOURS: z.coerce.number().int().min(0).default(0),
    // 037: days a legal-hold-suspended erasure may remain `held` before it is escalated to the compliance
    // operator (never auto-lifted). Default 30 (FR-016).
    HELD_ERASURE_SLA_DAYS: z.coerce.number().int().min(0).default(30),
    // 033: notification delivery adapters (plan-level choice). Default `logging` (a NoOp/log notifier) until
    // a real vendor is provisioned; the port + status machine + suppression are exercised against it.
    NOTIFICATIONS_EMAIL_PROVIDER: z.enum(['logging', 'ses', 'sendgrid']).default('logging'),
    NOTIFICATIONS_PUSH_PROVIDER: z.enum(['logging', 'fcm', 'apns']).default('logging'),
    // 033: bounded retry for transient contact-channel send failures before the attempt lands `failed` (DLQ).
    NOTIFICATIONS_MAX_DELIVERY_ATTEMPTS: z.coerce.number().int().min(1).default(5),
    // 033: HMAC secret for the public provider deliverability callback (signature + replay verified, 028).
    NOTIFICATIONS_CALLBACK_SIGNING_SECRET: z
      .string()
      .min(16)
      .default(DEV_SECRET_DEFAULTS.NOTIFICATIONS_CALLBACK_SIGNING_SECRET),
    // 040 SSO/SAML/MFA. The SecretBox key (32 bytes hex/base64) seals IdP client secrets + TOTP seeds at
    // rest (AES-256-GCM); MUST be overridden in production. The callback base URL is the platform origin
    // OIDC/SAML providers return to. Federation-flow TTL + TOTP step/skew + recovery-code set size are
    // bounded config (FR-004/009/010/017).
    FEDERATION_SECRET_BOX_KEY: z
      .string()
      .min(16)
      .default(DEV_SECRET_DEFAULTS.FEDERATION_SECRET_BOX_KEY),
    FEDERATION_CALLBACK_BASE_URL: z.string().url().default('http://localhost:3000'),
    FEDERATION_FLOW_TTL_SECONDS: z.coerce.number().int().positive().default(600),
    TOTP_STEP_SECONDS: z.coerce.number().int().positive().default(30),
    TOTP_SKEW: z.coerce.number().int().min(0).default(1),
    RECOVERY_CODE_SET_SIZE: z.coerce.number().int().positive().default(10),
    // 040 social presets: OIDC client credentials for the two launch social providers (Google/Microsoft).
    // Unset = the provider is not configured at the platform level (permit-list still applies per org).
    GOOGLE_OIDC_CLIENT_ID: z.string().optional(),
    GOOGLE_OIDC_CLIENT_SECRET: z.string().optional(),
    MICROSOFT_OIDC_CLIENT_ID: z.string().optional(),
    MICROSOFT_OIDC_CLIENT_SECRET: z.string().optional(),
    // 041 coupons & seats: the free-trial window length in days. Access is live-evaluated against the
    // trial's expiresAt; the scheduler sweep materializes `lapsed` and emits TrialLapsed (no auto-charge).
    TRIAL_DEFAULT_DAYS: z.coerce.number().int().positive().default(14),
    // 045 academic-integrity: swappable proctoring/originality vendor selectors (default `fake`; real
    // vendor adapters reuse 028's outbound-HTTP + scoped-credential pattern, deferred). The proctoring
    // callback shared secret authenticates an untrusted vendor callback (Art. V — secret via env).
    INTEGRITY_PROCTORING_PROVIDER: z.enum(['fake']).default('fake'),
    INTEGRITY_ORIGINALITY_PROVIDER: z.enum(['fake']).default('fake'),
    INTEGRITY_PROCTORING_CALLBACK_SECRET: z
      .string()
      .min(16)
      .default(DEV_SECRET_DEFAULTS.INTEGRITY_PROCTORING_CALLBACK_SECRET),
    // 046 instructor gradebook: inactivity window (days) before an active, not-yet-completed learner is
    // counted as "stalled" on the cohort dashboard. Default 14; the service clamps it to [1,365].
    GRADEBOOK_STALLED_DAYS: z.coerce.number().int().positive().default(14),
    // 052 content-standards: LTI 1.3 platform launch-signing key (RS256 PEM) + its kid (consumer role,
    // Lumen signs the launch id_token). MUST be overridden in production (real key from the secrets
    // manager); a dev-only ephemeral PEM is generated at boot when unset. Plus the platform issuer, the
    // signed-delivery TTL, and the max import package size. Never logged.
    LTI_PLATFORM_ISSUER: z.string().url().default('http://localhost:3000'),
    LTI_PLATFORM_PRIVATE_KEY_PEM: z.string().optional(),
    LTI_PLATFORM_KEY_ID: z.string().default('lumen-lti-dev'),
    CONTENT_PACKAGE_MAX_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(200 * 1024 * 1024),
    // 053 operator-recovery: the safety ceiling on a single bulk replay/re-send (default 100), and the
    // per-destination webhook re-send pacing rate in deliveries/second (default 5). Operator-tunable but
    // never absent (FR-016) — the schema defaults guarantee a value.
    RECOVERY_BULK_MAX: z.coerce.number().int().positive().default(100),
    RECOVERY_RESEND_RATE: z.coerce.number().int().positive().default(5),
  })
  .superRefine((env, ctx) => {
    // Production hardening (review C2): no cryptographic secret may still be its built-in dev default, and
    // none may be weak. In development/test the defaults are allowed so the app boots without a secrets
    // manager; in production a forgotten override fails boot rather than silently signing forgeable tokens.
    if (env.NODE_ENV !== 'production') return;
    for (const key of Object.keys(DEV_SECRET_DEFAULTS) as (keyof typeof DEV_SECRET_DEFAULTS)[]) {
      const value = env[key];
      if (value === DEV_SECRET_DEFAULTS[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'must be overridden in production — it is still set to its built-in dev default',
        });
      } else if (value.length < PROD_MIN_SECRET_LENGTH) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `must be at least ${PROD_MIN_SECRET_LENGTH} characters in production (got ${value.length})`,
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/** ConfigModule `validate` hook — throws (fails boot) on invalid env. */
export const validateEnv = (raw: Record<string, unknown>): Env => {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
};
