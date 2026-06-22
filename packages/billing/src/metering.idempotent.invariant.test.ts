import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { FakeBillingAdapter } from './fake-adapter';
import { MeteringService } from './metering-service';

/**
 * INVARIANT: usage-idempotent (060 SC-005, Art. VI).
 *
 * Replaying the same metered event with the same idempotency key increases the period total by exactly
 * 0 (and by +1 only the first time).
 */
describe.skipIf(!hasTestDb)('INVARIANT usage-idempotent (SC-005)', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  it('a retried report with the same key adds +0; a new key adds +1', async () => {
    const metering = new MeteringService({ pool, billing: new FakeBillingAdapter() });
    const ws = await newWs();

    const first = await metering.record({ workspaceId: ws, metric: 'api_call', period: '2026-06', idempotencyKey: 'k1' });
    expect(first).toBe(true);
    expect(await metering.periodTotal(ws, 'api_call', '2026-06')).toBe(1);

    // Replay same key → +0.
    const replay = await metering.record({ workspaceId: ws, metric: 'api_call', period: '2026-06', idempotencyKey: 'k1' });
    expect(replay).toBe(false);
    expect(await metering.periodTotal(ws, 'api_call', '2026-06')).toBe(1);

    // A different key → +1.
    await metering.record({ workspaceId: ws, metric: 'api_call', period: '2026-06', idempotencyKey: 'k2' });
    expect(await metering.periodTotal(ws, 'api_call', '2026-06')).toBe(2);
  });
});
