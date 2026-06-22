import type { Pool } from '@repo/novaflow-database';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';

/**
 * Durable brute-force counter (FR-008; constitution: rate-limit counters must use a persistent
 * store). Per-subject (account or IP), windowed: within a rolling window each `record()` increments
 * the count; once it crosses the threshold the subject is `limited`. The window expiry rolls the
 * count back to zero so a legitimate user is not locked out forever.
 */
export interface AttemptResult {
  attempts: number;
  limited: boolean;
}

export interface AttemptCounter {
  /** Record one failed attempt for the subject; returns the post-increment state. */
  record(subject: string): Promise<AttemptResult>;
  /** Current state without incrementing (used to short-circuit before doing expensive work). */
  peek(subject: string): Promise<AttemptResult>;
  /** Clear the counter for a subject (e.g. on a successful sign-in). */
  reset(subject: string): Promise<void>;
}

export interface RateLimitConfig {
  /** Number of attempts allowed within the window before `limited` becomes true. */
  threshold: number;
  /** Rolling window length in milliseconds. */
  windowMs: number;
}

export const DEFAULT_RATE_LIMIT: RateLimitConfig = { threshold: 5, windowMs: 15 * 60 * 1000 };

/** In-memory counter — useful for tests and single-instance dev. NOT durable across restarts. */
export class MemoryAttemptCounter implements AttemptCounter {
  private readonly windows = new Map<string, { start: number; attempts: number }>();

  constructor(
    private readonly config: RateLimitConfig = DEFAULT_RATE_LIMIT,
    private readonly clock: Clock = systemClock,
  ) {}

  private rolled(subject: string): { start: number; attempts: number } {
    const now = this.clock.now().getTime();
    const w = this.windows.get(subject);
    if (!w || now - w.start >= this.config.windowMs) {
      const fresh = { start: now, attempts: 0 };
      this.windows.set(subject, fresh);
      return fresh;
    }
    return w;
  }

  record(subject: string): Promise<AttemptResult> {
    const w = this.rolled(subject);
    w.attempts += 1;
    return Promise.resolve({ attempts: w.attempts, limited: w.attempts > this.config.threshold });
  }

  peek(subject: string): Promise<AttemptResult> {
    const w = this.rolled(subject);
    return Promise.resolve({ attempts: w.attempts, limited: w.attempts > this.config.threshold });
  }

  reset(subject: string): Promise<void> {
    this.windows.delete(subject);
    return Promise.resolve();
  }
}

/** Postgres-backed durable attempt counter over the `auth_attempts` table. */
export class PgAttemptCounter implements AttemptCounter {
  constructor(
    private readonly pool: Pool,
    private readonly config: RateLimitConfig = DEFAULT_RATE_LIMIT,
    private readonly clock: Clock = systemClock,
  ) {}

  private windowStart(): Date {
    return new Date(this.clock.now().getTime() - this.config.windowMs);
  }

  async record(subject: string): Promise<AttemptResult> {
    const now = this.clock.now();
    const cutoff = this.windowStart();
    // Upsert: if the existing window is stale, reset it to now with attempts=1; else increment.
    const { rows } = await this.pool.query<{ attempts: number }>(
      `INSERT INTO auth_attempts (subject, window_start, attempts)
       VALUES ($1, $2, 1)
       ON CONFLICT (subject) DO UPDATE SET
         attempts = CASE WHEN auth_attempts.window_start <= $3 THEN 1 ELSE auth_attempts.attempts + 1 END,
         window_start = CASE WHEN auth_attempts.window_start <= $3 THEN $2 ELSE auth_attempts.window_start END
       RETURNING attempts`,
      [subject, now.toISOString(), cutoff.toISOString()],
    );
    const attempts = Number(rows[0]!.attempts);
    return { attempts, limited: attempts > this.config.threshold };
  }

  async peek(subject: string): Promise<AttemptResult> {
    const cutoff = this.windowStart();
    const { rows } = await this.pool.query<{ attempts: number; window_start: Date }>(
      `SELECT attempts, window_start FROM auth_attempts WHERE subject = $1`,
      [subject],
    );
    const row = rows[0];
    if (!row || new Date(row.window_start).getTime() <= cutoff.getTime()) {
      return { attempts: 0, limited: false };
    }
    const attempts = Number(row.attempts);
    return { attempts, limited: attempts > this.config.threshold };
  }

  async reset(subject: string): Promise<void> {
    await this.pool.query(`DELETE FROM auth_attempts WHERE subject = $1`, [subject]);
  }
}
