import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { BillingCouponHooks, BillingGrantHooks, BillingService } from '../billing/billing.module';
import { EntitlementGrantService } from './application/entitlement-grant.service';
import { EntitlementResolverService } from './application/entitlement-resolver.service';
import { EnrollmentAccessAdapter } from './infrastructure/enrollment-access.adapter';
import { PrismaCourseProductLookup } from './infrastructure/prisma-course-product.lookup';
import { PrismaEntitlementRepository } from './infrastructure/prisma-entitlement.repository';
import { PrismaSeatGrantRepository } from './infrastructure/prisma-seat-grant.repository';
import { PrismaSubscriptionLifecycleAdapter } from './infrastructure/prisma-subscription-lifecycle.adapter';
import { RefundReportAdapter } from './infrastructure/refund-report.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock: Clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };
const config = (graceHours = 0): AppConfigService =>
  ({ entitlementGraceWindowHours: graceHours }) as unknown as AppConfigService;

describe.skipIf(!hasTestDb)('paid entitlement resolver + lifecycle (039, integration)', () => {
  const db = createTestClient();
  const repo = new PrismaEntitlementRepository();
  const seats = new PrismaSeatGrantRepository();
  const products = new PrismaCourseProductLookup();
  const subs = new PrismaSubscriptionLifecycleAdapter();
  const access = new EnrollmentAccessAdapter();
  const refunds = new RefundReportAdapter();
  const grants = new EntitlementGrantService(
    repo,
    seats,
    subs,
    access,
    new PolicyService(),
    clock,
    audit,
  );
  const resolver = new EntitlementResolverService(repo, products, clock, config());
  const hooks = new BillingGrantHooks();
  hooks.registerPurchaseHook((t, a, c, i) => grants.grantFromPurchase(t, a, c, i));
  hooks.registerSubscriptionHook((t, a, s) => grants.grantFromSubscription(t, a, s));
  const billing = new BillingService(
    new PolicyService(),
    clock,
    audit,
    hooks,
    new BillingCouponHooks(),
  );

  const admin: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'org_admin' };
  const learnerOf = (): Principal => ({
    accountId: randomUUID(),
    tenantId: admin.tenantId,
    role: 'learner',
  });

  const outboxCount = (eventType: string, courseId: string) =>
    db.outboxEvent.count({
      where: { eventType, payload: { path: ['courseId'], equals: courseId } },
    });

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('FREE course resolves allow without any entitlement (FR-003/SC-006)', async () => {
    expect(await resolver.isAllowed(admin.tenantId, randomUUID(), randomUUID())).toBe(true);
  });

  it('pay for a paid course → grant created → resolver entitled (SC-002); paid+unpaid denied (SC-001)', async () => {
    const courseId = randomUUID();
    const buyer = learnerOf();
    await billing.setProduct(admin, { courseId, priceCents: 4999 });

    // Unpaid → denied (a paid course is denied to an unpaid buyer because no grant exists).
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(false);

    const invoice = await billing.checkoutCourse(buyer, courseId);
    await billing.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'k1',
      amountCents: 4999,
    });

    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(true);
    expect(
      await db.entitlement.count({
        where: { accountId: buyer.accountId, courseId, sourceKind: 'purchase', state: 'live' },
      }),
    ).toBe(1);
    expect(await outboxCount('EntitlementGranted', courseId)).toBe(1);
  });

  it('settle is exactly-once: a retried payment does not double-grant or double-emit (INV-1/INV-2)', async () => {
    const courseId = randomUUID();
    const buyer = learnerOf();
    await billing.setProduct(admin, { courseId, priceCents: 100 });
    const invoice = await billing.checkoutCourse(buyer, courseId);
    const pay = () =>
      billing.pay({
        tenantId: buyer.tenantId,
        invoiceId: invoice.id,
        idempotencyKey: 'dup',
        amountCents: 100,
      });
    await pay();
    await pay();
    expect(await db.entitlement.count({ where: { accountId: buyer.accountId, courseId } })).toBe(1);
    expect(await outboxCount('EntitlementGranted', courseId)).toBe(1);
  });

  it('refund revokes the grant → resolver denies → enrollment access-suspended (FR-013, SC-003)', async () => {
    const courseId = randomUUID();
    const buyer = learnerOf();
    await billing.setProduct(admin, { courseId, priceCents: 100 });
    const invoice = await billing.checkoutCourse(buyer, courseId);
    await billing.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'k',
      amountCents: 100,
    });
    // a real enrollment exists for the buyer
    await db.enrollment.create({
      data: { tenantId: buyer.tenantId, courseId, learnerId: buyer.accountId, status: 'active' },
    });

    // 029 voids the invoice (full refund); the adapter reports it, the lifecycle revokes.
    await db.billingInvoice.update({ where: { id: invoice.id }, data: { status: 'void' } });
    const report = await refunds.forRefund(buyer.tenantId, invoice.id);
    expect(report).not.toBeNull();
    await grants.revokeForRefundedResources(buyer.tenantId, report!);

    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(false);
    const enrollment = await db.enrollment.findFirst({
      where: { tenantId: buyer.tenantId, courseId, learnerId: buyer.accountId },
    });
    expect(enrollment?.status).toBe('access_suspended');
    expect(await outboxCount('EntitlementRevoked', courseId)).toBe(1);

    // re-grant (a fresh purchase) restores access
    await grants.grantFromPurchase(buyer.tenantId, buyer.accountId, courseId, randomUUID());
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(true);
    const restored = await db.enrollment.findFirst({
      where: { tenantId: buyer.tenantId, courseId, learnerId: buyer.accountId },
    });
    expect(restored?.status).toBe('active');
  });

  it('partial refund of a 2-course purchase revokes only the refunded course (FR-015, SC-004)', async () => {
    const buyer = learnerOf();
    const c1 = randomUUID();
    const c2 = randomUUID();
    const purchaseRef = randomUUID();
    await grants.grantFromPurchase(buyer.tenantId, buyer.accountId, c1, purchaseRef);
    await grants.grantFromPurchase(buyer.tenantId, buyer.accountId, c2, purchaseRef);
    await billing.setProduct(admin, { courseId: c1, priceCents: 100 });
    await billing.setProduct(admin, { courseId: c2, priceCents: 100 });

    await grants.revokeForRefundedResources(buyer.tenantId, {
      purchaseRef,
      accountId: buyer.accountId,
      refundedCourseIds: [c1],
      full: false,
    });

    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, c1)).toBe(false);
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, c2)).toBe(true);
  });

  it('subscription activation grants the plan courses; expiry sweep revokes at period end (FR-014)', async () => {
    const buyer = learnerOf();
    const courseId = randomUUID();
    await billing.setProduct(admin, { courseId, priceCents: 100 });
    const plan = await billing.createPlan(admin, {
      name: 'Pro',
      priceCents: 9900,
      courseIds: [courseId],
    });
    const invoice = await billing.checkoutSubscription(buyer, plan.id);
    await billing.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'sub1',
      amountCents: 9900,
    });
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(true);

    // Force the subscription's period to be in the past, then sweep with grace 0.
    await db.billingSubscription.updateMany({
      where: { tenantId: buyer.tenantId, subscriberId: buyer.accountId },
      data: { currentPeriodEnd: new Date(NOW.getTime() - 1000) },
    });
    const revoked = await grants.revokeExpiredSubscriptions(NOW, 0);
    expect(revoked).toBeGreaterThanOrEqual(1);
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(false);
    // re-sweep is a no-op (exactly-once revoke)
    expect(await grants.revokeExpiredSubscriptions(NOW, 0)).toBe(0);
  });

  it('seat assign → entitled; seat revoke → suspended (P4)', async () => {
    const courseId = randomUUID();
    const learner = learnerOf();
    await billing.setProduct(admin, { courseId, priceCents: 100 });
    await db.enrollment.create({
      data: { tenantId: admin.tenantId, courseId, learnerId: learner.accountId, status: 'active' },
    });

    const assigned = await grants.assignSeat(admin, courseId, learner.accountId);
    expect(await resolver.isAllowed(admin.tenantId, learner.accountId, courseId)).toBe(true);
    // idempotent re-assign returns the same seat grant
    const again = await grants.assignSeat(admin, courseId, learner.accountId);
    expect(again.seatGrantId).toBe(assigned.seatGrantId);
    expect(await db.seatGrant.count({ where: { courseId, state: 'assigned' } })).toBe(1);

    await grants.revokeSeat(admin, assigned.seatGrantId);
    expect(await resolver.isAllowed(admin.tenantId, learner.accountId, courseId)).toBe(false);
    const enrollment = await db.enrollment.findFirst({
      where: { tenantId: admin.tenantId, courseId, learnerId: learner.accountId },
    });
    expect(enrollment?.status).toBe('access_suspended');
  });

  it('any-live-source keeps access open while one source remains (SC-004)', async () => {
    const courseId = randomUUID();
    const learner = learnerOf();
    await billing.setProduct(admin, { courseId, priceCents: 100 });
    // two covering sources: a purchase and a seat
    await grants.grantFromPurchase(admin.tenantId, learner.accountId, courseId, randomUUID());
    const seat = await grants.assignSeat(admin, courseId, learner.accountId);
    // revoke the seat → purchase still covers → access stays open
    await grants.revokeSeat(admin, seat.seatGrantId);
    expect(await resolver.isAllowed(admin.tenantId, learner.accountId, courseId)).toBe(true);
  });

  it('offering lookup: a course with an active product reads paid, one without reads free', async () => {
    const paid = randomUUID();
    const free = randomUUID();
    await billing.setProduct(admin, { courseId: paid, priceCents: 100 });
    expect(await products.hasPaidOffering(admin.tenantId, paid)).toBe(true);
    expect(await products.hasPaidOffering(admin.tenantId, free)).toBe(false);
  });

  it('PLAN-ONLY PAID COURSE (no product) is NOT free: denied without a sub, allowed with a live covering sub (FIX-1, FR-002)', async () => {
    // A course paywalled PURELY via a subscription plan — there is NO billing_product for it.
    const courseId = randomUUID();
    const buyer = learnerOf();
    const plan = await billing.createPlan(admin, {
      name: 'Plan-only',
      priceCents: 9900,
      courseIds: [courseId],
    });

    // The course carries a paid offering through the plan even with no product → it is PAID.
    expect(await products.hasPaidOffering(admin.tenantId, courseId)).toBe(true);

    // An account with no subscription is DENIED (would previously have leaked to allow via no-product).
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(false);

    // Once it holds an active covering subscription it is ALLOWED.
    const invoice = await billing.checkoutSubscription(buyer, plan.id);
    await billing.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'plan-only-1',
      amountCents: 9900,
    });
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(true);
  });

  it('CANCELED-BUT-UNEXPIRED subscription denies immediately (FIX-2, fail-closed, P2)', async () => {
    const buyer = learnerOf();
    const courseId = randomUUID();
    await billing.setProduct(admin, { courseId, priceCents: 100 });
    const plan = await billing.createPlan(admin, {
      name: 'Cancelable',
      priceCents: 9900,
      courseIds: [courseId],
    });
    const invoice = await billing.checkoutSubscription(buyer, plan.id);
    await billing.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'cancel-1',
      amountCents: 9900,
    });
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(true);

    // Cancel-at-period-end: status flips to canceled but the period end is still in the FUTURE.
    await db.billingSubscription.updateMany({
      where: { tenantId: buyer.tenantId, subscriberId: buyer.accountId },
      data: { status: 'canceled', currentPeriodEnd: new Date(NOW.getTime() + 30 * 86_400_000) },
    });
    // Fail-closed on status, independent of any revoke sweep → access closes immediately.
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(false);
  });

  it('REVOKE CAPABILITY end-to-end (FIX-3): direct revokeForRefundedResources + revokeSubscription deny + suspend 015', async () => {
    // Proves the 039 revoke capability works end-to-end even though billing has no refund/cancel caller
    // yet (that trigger lands in 042-refund-renewal-dunning). We call the lifecycle methods DIRECTLY.

    // (a) Purchase refund path.
    const c1 = randomUUID();
    const buyer = learnerOf();
    const purchaseRef = randomUUID();
    await billing.setProduct(admin, { courseId: c1, priceCents: 100 });
    await grants.grantFromPurchase(buyer.tenantId, buyer.accountId, c1, purchaseRef);
    await db.enrollment.create({
      data: {
        tenantId: buyer.tenantId,
        courseId: c1,
        learnerId: buyer.accountId,
        status: 'active',
      },
    });
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, c1)).toBe(true);

    await grants.revokeForRefundedResources(buyer.tenantId, {
      purchaseRef,
      accountId: buyer.accountId,
      refundedCourseIds: [c1],
      full: true,
    });
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, c1)).toBe(false);
    expect(
      (
        await db.enrollment.findFirst({
          where: { tenantId: buyer.tenantId, courseId: c1, learnerId: buyer.accountId },
        })
      )?.status,
    ).toBe('access_suspended');

    // (b) Subscription cancel path.
    const c2 = randomUUID();
    await billing.setProduct(admin, { courseId: c2, priceCents: 100 });
    const plan = await billing.createPlan(admin, {
      name: 'Cancel-cap',
      priceCents: 9900,
      courseIds: [c2],
    });
    const invoice = await billing.checkoutSubscription(buyer, plan.id);
    const paid = await billing.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'cap-sub',
      amountCents: 9900,
    });
    void paid;
    await db.enrollment.create({
      data: {
        tenantId: buyer.tenantId,
        courseId: c2,
        learnerId: buyer.accountId,
        status: 'active',
      },
    });
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, c2)).toBe(true);

    const sub = await db.billingSubscription.findFirst({
      where: { tenantId: buyer.tenantId, subscriberId: buyer.accountId },
    });
    await grants.revokeSubscription(buyer.tenantId, buyer.accountId, sub!.id);
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, c2)).toBe(false);
    expect(
      (
        await db.enrollment.findFirst({
          where: { tenantId: buyer.tenantId, courseId: c2, learnerId: buyer.accountId },
        })
      )?.status,
    ).toBe('access_suspended');
  });
});
