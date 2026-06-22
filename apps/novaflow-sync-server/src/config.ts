/**
 * The single validated environment-config boundary for the sync-server (FR-028, Art. X).
 *
 * Every env var the server reads is parsed + validated here, with safe defaults, following the
 * `resolveOrigin` pattern in {@link ./cors}. `.env.example` at the repo root MUST mirror exactly the
 * variables this module reads (SC-006) — the `CONFIG_ENV_VARS` list below is the machine-readable
 * source of truth that the `.env.example` drift audit checks against.
 *
 * Validation never throws on a *missing* value (defaults apply); it throws only on a clearly invalid
 * value (e.g. a non-numeric PORT) so a misconfigured deployment fails loudly at boot rather than
 * serving with surprising behaviour.
 */

/** Every environment variable `loadConfig` reads. The `.env.example` audit asserts this list. */
export const CONFIG_ENV_VARS = [
  'DATABASE_URL',
  'PORT',
  'CORS_ORIGINS',
  'LOG_LEVEL',
  'RATE_LIMIT_MAX',
  'RATE_LIMIT_WINDOW',
  'METRICS_ENABLED',
  'SHUTDOWN_TIMEOUT_MS',
  // 060 monetization & ecosystem (T022). All validated at the boundary; never a 500 on missing/bad.
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'WEBHOOK_MAX_ATTEMPTS',
  'WEBHOOK_RETRY_BASE_MS',
  'WEBHOOK_QUARANTINE_THRESHOLD',
  'WEBHOOK_DELIVERY_TIMEOUT_MS',
  'EGRESS_ADMIN_ALLOWLIST',
  'SANDBOX_WALL_CLOCK_MS',
  'SANDBOX_MAX_EXTERNAL_CALLS',
  'SANDBOX_MAX_HEAP_MB',
] as const;

export type ConfigEnvVar = (typeof CONFIG_ENV_VARS)[number];

/** Valid pino log levels (FR-006). */
export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface ServerConfig {
  /** Postgres connection string. Undefined is tolerated by the health-only / no-pool app. */
  databaseUrl: string | undefined;
  /** TCP port the server listens on. */
  port: number;
  /** CORS allowlist, or `true` to reflect any origin (dev default). */
  corsOrigins: boolean | string[];
  /** Pino log level. */
  logLevel: LogLevel;
  /** Max requests per caller per window before a 429 (FR-013/FR-017). */
  rateLimitMax: number;
  /** Rate-limit window, expressed for `@fastify/rate-limit` (e.g. `"1 minute"`). */
  rateLimitWindow: string;
  /** Whether `GET /metrics` is exposed (FR-012). */
  metricsEnabled: boolean;
  /** Bounded graceful-shutdown window in milliseconds (FR-027, SC-008). */
  shutdownTimeoutMs: number;
  // 060 monetization & ecosystem (T022).
  /** Stripe secret key (server-only, used only inside the StripeBillingAdapter). Undefined → fake. */
  stripeSecretKey: string | undefined;
  /** Stripe webhook signing secret; provider events without a valid signature are rejected (FR-003). */
  stripeWebhookSecret: string | undefined;
  /** Max delivery attempts before a webhook delivery is given up / endpoint quarantined (FR-025). */
  webhookMaxAttempts: number;
  /** Base backoff in ms for webhook retries (exponential). */
  webhookRetryBaseMs: number;
  /** Consecutive-failure count past which an endpoint is quarantined (FR-025). */
  webhookQuarantineThreshold: number;
  /** Per-delivery wall-clock budget in ms (sandbox quota). */
  webhookDeliveryTimeoutMs: number;
  /** Admin egress allow-list: the ceiling connector/package declared egress is intersected with. */
  egressAdminAllowlist: string[];
  /** Sandbox wall-clock quota (ms) for connector/package/template runs (Art. VII). */
  sandboxWallClockMs: number;
  /** Sandbox max external calls per run. */
  sandboxMaxExternalCalls: number;
  /** Sandbox worker heap cap (MB), best-effort. */
  sandboxMaxHeapMb: number;
}

type Env = Record<string, string | undefined>;

class ConfigError extends Error {}

function parseIntStrict(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
    throw new ConfigError(`${name} must be a non-negative integer, got: ${JSON.stringify(raw)}`);
  }
  return n;
}

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new ConfigError(`expected a boolean, got: ${JSON.stringify(raw)}`);
}

function parseLogLevel(raw: string | undefined, fallback: LogLevel): LogLevel {
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = raw.trim().toLowerCase();
  if ((LOG_LEVELS as readonly string[]).includes(v)) return v as LogLevel;
  throw new ConfigError(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}, got: ${JSON.stringify(raw)}`);
}

function parseOrigins(raw: string | undefined): boolean | string[] {
  const list = raw
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list && list.length > 0 ? list : true;
}

/**
 * Parse + validate the config from an env bag (defaults to `process.env`). Pure given its input so
 * tests can pass an explicit env and assert parsing/defaults/rejection deterministically.
 */
export function loadConfig(env: Env = process.env): ServerConfig {
  return {
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    port: parseIntStrict('PORT', env.PORT, 3000),
    corsOrigins: parseOrigins(env.CORS_ORIGINS),
    logLevel: parseLogLevel(env.LOG_LEVEL, 'info'),
    rateLimitMax: parseIntStrict('RATE_LIMIT_MAX', env.RATE_LIMIT_MAX, 300),
    rateLimitWindow: env.RATE_LIMIT_WINDOW?.trim() || '1 minute',
    metricsEnabled: parseBool(env.METRICS_ENABLED, true),
    shutdownTimeoutMs: parseIntStrict('SHUTDOWN_TIMEOUT_MS', env.SHUTDOWN_TIMEOUT_MS, 10_000),
    // 060 monetization & ecosystem (T022). Numeric/list values validated; missing → safe defaults.
    stripeSecretKey: env.STRIPE_SECRET_KEY?.trim() || undefined,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || undefined,
    webhookMaxAttempts: parseIntStrict('WEBHOOK_MAX_ATTEMPTS', env.WEBHOOK_MAX_ATTEMPTS, 5),
    webhookRetryBaseMs: parseIntStrict('WEBHOOK_RETRY_BASE_MS', env.WEBHOOK_RETRY_BASE_MS, 1000),
    webhookQuarantineThreshold: parseIntStrict(
      'WEBHOOK_QUARANTINE_THRESHOLD',
      env.WEBHOOK_QUARANTINE_THRESHOLD,
      5,
    ),
    webhookDeliveryTimeoutMs: parseIntStrict(
      'WEBHOOK_DELIVERY_TIMEOUT_MS',
      env.WEBHOOK_DELIVERY_TIMEOUT_MS,
      5000,
    ),
    egressAdminAllowlist: parseList(env.EGRESS_ADMIN_ALLOWLIST),
    sandboxWallClockMs: parseIntStrict('SANDBOX_WALL_CLOCK_MS', env.SANDBOX_WALL_CLOCK_MS, 5000),
    sandboxMaxExternalCalls: parseIntStrict(
      'SANDBOX_MAX_EXTERNAL_CALLS',
      env.SANDBOX_MAX_EXTERNAL_CALLS,
      50,
    ),
    sandboxMaxHeapMb: parseIntStrict('SANDBOX_MAX_HEAP_MB', env.SANDBOX_MAX_HEAP_MB, 128),
  };
}

/** Parse a comma-separated allow-list into a trimmed, non-empty string array (empty → []). */
function parseList(raw: string | undefined): string[] {
  return (
    raw
      ?.split(',')
      .map((s) => s.trim())
      .filter(Boolean) ?? []
  );
}
