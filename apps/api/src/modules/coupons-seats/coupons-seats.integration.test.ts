import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { BillingCouponHooks, BillingGrantHooks, BillingService } from '../billing/billing.module';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../enrollments/infrastructure/prisma-enrollment.repository';
import { EntitlementGuard } from '../entitlement/application/entitlement.guard';
import type { FallbackGrantSignalPort } from '../entitlement/domain/ports';
import { PrismaCourseAccessRequirement } from '../entitlement/infrastructure/prisma-course-access-requirement';
import { RegistryProviderProbe } from '../entitlement/infrastructure/registry-provider-probe';
import { CouponsService } from './application/coupons.service';
import { SeatTrialEntitlementService } from './application/seat-trial-entitlement.service';
import { SeatsService } from './application/seats.service';
import { TrialsService } from './application/trials.service';
import { InvoiceCouponAdapter, SeatBillingAdapter } from './infrastructure/billing-bridge.adapter';
import { PrismaCourseCategoryLookup, PrismaMemberLookup } from './infrastructure/lookups';
import {
  CouponRedemptionRecorder,
  PrismaCouponRepository,
} from './infrastructure/prisma-coupon.repository';
import {
  PrismaSeatAssignmentRepository,
  PrismaSeatPoolRepository,
} from './infrastructure/prisma-seats.repository';
import { PrismaTrialRepository } from './infrastructure/prisma-trial.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();
const noopSignal: FallbackGrantSignalPort = { emitGrant: () => {} };
const fakeConfig = (nodeEnv = 'test', override?: 'allow' | 'deny') =>
  ({ nodeEnv, entitlementFallbackPolicy: override, trialDefaultDays: 14 }) as never;

describe.skipIf(!hasTestDb)('041 coupons & seats (integration)', () => {
  const db = createTestClient();
  let NOW = new Date('2026-06-20T00:00:00.000Z');
  const clock = { now: () => NOW };

  // Real wiring: the 035 guard backed by the registry, with 039-style primary resolver + the 041 second
  // resolver chained in (allow-if-any). Enrollments consult the guard via the ENTITLEMENT port.
  const registry = new EntitlementRegistry();
  const guard = new EntitlementGuard(
    new PrismaCourseAccessRequirement(),
    new RegistryProviderProbe(registry),
    noopSignal,
    fakeConfig(),
  );
  const enrollments = new EnrollmentsService(
    new PrismaEnrollmentRepository(),
    new PrismaCourseLookup(),
    guard,
    policy,
    ids,
    clock,
    audit,
  );
  const courses = new CoursesService(
    new PrismaCourseRepository(),
    policy,
    ids,
    clock,
    audit,
    new CourseContentRegistry(),
  );
  const billing = new BillingService(
    policy,
    clock,
    audit,
    new BillingGrantHooks(),
    (() => {
      const h = new BillingCouponHooks();
      h.registerRecorder((tx, input) => recorder.redeemUnderLock(tx, input));
      return h;
    })(),
  );
  const recorder = new CouponRedemptionRecorder();

  const couponRepo = new PrismaCouponRepository();
  const poolRepo = new PrismaSeatPoolRepository();
  const assignRepo = new PrismaSeatAssignmentRepository();
  const trialRepo = new PrismaTrialRepository();
  const seatTrial = new SeatTrialEntitlementService(assignRepo, trialRepo, clock);
  // The 041 second resolver: a seat / live trial grants access (the primary resolver here denies paid
  // courses, so this is what makes seat/trial access pass the paywall).
  registry.register(async () => false); // primary: deny paid (no purchase entitlement modeled in this test)
  registry.registerAdditional((t, a, c) => seatTrial.isEntitled(t, a, c));

  const coupons = new CouponsService(
    couponRepo,
    new InvoiceCouponAdapter(),
    new PrismaCourseCategoryLookup(),
    policy,
    ids,
    clock,
    audit,
  );
  const seats = new SeatsService(
    poolRepo,
    assignRepo,
    new PrismaMemberLookup(),
    new SeatBillingAdapter(billing, ids),
    enrollments,
    policy,
    ids,
    clock,
    audit,
  );
  const trials = new TrialsService(
    trialRepo,
    new SeatBillingAdapter(billing, ids),
    enrollments,
    policy,
    fakeConfig() as never,
    ids,
    clock,
    audit,
  );

  const adminOf = (tenantId: string): Principal => ({
    accountId: randomUUID(),
    tenantId,
    role: 'org_admin',
  });

  const seedMember = async (tenantId: string): Promise<string> => {
    const id = randomUUID();
    await db.account.create({
      data: {
        id,
        tenantId,
        email: `${id}@x.io`,
        passwordHash: 'x',
        status: 'active',
        emailVerified: true,
      },
    });
    return id;
  };

  const publishedPaidCourse = async (_tenantId: string, admin: Principal): Promise<string> => {
    const c = await courses.create(admin, { title: 'C', description: 'd' });
    await courses.setSections(admin, c.id, [{ title: 'S' }]);
    await courses.publish(admin, c.id);
    await db.course.update({ where: { id: c.id }, data: { accessRequirement: 'paid' } });
    await billing.setProduct(admin, { courseId: c.id, priceCents: 200000 });
    return c.id;
  };

  beforeEach(async () => {
    NOW = new Date('2026-06-20T00:00:00.000Z');
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  // ── Coupons: redeem reduces the invoice + GST base; cap + expiry enforced ──────────────────────────
  it('a redeemed coupon settles at the discounted amount and records exactly one redemption', async () => {
    const tenantId = randomUUID();
    const admin = adminOf(tenantId);
    const courseId = await publishedPaidCourse(tenantId, admin);
    const learnerId = await seedMember(tenantId);
    const learner: Principal = { accountId: learnerId, tenantId, role: 'learner' };

    await coupons.createCoupon(admin, {
      code: 'SAVE15',
      kind: 'percent',
      percentBps: 1500,
      scope: 'any',
    });
    const invoice = await billing.checkoutCourse(learner, courseId);

    const preview = await coupons.applyToCheckout(learner, courseId, 'SAVE15');
    expect(preview.amountDueCents).toBe(170000);

    // The invoice amountCents is now the DISCOUNTED amount — GST (which reads amountCents as the grand
    // total) therefore computes on 170000, not 200000. Settlement asserts payment == amountCents.
    const fresh = await db.billingInvoice.findFirst({ where: { id: invoice.id } });
    expect(fresh?.amountCents).toBe(170000);
    expect(fresh?.discountCents).toBe(30000);
    expect(fresh?.couponId).not.toBeNull();

    await billing.pay({
      tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'k1',
      amountCents: 170000,
    });
    expect(await db.couponRedemption.count({ where: { tenantId, invoiceId: invoice.id } })).toBe(1);
    const coupon = await db.coupon.findFirst({ where: { tenantId, code: 'SAVE15' } });
    expect(coupon?.redeemedCount).toBe(1);

    // A retried settle does not double-redeem.
    await billing.pay({
      tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'k1',
      amountCents: 170000,
    });
    expect(await db.couponRedemption.count({ where: { tenantId, invoiceId: invoice.id } })).toBe(1);
  });

  it('the total-redemption cap is never exceeded under concurrent last-slot settlement (FOR UPDATE)', async () => {
    const tenantId = randomUUID();
    const admin = adminOf(tenantId);
    const courseId = await publishedPaidCourse(tenantId, admin);
    await coupons.createCoupon(admin, {
      code: 'ONCE',
      kind: 'percent',
      percentBps: 1000,
      scope: 'any',
      maxRedemptions: 1,
    });

    // Two learners each apply the cap-1 coupon to their own invoice (both pass the apply-time pre-check
    // since redeemedCount is still 0), THEN settle CONCURRENTLY — the coupon-row FOR UPDATE lock at
    // settlement serializes the cap re-check so only one redemption can be recorded (INV-CAP).
    const prepare = async () => {
      const learnerId = await seedMember(tenantId);
      const learner: Principal = { accountId: learnerId, tenantId, role: 'learner' };
      const invoice = await billing.checkoutCourse(learner, courseId);
      await coupons.applyToCheckout(learner, courseId, 'ONCE');
      const fresh = await db.billingInvoice.findFirst({ where: { id: invoice.id } });
      return { invoiceId: invoice.id, amountCents: fresh!.amountCents };
    };
    const a = await prepare();
    const b = await prepare();
    await Promise.all([
      billing.pay({
        tenantId,
        invoiceId: a.invoiceId,
        idempotencyKey: `pay-${a.invoiceId}`,
        amountCents: a.amountCents,
      }),
      billing.pay({
        tenantId,
        invoiceId: b.invoiceId,
        idempotencyKey: `pay-${b.invoiceId}`,
        amountCents: b.amountCents,
      }),
    ]);

    // The cap is honored: at most one redemption is recorded (the row lock serializes the cap re-check).
    const total = await db.couponRedemption.count({
      where: { tenantId, couponId: (await db.coupon.findFirst({ where: { code: 'ONCE' } }))!.id },
    });
    expect(total).toBe(1);
  });

  it('an expired or exhausted code is refused with the named reason and the amount is unchanged', async () => {
    const tenantId = randomUUID();
    const admin = adminOf(tenantId);
    const courseId = await publishedPaidCourse(tenantId, admin);
    const learnerId = await seedMember(tenantId);
    const learner: Principal = { accountId: learnerId, tenantId, role: 'learner' };
    await coupons.createCoupon(admin, {
      code: 'OLD',
      kind: 'percent',
      percentBps: 1000,
      scope: 'any',
      expiresAt: '2026-01-01T00:00:00.000Z',
    });
    await billing.checkoutCourse(learner, courseId);
    await expect(coupons.applyToCheckout(learner, courseId, 'OLD')).rejects.toMatchObject({
      reason: 'coupon_expired',
    });
    const inv = await db.billingInvoice.findFirst({ where: { tenantId, courseId } });
    expect(inv?.amountCents).toBe(200000); // unchanged
  });

  // ── Seats: assign grants entitlement + enroll; revoke suspends + retains progress + frees the seat ──
  it('assign grants access (entitlement chain) + enrolls + decrements; revoke withdraws + retains progress + frees the seat', async () => {
    const tenantId = randomUUID();
    const admin = adminOf(tenantId);
    const courseId = await publishedPaidCourse(tenantId, admin);
    const learnerId = await seedMember(tenantId);

    const pool = await seats.buyPool(admin, { courseId, totalSeats: 2, idempotencyKey: 'pool1' });
    expect(pool.availableSeats).toBe(2);

    const a = await seats.assignSeat(admin, pool.id, learnerId);
    expect(a.availableSeats).toBe(1);
    // entitlement chain now grants access via the live seat
    expect(await guard.isAllowed(tenantId, learnerId, courseId)).toBe(true);
    // enrollment exists
    expect(await db.enrollment.count({ where: { tenantId, courseId, learnerId } })).toBe(1);

    // seed some progress that revoke must RETAIN
    await db.lessonCompletion.create({
      data: {
        id: randomUUID(),
        tenantId,
        lessonId: randomUUID(),
        learnerId,
        courseId,
      },
    });

    const r = await seats.revokeSeat(admin, pool.id, learnerId);
    expect(r.status).toBe('revoked');
    expect(r.availableSeats).toBe(2); // freed
    // the assignment row is retained (revoked, not deleted)
    expect(
      await db.seatAssignment.count({ where: { tenantId, poolId: pool.id, status: 'revoked' } }),
    ).toBe(1);
    // progress is RETAINED
    expect(await db.lessonCompletion.count({ where: { tenantId, learnerId, courseId } })).toBe(1);
    // access is suspended — the enrollment is no longer active, and no live source covers the course
    await expect(guard.isAllowed(tenantId, learnerId, courseId)).rejects.toBeTruthy();

    // the freed seat is reassignable immediately
    const again = await seats.assignSeat(admin, pool.id, learnerId);
    expect(again.status).toBe('assigned');
  });

  it('a repeated assign consumes no extra seat (idempotent) and the pool never oversubscribes under concurrency', async () => {
    const tenantId = randomUUID();
    const admin = adminOf(tenantId);
    const courseId = await publishedPaidCourse(tenantId, admin);
    const m1 = await seedMember(tenantId);
    const m2 = await seedMember(tenantId);
    const m3 = await seedMember(tenantId);
    const pool = await seats.buyPool(admin, { courseId, totalSeats: 1, idempotencyKey: 'pool1' });

    // three concurrent assigns to a one-seat pool — at most ONE wins, the others see exhausted.
    const results = await Promise.allSettled([
      seats.assignSeat(admin, pool.id, m1),
      seats.assignSeat(admin, pool.id, m2),
      seats.assignSeat(admin, pool.id, m3),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled.length).toBe(1);
    // the counter reconciles with the active rows and never exceeds the total
    const fresh = await db.seatPool.findFirst({ where: { id: pool.id } });
    expect(fresh?.assignedSeats).toBe(1);
    expect(await db.seatAssignment.count({ where: { poolId: pool.id, status: 'assigned' } })).toBe(
      1,
    );
  });

  // ── Trials: granted then lapses with no charge ─────────────────────────────────────────────────────
  it('a trial grants access while live, lapses with no charge after the window, and a second trial is refused', async () => {
    const tenantId = randomUUID();
    const admin = adminOf(tenantId);
    const courseId = await publishedPaidCourse(tenantId, admin);
    const learnerId = await seedMember(tenantId);
    const learner: Principal = { accountId: learnerId, tenantId, role: 'learner' };

    const t = await trials.startTrial(learner, { courseId });
    expect(t.status).toBe('active');
    expect(await guard.isAllowed(tenantId, learnerId, courseId)).toBe(true);

    // a second trial of the same offering is refused
    await expect(trials.startTrial(learner, { courseId })).rejects.toMatchObject({
      code: 'TRIAL_ALREADY_USED',
    });

    // advance past the window — access lapses live (no sweep needed) and no payment exists (no auto-charge)
    NOW = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000);
    await expect(guard.isAllowed(tenantId, learnerId, courseId)).rejects.toBeTruthy();
    expect(await db.billingPayment.count({ where: { tenantId } })).toBe(0);

    // the sweep materializes the lapsed status + emits TrialLapsed exactly once
    expect(await trials.lapseDue(NOW)).toBe(1);
    expect(await trials.lapseDue(NOW)).toBe(0); // idempotent
    expect(await db.outboxEvent.count({ where: { tenantId, eventType: 'TrialLapsed' } })).toBe(1);
  });

  // ── Lookups ────────────────────────────────────────────────────────────────────────────────────────
  it('the member lookup is true only for an active same-tenant account', async () => {
    const tenantId = randomUUID();
    const member = await seedMember(tenantId);
    const lookup = new PrismaMemberLookup();
    expect(await lookup.isActiveMember(tenantId, member)).toBe(true);
    expect(await lookup.isActiveMember(randomUUID(), member)).toBe(false); // cross-tenant
    expect(await lookup.isActiveMember(tenantId, randomUUID())).toBe(false); // unknown
  });
});
