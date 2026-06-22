import type { Pool } from '@repo/novaflow-database';
import { describe, expect, it } from 'vitest';

import { PgCollabRateLimiter } from './rate-limit';

/**
 * Unit test for the durable per-principal collaboration rate limiter (T009, FR-027, SC-009). A tiny
 * in-memory fake Pool models the `collab_rate_limits` upsert-and-increment with the same window reset
 * logic the SQL uses, so we prove the limiter's contract deterministically: under-limit allowed,
 * over-limit denied (never throws — the route maps a denial onto a 429), and a fresh window re-opens
 * budget. The DB-backed proof of the 429 path lives in the route integration test.
 */
interface Counter {
  windowStart: number;
  count: number;
}

function fakePool(): Pool {
  const store = new Map<string, Counter>();
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('INSERT INTO collab_rate_limits')) {
      const [subject, surface, windowStart, cutoff] = params as [string, string, Date, Date];
      const key = `${subject}|${surface}`;
      const existing = store.get(key);
      const ws = windowStart.getTime();
      const co = cutoff.getTime();
      let row: Counter;
      if (!existing) {
        row = { windowStart: ws, count: 1 };
      } else if (existing.windowStart < co) {
        row = { windowStart: ws, count: 1 };
      } else {
        row = { windowStart: existing.windowStart, count: existing.count + 1 };
      }
      store.set(key, row);
      return { rows: [{ count: row.count }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  return { query } as unknown as Pool;
}

describe('PgCollabRateLimiter', () => {
  it('allows up to max within a window then denies', async () => {
    const t = 1_000_000;
    const limiter = new PgCollabRateLimiter(fakePool(), {
      max: 3,
      windowMs: 1000,
      clock: { now: () => new Date(t) },
    });
    expect(await limiter.check('p1', 'react')).toBe(true);
    expect(await limiter.check('p1', 'react')).toBe(true);
    expect(await limiter.check('p1', 'react')).toBe(true);
    expect(await limiter.check('p1', 'react')).toBe(false);
    expect(await limiter.check('p1', 'react')).toBe(false);
  });

  it('re-opens budget once the window elapses', async () => {
    let t = 1_000_000;
    const limiter = new PgCollabRateLimiter(fakePool(), {
      max: 1,
      windowMs: 1000,
      clock: { now: () => new Date(t) },
    });
    expect(await limiter.check('p1', 'react')).toBe(true);
    expect(await limiter.check('p1', 'react')).toBe(false);
    t += 2000; // window elapsed
    expect(await limiter.check('p1', 'react')).toBe(true);
  });

  it('isolates principals and surfaces', async () => {
    const t = 1_000_000;
    const limiter = new PgCollabRateLimiter(fakePool(), {
      max: 1,
      windowMs: 1000,
      clock: { now: () => new Date(t) },
    });
    expect(await limiter.check('p1', 'react')).toBe(true);
    expect(await limiter.check('p1', 'react')).toBe(false);
    // A different surface for the same principal has its own budget.
    expect(await limiter.check('p1', 'comment')).toBe(true);
    // A different principal has its own budget.
    expect(await limiter.check('p2', 'react')).toBe(true);
  });
});
