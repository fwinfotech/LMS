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
  };
}
