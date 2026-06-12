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
  readonly meetingsMaterializeHorizonDays: number;
  readonly joinWindowOpenMin: number;
  readonly joinGraceMin: number;
  readonly reminderOffsetsMin: readonly number[];
  readonly meetingsJoinBaseUrl: string;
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
    meetingsMaterializeHorizonDays: env.MEETINGS_MATERIALIZE_HORIZON_DAYS,
    joinWindowOpenMin: env.JOIN_WINDOW_OPEN_MIN,
    joinGraceMin: env.JOIN_GRACE_MIN,
    reminderOffsetsMin: env.REMINDER_OFFSETS_MIN,
    meetingsJoinBaseUrl: env.MEETINGS_JOIN_BASE_URL,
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
  };
  return cached;
}

/** Test-only: clears the memoized env so suites can vary configuration. */
export function resetApiEnvCache(): void {
  cached = null;
}
