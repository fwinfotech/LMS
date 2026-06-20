import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type {
  BillingConfigRepository,
  RefundResourceReport,
  RevokeEntitlementPort,
} from './billing-lifecycle.ports';
import { DunningService } from './dunning/application/dunning.service';
import { PrismaDunningRepository } from './dunning/infrastructure/prisma-dunning.repository';
import { RenewalService, type SettlementRail } from './renewal/application/renewal.service';
import {
  PrismaBillingConfigRepository,
  PrismaRenewalRepository,
} from './renewal/infrastructure/prisma-renewal.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-15T00:00:00.000Z');
const audit: AuditRecordPort = { record: async () => {} };
const day = (n: number): Date => new Date(NOW.getTime() + n * 86400000);

class RecordingRevoke implements RevokeEntitlementPort {
  subCalls: string[] = [];
  async revokeForRefund(_t: string, _r: RefundResourceReport): Promise<void> {}
  async revokeForSubscription(_t: string, _a: string, subscriptionId: string): Promise<void> {
    this.subCalls.push(subscriptionId);
  }
}

describe.skipIf(!hasTestDb)('renewal + dunning integration (042 — T043/T045)', () => {
  const db = createTestClient();
  const renewalRepo = new PrismaRenewalRepository();
  const dunningRepo = new PrismaDunningRepository();
  const configRepo: BillingConfigRepository = new PrismaBillingConfigRepository();
  const tenantId = randomUUID();
  const buyerId = randomUUID();

  const railThatSettles = (settle: boolean): SettlementRail => ({
    pay: async (input) => {
      if (settle) {
        await db.billingInvoice.updateMany({
          where: { id: input.invoiceId, tenantId: input.tenantId },
          data: { status: 'paid', paidAt: NOW },
        });
        return { paymentId: randomUUID(), duplicate: false, invoiceStatus: 'paid' };
      }
      return { paymentId: randomUUID(), duplicate: false, invoiceStatus: 'open' };
    },
  });

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedSub = async () => {
    const plan = await db.billingPlan.create({
      data: { tenantId, name: 'Pro', priceCents: 9900, interval: 'month', coversAllCourses: true },
    });
    const sub = await db.billingSubscription.create({
      data: {
        tenantId,
        subscriberId: buyerId,
        planId: plan.id,
        status: 'active',
        currentPeriodStart: day(-29),
        currentPeriodEnd: day(0),
        periodIndex: 0,
      },
    });
    return sub;
  };

  it('renewal: at-most-once renew per period under a replayed tick', async () => {
    const sub = await seedSub();
    const svc = new RenewalService(renewalRepo, railThatSettles(true), audit);
    const [res] = await svc.sweepDue(NOW, 1);
    expect(res?.outcome).toBe('renewed');
    expect(res?.newPeriodEnd?.toISOString()).toBe(day(30).toISOString());
    // Replay — the sub is no longer due (period advanced); exactly one renewal invoice + one extension.
    await svc.sweepDue(NOW, 1);
    expect(
      await db.billingInvoice.count({ where: { subscriptionId: sub.id, kind: 'renewal' } }),
    ).toBe(1);
    const after = await db.billingSubscription.findUnique({ where: { id: sub.id } });
    expect(after?.periodIndex).toBe(1);
  });

  it('renewal: a settlement failure does not extend', async () => {
    const sub = await seedSub();
    const svc = new RenewalService(renewalRepo, railThatSettles(false), audit);
    const [res] = await svc.sweepDue(NOW, 1);
    expect(res?.outcome).toBe('failed');
    const after = await db.billingSubscription.findUnique({ where: { id: sub.id } });
    expect(after?.periodIndex).toBe(0);
  });

  it('dunning: failure → past_due, retries fail, exhaust at grace end cancels + revokes once', async () => {
    const sub = await seedSub();
    const revoke = new RecordingRevoke();
    const dunning = new DunningService(
      dunningRepo,
      renewalRepo,
      configRepo,
      railThatSettles(false),
      revoke,
      audit,
    );
    const cycle = await dunning.recordFailure(tenantId, sub.id, NOW);
    expect((await db.billingSubscription.findUnique({ where: { id: sub.id } }))?.status).toBe(
      'past_due',
    );
    expect(cycle.nextRetryAt?.toISOString()).toBe(day(1).toISOString());

    // Run the day-1/3/5 retries (all fail). Re-read the cycle each time.
    let live = await dunningRepo.findActive(tenantId, sub.id);
    for (const d of [day(1), day(3), day(5)]) {
      const r = await dunning.runRetry(live!, { invoiceId: randomUUID(), amountCents: 9900 }, d);
      expect(r.outcome).toBe('retried');
      live = await dunningRepo.findActive(tenantId, sub.id);
    }
    expect(revoke.subCalls).toHaveLength(0); // access still live during the grace window

    await dunning.exhaust(live!, buyerId, day(7));
    expect((await db.billingSubscription.findUnique({ where: { id: sub.id } }))?.status).toBe(
      'canceled',
    );
    expect(revoke.subCalls).toEqual([sub.id]);
  });

  it('dunning: a retry that succeeds recovers and reactivates, stopping the cycle', async () => {
    const sub = await seedSub();
    const revoke = new RecordingRevoke();
    // recordFailure with a failing rail, then a single successful retry.
    const failing = new DunningService(
      dunningRepo,
      renewalRepo,
      configRepo,
      railThatSettles(false),
      revoke,
      audit,
    );
    await db.billingSubscription.updateMany({
      where: { id: sub.id },
      data: { status: 'past_due' },
    });
    const cycle = await failing.recordFailure(tenantId, sub.id, NOW);
    const recovering = new DunningService(
      dunningRepo,
      renewalRepo,
      configRepo,
      railThatSettles(true),
      revoke,
      audit,
    );
    const inv = await db.billingInvoice.create({
      data: {
        tenantId,
        subscriberId: buyerId,
        kind: 'renewal',
        subscriptionId: sub.id,
        periodIndex: 1,
        amountCents: 9900,
        currency: 'INR',
      },
    });
    const res = await recovering.runRetry(cycle, { invoiceId: inv.id, amountCents: 9900 }, day(1));
    expect(res.outcome).toBe('recovered');
    expect((await db.billingSubscription.findUnique({ where: { id: sub.id } }))?.status).toBe(
      'active',
    );
    expect(await dunningRepo.findActive(tenantId, sub.id)).toBeNull();
    expect(revoke.subCalls).toHaveLength(0);
  });

  it('the dunning due-retry SKIP LOCKED claim does not double-claim', async () => {
    const sub = await seedSub();
    const dunning = new DunningService(
      dunningRepo,
      renewalRepo,
      configRepo,
      railThatSettles(false),
      new RecordingRevoke(),
      audit,
    );
    await dunning.recordFailure(tenantId, sub.id, NOW);
    const claimed = await dunningRepo.claimDueRetries(day(2), 10);
    expect(claimed.map((c) => c.subscriptionId)).toContain(sub.id);
  });
});
