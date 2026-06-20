import { z } from 'zod';

/** Validated-at-boot environment (Art. I fail-fast; no secrets in code). */
export const envSchema = z.object({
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
  // Dev defaults so the app boots locally; MUST be overridden in production (Art. V — secrets via env).
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-access-secret-change-me-please'),
  JWT_REFRESH_SECRET: z.string().min(16).default('dev-refresh-secret-change-me-please'),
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
    .default('dev-notif-callback-secret-change-me'),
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
