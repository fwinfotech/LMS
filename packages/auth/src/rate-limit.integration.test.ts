import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgAttemptCounter } from './rate-limit';

describe.skipIf(!hasTestDb)('PgAttemptCounter (DB-backed durable counter)', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  it('increments durably and trips the threshold across instances', async () => {
    const a = new PgAttemptCounter(pool, { threshold: 3, windowMs: 60_000 });
    await a.record('ip:1.2.3.4');
    await a.record('ip:1.2.3.4');
    await a.record('ip:1.2.3.4');
    // A second instance (e.g. another server process) sees the same durable count.
    const b = new PgAttemptCounter(pool, { threshold: 3, windowMs: 60_000 });
    const fourth = await b.record('ip:1.2.3.4');
    expect(fourth.attempts).toBe(4);
    expect(fourth.limited).toBe(true);
    expect((await b.peek('ip:1.2.3.4')).limited).toBe(true);
  });

  it('reset clears the durable counter', async () => {
    const c = new PgAttemptCounter(pool, { threshold: 1, windowMs: 60_000 });
    await c.record('acct:x');
    await c.record('acct:x');
    expect((await c.peek('acct:x')).limited).toBe(true);
    await c.reset('acct:x');
    expect((await c.peek('acct:x')).attempts).toBe(0);
  });
});
