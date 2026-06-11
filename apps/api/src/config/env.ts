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
});

export interface ApiEnv {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly databaseUrl: string;
  readonly jwtSecret: Uint8Array;
  readonly mfaEncKey: Uint8Array;
  readonly emailTransport: 'dev' | 'smtp';
  readonly accessTokenTtlMin: number;
  readonly refreshIdleDays: number;
  readonly refreshAbsoluteDays: number;
  readonly termsCurrentVersion: string;
  readonly argon2: { mKib: number; t: number; p: number };
}

/** Injection token for the validated environment. */
export const API_ENV = Symbol('API_ENV');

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
    accessTokenTtlMin: env.ACCESS_TOKEN_TTL_MIN,
    refreshIdleDays: env.REFRESH_IDLE_DAYS,
    refreshAbsoluteDays: env.REFRESH_ABSOLUTE_DAYS,
    termsCurrentVersion: env.TERMS_CURRENT_VERSION,
    argon2: { mKib: env.ARGON2_M_KIB, t: env.ARGON2_T, p: env.ARGON2_P },
  };
  return cached;
}

/** Test-only: clears the memoized env so suites can vary configuration. */
export function resetApiEnvCache(): void {
  cached = null;
}
