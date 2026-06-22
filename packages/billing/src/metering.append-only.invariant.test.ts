import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { FakeBillingAdapter } from './fake-adapter';
import { MeteringService } from './metering-service';

/**
 * INVARIANT: usage-append-only (060 SC-006, Art. V).
 *
 * A recorded usage row can never be UPDATE-d or DELETE-d (the DB trigger blocks both); a correction is
 * a NEW compensating row, never an overwrite.
 */
describe.skipIf(!hasTestDb)('INVARIANT usage-append-only (SC-006)', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  it('UPDATE and DELETE of a recorded usage row are both blocked', async () => {
    const metering = new MeteringService({ pool, billing: new FakeBillingAdapter() });
    const ws = await newWs();
    await metering.record({ workspaceId: ws, metric: 'seat', quantity: 3, period: '2026-06', idempotencyKey: 'k1' });

    await expect(pool.query(`UPDATE usage_records SET quantity = 99`)).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM usage_records`)).rejects.toThrow(/append-only/);

    // A correction is a NEW compensating row, never an overwrite.
    await metering.record({ workspaceId: ws, metric: 'seat', quantity: -1, period: '2026-06', idempotencyKey: 'k1-correction' });
    expect(await metering.periodTotal(ws, 'seat', '2026-06')).toBe(2);
  });
});
