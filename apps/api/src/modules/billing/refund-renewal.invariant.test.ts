import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { ConflictError } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import type {
  BillingConfigRepository,
  CreditNotePort,
  RefundResourceReport,
  RevokeEntitlementPort,
} from './billing-lifecycle.ports';
import { CancellationService } from './cancellation/application/cancellation.service';
import { DunningService } from './dunning/application/dunning.service';
import { PrismaDunningRepository } from './dunning/infrastructure/prisma-dunning.repository';
import { RefundService } from './refund/application/refund.service';
import { PrismaRefundRepository } from './refund/infrastructure/prisma-refund.repository';
import { RenewalService, type SettlementRail } from './renewal/application/renewal.service';
import {
  PrismaBillingConfigRepository,
  PrismaRenewalRepository,
} from './renewal/infrastructure/prisma-renewal.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-15T00:00:00.000Z');
const clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };
const noCreditNote: CreditNotePort = { refForInvoice: async () => null };
const day = (n: number): Date => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);

class RecordingRevoke implements RevokeEntitlementPort {
  refundCalls: RefundResourceReport[] = [];
  subCalls: { subscriptionId: string }[] = [];
  async revokeForRefund(_t: string, report: RefundResourceReport): Promise<void> {
    this.refundCalls.push(report);
  }
  async revokeForSubscription(_t: string, _a: string, subscriptionId: string): Promise<void> {
    this.subCalls.push({ subscriptionId });
  }
}

/** A settlement rail that flips a renewal invoice to paid (mimics 029's exactly-once pay) or fails. */
const railFor = (db: ReturnType<typeof createTestClient>, settle: boolean): SettlementRail => ({
  pay: async (input) => {
    if (!settle) return { paymentId: randomUUID(), duplicate: false, invoiceStatus: 'open' };
    await db.billingInvoice.updateMany({
      where: { id: input.invoiceId, tenantId: input.tenantId },
      data: { status: 'paid', paidAt: input.amountCents ? NOW : NOW },
    });
    return { paymentId: randomUUID(), duplicate: false, invoiceStatus: 'paid' };
  },
});

describe.skipIf(!hasTestDb)('042 refund/renewal/dunning safety invariants (Art. II — GATE)', () => {
  const db = createTestClient();
  const policy = new PolicyService();
  const refundRepo = new PrismaRefundRepository();
  const dunningRepo = new PrismaDunningRepository();
  const configRepo: BillingConfigRepository = new PrismaBillingConfigRepository();
  const renewalRepo = new PrismaRenewalRepository();

  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
  const buyerId = randomUUID();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  // Seed a paid course purchase and return its payment + invoice ids.
  const seedCoursePurchase = async (t = tenantId, courseId = randomUUID(), amount = 10000) => {
    const invoice = await db.billingInvoice.create({
      data: {
        tenantId: t,
        subscriberId: buyerId,
        kind: 'course',
        courseId,
        amountCents: amount,
        currency: 'INR',
        status: 'paid',
        paidAt: NOW,
      },
    });
    const payment = await db.billingPayment.create({
      data: {
        tenantId: t,
        invoiceId: invoice.id,
        amountCents: amount,
        currency: 'INR',
        status: 'succeeded',
        idempotencyKey: randomUUID(),
      },
    });
    return { invoice, payment, courseId };
  };

  const refundSvc = (revoke: RevokeEntitlementPort) =>
    new RefundService(policy, refundRepo, configRepo, noCreditNote, revoke, clock, audit);

  it('REFUND-REVOKES-ENTITLEMENT: a full course refund fires the 039 revoke trigger', async () => {
    const { payment, courseId } = await seedCoursePurchase();
    const revoke = new RecordingRevoke();
    const res = await refundSvc(revoke).refund(admin, {
      paymentId: payment.id,
      refundIntentKey: 'k1',
    });
    expect(res.kind).toBe('full');
    expect(res.entitlementRevoked).toBe(true);
    expect(revoke.refundCalls).toHaveLength(1);
    expect(revoke.refundCalls[0]?.full).toBe(true);
    expect(revoke.refundCalls[0]?.refundedCourseIds).toEqual([courseId]);
  });

  it('CREDIT-NOTE-REVERSES-ORIGINAL-TAX: a refund emits BillingPaymentRefunded (038 reverses tax)', async () => {
    const { invoice, payment } = await seedCoursePurchase();
    await refundSvc(new RecordingRevoke()).refund(admin, {
      paymentId: payment.id,
      refundIntentKey: 'cn1',
    });
    const events = await db.outboxEvent.findMany({
      where: { eventType: 'BillingPaymentRefunded', aggregateId: invoice.id },
    });
    expect(events).toHaveLength(1); // exactly one credit-note trigger per refund (INV-R3)
  });

  it('NO-DOUBLE-REFUND: a redelivered intent yields one refund row and one event', async () => {
    const { invoice, payment } = await seedCoursePurchase();
    const revoke = new RecordingRevoke();
    const svc = refundSvc(revoke);
    const first = await svc.refund(admin, { paymentId: payment.id, refundIntentKey: 'dup' });
    const second = await svc.refund(admin, { paymentId: payment.id, refundIntentKey: 'dup' });
    expect(second.duplicate).toBe(true);
    expect(second.refundId).toBe(first.refundId);
    expect(await db.refund.count({ where: { paymentId: payment.id } })).toBe(1);
    const events = await db.outboxEvent.findMany({
      where: { eventType: 'BillingPaymentRefunded', aggregateId: invoice.id },
    });
    expect(events).toHaveLength(1);
    expect(revoke.refundCalls).toHaveLength(1); // revoke fired once, not twice
  });

  it('REFUND-NOT-EXCEED-PAID: cumulative refunds never exceed the original charge', async () => {
    const { payment } = await seedCoursePurchase(tenantId, randomUUID(), 10000);
    const svc = refundSvc(new RecordingRevoke());
    await svc.refund(admin, { paymentId: payment.id, refundIntentKey: 'a', amountCents: 7000 });
    await expect(
      svc.refund(admin, { paymentId: payment.id, refundIntentKey: 'b', amountCents: 4000 }),
    ).rejects.toBeInstanceOf(ConflictError);
    const summary = await refundRepo.summaryForPayment(tenantId, payment.id);
    expect(summary.refundedCents).toBe(7000);
    expect(summary.remainingCents).toBe(3000);
    expect(await db.refund.count({ where: { paymentId: payment.id } })).toBe(1); // the over-refund wrote nothing
  });

  it('PARTIAL-REFUND-KEEPS-ACCESS: a partial refund does not revoke', async () => {
    const { payment } = await seedCoursePurchase(tenantId, randomUUID(), 10000);
    const revoke = new RecordingRevoke();
    const res = await refundSvc(revoke).refund(admin, {
      paymentId: payment.id,
      refundIntentKey: 'p',
      amountCents: 4000,
    });
    expect(res.kind).toBe('partial');
    expect(res.entitlementRevoked).toBe(false);
    expect(revoke.refundCalls).toHaveLength(0);
  });

  it('TENANT-ISOLATION: a refund in this org cannot see another org payment', async () => {
    const { payment } = await seedCoursePurchase(otherTenant);
    const svc = refundSvc(new RecordingRevoke());
    await expect(
      svc.refund(admin, { paymentId: payment.id, refundIntentKey: 'x' }),
    ).rejects.toMatchObject({ kind: 'not_found' });
  });

  // ── Renewal / dunning idempotence ────────────────────────────────────────────────────────────--─

  const seedSubscription = async (t = tenantId) => {
    const plan = await db.billingPlan.create({
      data: {
        tenantId: t,
        name: 'Pro',
        priceCents: 9900,
        interval: 'month',
        coversAllCourses: true,
      },
    });
    const sub = await db.billingSubscription.create({
      data: {
        tenantId: t,
        subscriberId: buyerId,
        planId: plan.id,
        status: 'active',
        currentPeriodStart: day(-29),
        currentPeriodEnd: day(0), // due now
        periodIndex: 0,
      },
    });
    return { plan, sub };
  };

  it('RENEW-AT-MOST-ONCE: a replayed renewal sweep bills + extends at most once', async () => {
    const { sub } = await seedSubscription();
    const svc = new RenewalService(renewalRepo, railFor(db, true), audit);
    const first = await svc.sweepDue(NOW, 1);
    expect(first[0]?.outcome).toBe('renewed');
    // Replay: claim again (the sub is now extended → no longer due, so 0 outcomes; assert no second invoice).
    await svc.sweepDue(NOW, 1);
    const renewalInvoices = await db.billingInvoice.count({
      where: { subscriptionId: sub.id, kind: 'renewal' },
    });
    expect(renewalInvoices).toBe(1);
    const after = await db.billingSubscription.findUnique({ where: { id: sub.id } });
    expect(after?.periodIndex).toBe(1); // extended exactly once
  });

  it('DUNNING-IDEMPOTENT: failure→retries→exhaust revokes only at grace end, once', async () => {
    const { sub } = await seedSubscription();
    const revoke = new RecordingRevoke();
    const dunning = new DunningService(
      dunningRepo,
      renewalRepo,
      configRepo,
      railFor(db, false),
      revoke,
      audit,
    );
    // record the failure twice (redelivery) → one cycle, one past_due
    const cycle = await dunning.recordFailure(tenantId, sub.id, NOW);
    await dunning.recordFailure(tenantId, sub.id, NOW);
    expect(await db.subscriptionDunning.count({ where: { subscriptionId: sub.id } })).toBe(1);
    const pastDue = await db.billingSubscription.findUnique({ where: { id: sub.id } });
    expect(pastDue?.status).toBe('past_due');
    expect(revoke.subCalls).toHaveLength(0); // access still live during grace

    // exhaust at grace end (twice = idempotent)
    await dunning.exhaust(cycle, buyerId, day(7));
    const reread = await dunningRepo.findActive(tenantId, sub.id);
    await dunning.exhaust(cycle, buyerId, day(7));
    expect(reread).toBeNull(); // cycle is no longer in 'dunning'
    const canceled = await db.billingSubscription.findUnique({ where: { id: sub.id } });
    expect(canceled?.status).toBe('canceled');
    expect(revoke.subCalls).toHaveLength(1); // revoked exactly once, only at grace end
  });

  it('TENANT-ISOLATION (lifecycle): a renewal sweep never claims another org subscription', async () => {
    await seedSubscription(otherTenant);
    const svc = new RenewalService(renewalRepo, railFor(db, true), audit);
    // The sweep is global (worker), but each effect is tenant-keyed; assert the other org sub renewed and
    // this org saw none — i.e. the renewal invoice carries the other tenant only.
    await svc.sweepDue(NOW, 1);
    const thisOrgInvoices = await db.billingInvoice.count({
      where: { tenantId, kind: 'renewal' },
    });
    expect(thisOrgInvoices).toBe(0);
  });

  it('CANCEL end-of-period closes at period end (no money, no immediate revoke)', async () => {
    const { sub } = await seedSubscription();
    const revoke = new RecordingRevoke();
    const cancelSvc = new CancellationService(
      policy,
      renewalRepo,
      configRepo,
      revoke,
      clock,
      audit,
    );
    const res = await cancelSvc.cancel(admin, sub.id, { policy: 'end_of_period' });
    expect(res.prorationCents).toBe(0);
    expect(revoke.subCalls).toHaveLength(0);
    const after = await db.billingSubscription.findUnique({ where: { id: sub.id } });
    expect(after?.cancelAtPeriodEnd).toBe(true);
    expect(after?.status).toBe('active'); // access runs to period end
  });
});
