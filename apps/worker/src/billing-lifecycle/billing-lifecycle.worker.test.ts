import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { checkMissedTick, runLapseSweep, runRenewalSweep } from './billing-lifecycle-tick';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-15T00:00:00.000Z');
const day = (n: number): Date => new Date(NOW.getTime() + n * 86400000);

describe.skipIf(!hasTestDb)('042 billing-lifecycle worker (T049)', () => {
  const db = createTestClient();
  const tenantId = randomUUID();
  const buyerId = randomUUID();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedSub = async (
    over: { periodEnd?: Date; status?: string; cancelAtPeriodEnd?: boolean } = {},
  ) => {
    const plan = await db.billingPlan.create({
      data: { tenantId, name: 'Pro', priceCents: 9900, interval: 'month', coversAllCourses: true },
    });
    return db.billingSubscription.create({
      data: {
        tenantId,
        subscriberId: buyerId,
        planId: plan.id,
        status: over.status ?? 'active',
        currentPeriodStart: day(-29),
        currentPeriodEnd: over.periodEnd ?? day(0),
        cancelAtPeriodEnd: over.cancelAtPeriodEnd ?? false,
        periodIndex: 0,
      },
    });
  };

  it('a replayed renewal tick is a no-op (one invoice, one extension)', async () => {
    const sub = await seedSub();
    const sweep = runRenewalSweep(db, true);
    const first = await sweep(NOW);
    expect(first.renewed).toBe(1);
    // Replay the SAME tick (the runOnce row already exists for renew:sub:1).
    const second = await sweep(NOW);
    expect(second.renewed).toBe(0);
    expect(
      await db.billingInvoice.count({ where: { subscriptionId: sub.id, kind: 'renewal' } }),
    ).toBe(1);
    expect(await db.billingPayment.count({ where: { tenantId } })).toBe(1);
    expect((await db.billingSubscription.findUnique({ where: { id: sub.id } }))?.periodIndex).toBe(
      1,
    );
  });

  it('the lapse sweep cancels a cancel-at-period-end subscription past its period end and revokes', async () => {
    const sub = await seedSub({ periodEnd: day(-1), cancelAtPeriodEnd: true });
    const courseId = randomUUID();
    await db.entitlement.create({
      data: {
        tenantId,
        accountId: buyerId,
        courseId,
        sourceKind: 'subscription',
        sourceRef: sub.id,
        state: 'live',
      },
    });
    const sweep = runLapseSweep(db);
    const res = await sweep(NOW);
    expect(res.lapsed).toBe(1);
    expect((await db.billingSubscription.findUnique({ where: { id: sub.id } }))?.status).toBe(
      'canceled',
    );
    const ent = await db.entitlement.findFirst({ where: { sourceRef: sub.id } });
    expect(ent?.state).toBe('revoked');
    const events = await db.outboxEvent.findMany({
      where: { eventType: 'EntitlementRevoked' },
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    // Replay is a no-op (runOnce + conditional flip).
    const again = await sweep(NOW);
    expect(again.lapsed).toBe(0);
  });

  it('a missed/overdue tick raises exactly one alarm signal', async () => {
    expect(checkMissedTick(day(-1), NOW, 60_000)).toBe(true); // overdue by a day
    expect(checkMissedTick(NOW, NOW, 60_000)).toBe(false); // on time
  });
});
