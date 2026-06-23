import type { Pool } from '@repo/novaflow-database';
import type { Clock } from '@repo/novaflow-shared-kernel';
import { systemClock } from '@repo/novaflow-shared-kernel';

/**
 * Per-principal DURABLE rate limiter for the collaborative write surfaces (050 FR-027, SC-009). A
 * single actor must not be able to flood the notification engine through comment create/edit, mention
 * processing, or reaction add. The counter is Postgres-backed (`collab_rate_limits`, migration 0012) so
 * it is shared across instances and survives a restart — the constitution requires durable rate-limit
 * counters before they are trusted beyond one instance. The port is swappable for a Redis adapter later
 * without touching the routes.
 *
 * Semantics: a fixed window per (subject, surface). The first request in a fresh window starts the
 * window and sets count=1; subsequent requests increment. Over `max` within the window → denied. A new
 * window opens automatically once the old one elapses. Over-limit signals a 429 at the route (never a
 * 500): the route maps a denial onto the existing RateLimitedError envelope.
 */
export interface CollabRateLimiter {
  /** True when the action is allowed; false when the principal is over budget for this surface/window. */
  check(principal: string, surface: string): Promise<boolean>;
}

export interface PgCollabRateLimiterOptions {
  /** Maximum allowed actions per window per (principal, surface). */
  max: number;
  /** Window length in milliseconds. */
  windowMs: number;
  /** Injected clock for deterministic tests. */
  clock?: Clock;
}

export class PgCollabRateLimiter implements CollabRateLimiter {
  private readonly max: number;
  private readonly windowMs: number;
  private readonly clock: Clock;

  constructor(
    private readonly pool: Pool,
    opts: PgCollabRateLimiterOptions,
  ) {
    this.max = opts.max;
    this.windowMs = opts.windowMs;
    this.clock = opts.clock ?? systemClock;
  }

  async check(principal: string, surface: string): Promise<boolean> {
    const now = this.clock.now();
    const windowStart = new Date(now);
    const cutoff = new Date(now.getTime() - this.windowMs);

    // Atomic upsert-and-increment. If the existing window is older than the cutoff, reset it to a fresh
    // window (count=1); otherwise increment in place. A single statement so concurrent requests from the
    // same principal serialize on the PK row rather than racing two reads.
    const { rows } = await this.pool.query<{ count: number }>(
      `INSERT INTO collab_rate_limits (subject, surface, window_start, count)
       VALUES ($1, $2, $3, 1)
       ON CONFLICT (subject, surface) DO UPDATE
       SET count = CASE WHEN collab_rate_limits.window_start < $4 THEN 1 ELSE collab_rate_limits.count + 1 END,
           window_start = CASE WHEN collab_rate_limits.window_start < $4 THEN $3 ELSE collab_rate_limits.window_start END
       RETURNING count`,
      [principal, surface, windowStart, cutoff],
    );
    const count = rows[0]?.count ?? 1;
    return count <= this.max;
  }
}

/** A no-op limiter (tests that don't exercise rate limiting). */
export const allowAllCollabRateLimiter: CollabRateLimiter = { check: async () => true };
