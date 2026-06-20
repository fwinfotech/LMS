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

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock: Clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };
const config = (graceHours = 0): AppConfigService =>
  ({ entitlementGraceWindowHours: graceHours }) as unknown as AppConfigService;

/**
 * 039 safety-invariant gate (Art. II/IV/V — `test:invariants:gate`). The paid entitlement resolver is the
 * single authoritative provider the 035 guard defers to; these invariants prove it never silently allows a
 * paid resource and that a revoke closes both the resolver answer AND 015 access. Real DB-backed.
 */
describe.skipIf(!hasTestDb)('paid entitlement resolver safety invariants (039 — GATE)', () => {
  const db = createTestClient();
  const repo = new PrismaEntitlementRepository();
  const seats = new PrismaSeatGrantRepository();
  const products = new PrismaCourseProductLookup();
  const subs = new PrismaSubscriptionLifecycleAdapter();
  const access = new EnrollmentAccessAdapter();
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

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('ENTITLED-ONLY-WITH-LIVE-GRANT (PRODUCT): a product-paid course is denied to an account with no live entitlement', async () => {
    const courseId = randomUUID();
    const stranger = learnerOf();
    await billing.setProduct(admin, { courseId, priceCents: 4999 });

    // Paid via product, but the account holds no source → DENY (never silently allow a paid resource).
    expect(await resolver.isAllowed(stranger.tenantId, stranger.accountId, courseId)).toBe(false);

    // Only after a live grant does the resolver allow.
    await grants.grantFromPurchase(stranger.tenantId, stranger.accountId, courseId, randomUUID());
    expect(await resolver.isAllowed(stranger.tenantId, stranger.accountId, courseId)).toBe(true);
  });

  it('ENTITLED-ONLY-WITH-LIVE-GRANT (PLAN-ONLY): a plan-covered course with NO product is denied without a covering subscription', async () => {
    // Closes the CRITICAL plan-only-paid-course-classified-free leak: a course paywalled purely via a
    // subscription plan (no billing_product) is PAID (FR-002) and must NOT short-circuit to allow.
    const courseId = randomUUID();
    const stranger = learnerOf();
    const plan = await billing.createPlan(admin, {
      name: 'Pro (plan-only)',
      priceCents: 9900,
      courseIds: [courseId],
    });

    // No product exists, yet the plan makes the course paid → an account with no subscription is DENIED.
    expect(await products.hasPaidOffering(admin.tenantId, courseId)).toBe(true);
    expect(await resolver.isAllowed(stranger.tenantId, stranger.accountId, courseId)).toBe(false);

    // A live covering subscription grants access.
    const invoice = await billing.checkoutSubscription(stranger, plan.id);
    await billing.pay({
      tenantId: stranger.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'inv-plan-only',
      amountCents: 9900,
    });
    expect(await resolver.isAllowed(stranger.tenantId, stranger.accountId, courseId)).toBe(true);

    // And a truly free course (no product AND no covering plan) is never constrained.
    expect(await resolver.isAllowed(stranger.tenantId, stranger.accountId, randomUUID())).toBe(
      true,
    );
  });

  it('REVOKE-SUSPENDS-ACCESS: after revoke the resolver denies and the 015 enrollment is access-suspended', async () => {
    const courseId = randomUUID();
    const buyer = learnerOf();
    await billing.setProduct(admin, { courseId, priceCents: 100 });
    const purchaseRef = randomUUID();
    await grants.grantFromPurchase(buyer.tenantId, buyer.accountId, courseId, purchaseRef);
    await db.enrollment.create({
      data: {
        tenantId: buyer.tenantId,
        courseId,
        learnerId: buyer.accountId,
        status: 'active',
      },
    });
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(true);

    // Revoke the only live source (full refund of the purchase).
    await grants.revokeForRefundedResources(buyer.tenantId, {
      purchaseRef,
      accountId: buyer.accountId,
      refundedCourseIds: [courseId],
      full: true,
    });

    // Resolver denies AND 015 access is suspended (the enrollment record is preserved, not withdrawn).
    expect(await resolver.isAllowed(buyer.tenantId, buyer.accountId, courseId)).toBe(false);
    const enrollment = await db.enrollment.findFirst({
      where: { tenantId: buyer.tenantId, courseId, learnerId: buyer.accountId },
    });
    expect(enrollment?.status).toBe('access_suspended');
  });
});
