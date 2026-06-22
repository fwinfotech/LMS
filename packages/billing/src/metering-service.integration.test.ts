import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { FakeBillingAdapter } from './fake-adapter';
import { MeteringService } from './metering-service';

/**
 * 060 T047 — DB-backed metering: record → period total; period close reports to the provider and the
 * reported total equals the durable recorded total (reconcilable, no double-count on retry; FR-020).
 */
describe.skipIf(!hasTestDb)('MeteringService (integration)', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  it('per-period per-metric totals aggregate correctly', async () => {
    const metering = new MeteringService({ pool, billing: new FakeBillingAdapter() });
    const ws = await newWs();
    await metering.record({ workspaceId: ws, metric: 'api_call', period: '2026-06', idempotencyKey: 'a' });
    await metering.record({ workspaceId: ws, metric: 'api_call', period: '2026-06', idempotencyKey: 'b' });
    await metering.record({ workspaceId: ws, metric: 'webhook_delivery', quantity: 5, period: '2026-06', idempotencyKey: 'c' });

    const totals = await metering.periodTotals(ws, '2026-06');
    expect(totals).toEqual([
      { metric: 'api_call', period: '2026-06', total: 2 },
      { metric: 'webhook_delivery', period: '2026-06', total: 5 },
    ]);
  });

  it('reportPeriod sends the recorded total to the provider; retry does not double-count (FR-020)', async () => {
    const billing = new FakeBillingAdapter();
    const metering = new MeteringService({ pool, billing });
    const ws = await newWs();
    await metering.record({ workspaceId: ws, metric: 'metered_action', quantity: 4, period: '2026-06', idempotencyKey: 'x' });
    await metering.record({ workspaceId: ws, metric: 'metered_action', quantity: 6, period: '2026-06', idempotencyKey: 'y' });

    const reported1 = await metering.reportPeriod(ws, 'sub_1', 'metered_action', '2026-06');
    expect(reported1).toBe(10);
    // Retry the report: same idempotency key → provider records once, no drift.
    const reported2 = await metering.reportPeriod(ws, 'sub_1', 'metered_action', '2026-06');
    expect(reported2).toBe(10);
    expect(billing.reportedTotal('sub_1', 'metered_action', '2026-06')).toBe(10);
  });

  it('another workspace cannot read this workspace usage (Art. II)', async () => {
    const metering = new MeteringService({ pool, billing: new FakeBillingAdapter() });
    const wsA = await newWs();
    const wsB = await newWs();
    await metering.record({ workspaceId: wsA, metric: 'api_call', period: '2026-06', idempotencyKey: 'a' });
    expect(await metering.periodTotal(wsB, 'api_call', '2026-06')).toBe(0);
  });
});
