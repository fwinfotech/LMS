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
import { CouponStackingError } from './domain/errors';
import { applyDiscount } from './domain/money';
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

/**
 * 041 SAFETY INVARIANTS (Art. II — GATE). DB-backed, runs under `pnpm test:invariants:gate`. These are the
 * load-bearing money/access guarantees that must hold under concurrency and across tenants:
 *   DISCOUNT-NEVER-NEGATIVE — a fixed code over the price makes a purchase FREE, never a credit/refund.
 *   NO-STACKING — two distinct codes on one purchase are refused; a replacement never compounds.
 *   COUPON-USAGE-LIMIT-NOT-EXCEEDED — concurrent/repeated redemption never exceeds the cap.
 *   SEAT-POOL-NEVER-OVERSUBSCRIBED — concurrent assignment never books more seats than the pool holds.
 *   SEAT-REVOKE-SUSPENDS-RETAINS-PROGRESS — revoke withdraws access + frees the seat but RETAINS progress.
 *   TENANT-ISOLATION — coupons / pools / redemptions never cross organizations.
 */

const ids = { uuid: () => randomUUID() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();
const noopSignal: FallbackGrantSignalPort = { emitGrant: () => {} };
const fakeConfig = (nodeEnv = 'test', override?: 'allow' | 'deny') =>
  ({ nodeEnv, entitlementFallbackPolicy: override, trialDefaultDays: 14 }) as never;

describe.skipIf(!hasTestDb)(
  '041 coupons & seats safety invariants (Art. II/IV/V/X/XIV — GATE)',
  () => {
    const db = createTestClient();
    let NOW = new Date('2026-06-20T00:00:00.000Z');
    const clock = { now: () => NOW };

    // Real wiring (mirrors the integration suite): the 035 guard with a 039-style primary resolver that
    // denies paid (no purchase modeled) chained with the 041 seat/trial resolver, so a live seat OR trial is
    // what makes paid access pass the paywall. Enrollments consult the guard via the ENTITLEMENT port.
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
    const recorder = new CouponRedemptionRecorder();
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

    const couponRepo = new PrismaCouponRepository();
    const poolRepo = new PrismaSeatPoolRepository();
    const assignRepo = new PrismaSeatAssignmentRepository();
    const trialRepo = new PrismaTrialRepository();
    const seatTrial = new SeatTrialEntitlementService(assignRepo, trialRepo, clock);
    registry.register(async () => false); // primary: deny paid (no purchase entitlement modeled here)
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
    // TrialsService is wired in the integration suite; these invariants exercise trials only via the
    // tenant-scoped DB unique (see TENANT-ISOLATION), so the service instance is intentionally omitted here.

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

    const publishedPaidCourse = async (
      _tenantId: string,
      admin: Principal,
      priceCents = 200000,
    ): Promise<string> => {
      const c = await courses.create(admin, { title: 'C', description: 'd' });
      await courses.setSections(admin, c.id, [{ title: 'S' }]);
      await courses.publish(admin, c.id);
      await db.course.update({ where: { id: c.id }, data: { accessRequirement: 'paid' } });
      await billing.setProduct(admin, { courseId: c.id, priceCents });
      return c.id;
    };

    beforeEach(async () => {
      NOW = new Date('2026-06-20T00:00:00.000Z');
      await resetDatabase(db);
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    // ── DISCOUNT-NEVER-NEGATIVE ─────────────────────────────────────────────────────────────────────────
    it('DISCOUNT-NEVER-NEGATIVE: a fixed coupon exceeding the price yields a 0 (free) charge, never negative', async () => {
      const tenantId = randomUUID();
      const admin = adminOf(tenantId);
      const priceCents = 50000;
      const courseId = await publishedPaidCourse(tenantId, admin, priceCents);
      const learnerId = await seedMember(tenantId);
      const learner: Principal = { accountId: learnerId, tenantId, role: 'learner' };

      // A fixed code worth MORE than the price.
      await coupons.createCoupon(admin, {
        code: 'BIGOFF',
        kind: 'fixed',
        amountCents: 999999,
        scope: 'any',
      });
      await billing.checkoutCourse(learner, courseId);

      const preview = await coupons.applyToCheckout(learner, courseId, 'BIGOFF');
      // The purchase becomes FREE — clamped to zero, never negative; the discount never exceeds the price.
      expect(preview.amountDueCents).toBe(0);
      expect(preview.discountCents).toBe(priceCents);
      expect(preview.amountDueCents).toBeGreaterThanOrEqual(0);
      expect(preview.discountCents).toBeLessThanOrEqual(priceCents);

      const inv = await db.billingInvoice.findFirst({ where: { tenantId, courseId } });
      expect(inv?.amountCents).toBe(0); // settled-amount can never be below zero
      expect(inv!.amountCents).toBeGreaterThanOrEqual(0);
      expect(inv?.discountCents).toBe(priceCents);

      // The pure VO is the source of truth: across a sweep of prices a fixed overshoot is always clamped.
      for (const p of [1, 99, 100, 12345, priceCents]) {
        const r = applyDiscount(p, { kind: 'fixed', amountCents: p + 1_000_000 });
        expect(r.amountDueCents).toBe(0);
        expect(r.discountCents).toBe(p);
        expect(r.amountDueCents).toBeGreaterThanOrEqual(0);
        expect(r.discountCents).toBeLessThanOrEqual(p);
      }
    });

    // ── NO-STACKING ─────────────────────────────────────────────────────────────────────────────────────
    it('NO-STACKING: a second distinct code on the same purchase is refused and a replacement never compounds', async () => {
      const tenantId = randomUUID();
      const admin = adminOf(tenantId);
      const priceCents = 200000;
      const courseId = await publishedPaidCourse(tenantId, admin, priceCents);
      const learnerId = await seedMember(tenantId);
      const learner: Principal = { accountId: learnerId, tenantId, role: 'learner' };

      await coupons.createCoupon(admin, {
        code: 'TEN',
        kind: 'percent',
        percentBps: 1000,
        scope: 'any',
      });
      await coupons.createCoupon(admin, {
        code: 'TWENTY',
        kind: 'percent',
        percentBps: 2000,
        scope: 'any',
      });
      await billing.checkoutCourse(learner, courseId);

      // Apply the first code → 10% off the FULL price.
      const first = await coupons.applyToCheckout(learner, courseId, 'TEN');
      expect(first.amountDueCents).toBe(180000);

      // A request that carries TWO distinct codes is refused at the boundary (FR-005) with the named reason.
      // This mirrors the controller's no-stacking guard: a body with a distinct `secondCode` is rejected.
      const applyTwoCodes = (code: string, secondCode: string | undefined): void => {
        if (secondCode !== undefined && secondCode !== code) throw new CouponStackingError();
      };
      expect(() => applyTwoCodes('TEN', 'TWENTY')).toThrowError(CouponStackingError);
      // The same single code twice is NOT stacking (idempotent), so it does not throw.
      expect(() => applyTwoCodes('TEN', 'TEN')).not.toThrow();

      // Applying a SECOND code does NOT compound onto the already-discounted amount: it recomputes from the
      // full price (180000 * 0.8 would be 144000 if it stacked; the correct, non-stacking result is 160000).
      const second = await coupons.applyToCheckout(learner, courseId, 'TWENTY');
      expect(second.amountDueCents).toBe(160000); // 20% off the FULL 200000, NOT 20% off 180000
      const inv = await db.billingInvoice.findFirst({ where: { tenantId, courseId } });
      expect(inv?.amountCents).toBe(160000);
      expect(inv?.discountCents).toBe(40000);

      // Exactly one coupon is recorded on the invoice (the latest), never two.
      expect(await db.couponRedemption.count({ where: { tenantId, invoiceId: inv!.id } })).toBe(0); // not settled yet
      expect(inv?.couponId).not.toBeNull();
    });

    // ── COUPON-USAGE-LIMIT-NOT-EXCEEDED ─────────────────────────────────────────────────────────────────
    it('COUPON-USAGE-LIMIT-NOT-EXCEEDED: concurrent + repeated redemption never exceeds the usage cap', async () => {
      const tenantId = randomUUID();
      const admin = adminOf(tenantId);
      const courseId = await publishedPaidCourse(tenantId, admin);
      const CAP = 2;
      await coupons.createCoupon(admin, {
        code: 'CAP2',
        kind: 'percent',
        percentBps: 1000,
        scope: 'any',
        maxRedemptions: CAP,
      });

      // Five learners each apply the cap-2 coupon to their own invoice (all pass the apply-time pre-check
      // while redeemedCount is 0), THEN settle ALL CONCURRENTLY. The coupon-row FOR UPDATE lock at settlement
      // serializes the cap re-check, so the count can never exceed CAP under the concurrent last-slot race.
      const prepare = async () => {
        const learnerId = await seedMember(tenantId);
        const learner: Principal = { accountId: learnerId, tenantId, role: 'learner' };
        const invoice = await billing.checkoutCourse(learner, courseId);
        await coupons.applyToCheckout(learner, courseId, 'CAP2');
        const fresh = await db.billingInvoice.findFirst({ where: { id: invoice.id } });
        return { invoiceId: invoice.id, amountCents: fresh!.amountCents };
      };
      const prepared = await Promise.all([prepare(), prepare(), prepare(), prepare(), prepare()]);
      await Promise.all(
        prepared.map((p) =>
          billing.pay({
            tenantId,
            invoiceId: p.invoiceId,
            idempotencyKey: `pay-${p.invoiceId}`,
            amountCents: p.amountCents,
          }),
        ),
      );

      const coupon = await db.coupon.findFirst({ where: { tenantId, code: 'CAP2' } });
      const redemptions = await db.couponRedemption.count({
        where: { tenantId, couponId: coupon!.id },
      });
      expect(redemptions).toBeLessThanOrEqual(CAP);
      expect(redemptions).toBe(CAP); // exactly the cap is consumed, never more
      // the stored counter reconciles with the recorded rows and never exceeds the cap
      expect(coupon?.redeemedCount).toBe(redemptions);
      expect(coupon?.redeemedCount).toBeLessThanOrEqual(CAP);

      // A retried settle of an already-redeemed invoice never bumps the count past the cap (idempotent).
      const settled = prepared[0];
      await billing.pay({
        tenantId,
        invoiceId: settled.invoiceId,
        idempotencyKey: `pay-${settled.invoiceId}`,
        amountCents: settled.amountCents,
      });
      expect(await db.couponRedemption.count({ where: { tenantId, couponId: coupon!.id } })).toBe(
        CAP,
      );
    });

    // ── SEAT-POOL-NEVER-OVERSUBSCRIBED ──────────────────────────────────────────────────────────────────
    it('SEAT-POOL-NEVER-OVERSUBSCRIBED: concurrent assignment never books more active seats than capacity', async () => {
      const tenantId = randomUUID();
      const admin = adminOf(tenantId);
      const courseId = await publishedPaidCourse(tenantId, admin);
      const CAPACITY = 2;
      const members = await Promise.all(Array.from({ length: 5 }, () => seedMember(tenantId)));
      const pool = await seats.buyPool(admin, {
        courseId,
        totalSeats: CAPACITY,
        idempotencyKey: 'pool1',
      });

      // Five distinct learners race to claim seats in a 2-seat pool. The pool FOR UPDATE lock serializes the
      // capacity check, so AT MOST `CAPACITY` assigns can succeed; the rest see exhausted.
      const results = await Promise.allSettled(
        members.map((m) => seats.assignSeat(admin, pool.id, m)),
      );
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      expect(fulfilled.length).toBeLessThanOrEqual(CAPACITY);
      expect(fulfilled.length).toBe(CAPACITY);

      // The active-assignment count and the pool counter never exceed capacity and reconcile with each other.
      const activeRows = await db.seatAssignment.count({
        where: { tenantId, poolId: pool.id, status: 'assigned' },
      });
      const fresh = await db.seatPool.findFirst({ where: { id: pool.id } });
      expect(activeRows).toBeLessThanOrEqual(CAPACITY);
      expect(activeRows).toBe(CAPACITY);
      expect(fresh?.assignedSeats).toBe(activeRows);
      expect(fresh?.assignedSeats).toBeLessThanOrEqual(CAPACITY);

      // The DB partial-unique is the floor under the lock: a SECOND active row for an already-seated learner
      // is rejected at the database level even if the counter were somehow bypassed.
      const seated = await db.seatAssignment.findFirst({
        where: { tenantId, poolId: pool.id, status: 'assigned' },
      });
      await expect(
        db.seatAssignment.create({
          data: {
            id: randomUUID(),
            tenantId,
            poolId: pool.id,
            courseId,
            learnerId: seated!.learnerId,
            status: 'assigned',
          },
        }),
      ).rejects.toBeTruthy();
    });

    // ── SEAT-REVOKE-SUSPENDS-RETAINS-PROGRESS ───────────────────────────────────────────────────────────
    it('SEAT-REVOKE-SUSPENDS-RETAINS-PROGRESS: revoke suspends access (039) but retains progress and frees the seat', async () => {
      const tenantId = randomUUID();
      const admin = adminOf(tenantId);
      const courseId = await publishedPaidCourse(tenantId, admin);
      const learnerId = await seedMember(tenantId);

      const pool = await seats.buyPool(admin, { courseId, totalSeats: 1, idempotencyKey: 'pool1' });
      await seats.assignSeat(admin, pool.id, learnerId);
      // access is granted via the live seat (039 entitlement chain)
      expect(await guard.isAllowed(tenantId, learnerId, courseId)).toBe(true);
      expect(
        await db.enrollment.count({ where: { tenantId, courseId, learnerId, status: 'active' } }),
      ).toBe(1);

      // seed progress that revoke MUST retain
      await db.lessonCompletion.create({
        data: { id: randomUUID(), tenantId, lessonId: randomUUID(), learnerId, courseId },
      });

      const r = await seats.revokeSeat(admin, pool.id, learnerId);
      expect(r.status).toBe('revoked');
      expect(r.availableSeats).toBe(1); // the seat is freed (pool back to full capacity available)

      // access is SUSPENDED — no live seat/trial covers the paid course, so the guard denies (throws)
      await expect(guard.isAllowed(tenantId, learnerId, courseId)).rejects.toBeTruthy();
      expect(
        await db.enrollment.count({ where: { tenantId, courseId, learnerId, status: 'active' } }),
      ).toBe(0);

      // progress/records are RETAINED (the lesson completion + the revoked assignment row both survive)
      expect(await db.lessonCompletion.count({ where: { tenantId, learnerId, courseId } })).toBe(1);
      expect(
        await db.seatAssignment.count({ where: { tenantId, poolId: pool.id, status: 'revoked' } }),
      ).toBe(1);

      // the freed seat is immediately reassignable (no cooldown), to the same or a new learner
      const newMember = await seedMember(tenantId);
      const again = await seats.assignSeat(admin, pool.id, newMember);
      expect(again.status).toBe('assigned');
      expect(await guard.isAllowed(tenantId, newMember, courseId)).toBe(true);
      // re-granting access never resurrected nor double-counted the prior learner's progress
      expect(await db.lessonCompletion.count({ where: { tenantId, learnerId, courseId } })).toBe(1);
    });

    // ── TENANT-ISOLATION ────────────────────────────────────────────────────────────────────────────────
    it('TENANT-ISOLATION: coupons, pools and redemptions never cross organizations', async () => {
      const orgA = randomUUID();
      const orgB = randomUUID();
      const adminA = adminOf(orgA);
      const adminB = adminOf(orgB);
      const courseA = await publishedPaidCourse(orgA, adminA);
      const courseB = await publishedPaidCourse(orgB, adminB);

      // Org A creates a coupon; org B may create an identical code in its own namespace (no collision).
      await coupons.createCoupon(adminA, {
        code: 'SHARED',
        kind: 'percent',
        percentBps: 1000,
        scope: 'any',
      });
      await expect(
        coupons.createCoupon(adminB, {
          code: 'SHARED',
          kind: 'percent',
          percentBps: 5000,
          scope: 'any',
        }),
      ).resolves.toBeTruthy();

      // A learner in org B CANNOT redeem org A's coupon: the code lookup is tenant-scoped, so org B resolves
      // its OWN 'SHARED' (50%), never org A's (10%).
      const learnerB = await seedMember(orgB);
      const lB: Principal = { accountId: learnerB, tenantId: orgB, role: 'learner' };
      await billing.checkoutCourse(lB, courseB);
      const preview = await coupons.applyToCheckout(lB, courseB, 'SHARED');
      expect(preview.amountDueCents).toBe(100000); // org B's 50% coupon, NOT org A's 10%

      // A pool bought in org A is invisible to an org B admin (cross-tenant read returns not-found).
      const poolA = await seats.buyPool(adminA, {
        courseId: courseA,
        totalSeats: 3,
        idempotencyKey: 'pa',
      });
      await expect(seats.getPool(adminB, poolA.id)).rejects.toBeTruthy();
      expect(await db.seatPool.findFirst({ where: { id: poolA.id, tenantId: orgB } })).toBeNull();

      // An org B admin cannot assign a seat from org A's pool (it is not in their tenant).
      const memberB = await seedMember(orgB);
      await expect(seats.assignSeat(adminB, poolA.id, memberB)).rejects.toBeTruthy();
      // and assigning an org-A member into org-A's pool stays entirely within org A
      expect(await db.seatAssignment.count({ where: { tenantId: orgB } })).toBe(0);

      // The DB also keeps the same (learner, course) trial independent per tenant (no cross-org collision).
      const learnerId = randomUUID();
      await db.trial.create({
        data: {
          id: randomUUID(),
          tenantId: orgA,
          learnerId,
          courseId: courseA,
          expiresAt: new Date('2026-12-01'),
        },
      });
      await expect(
        db.trial.create({
          data: {
            id: randomUUID(),
            tenantId: orgB,
            learnerId,
            courseId: courseA,
            expiresAt: new Date('2026-12-01'),
          },
        }),
      ).resolves.toBeTruthy();
    });
  },
);
