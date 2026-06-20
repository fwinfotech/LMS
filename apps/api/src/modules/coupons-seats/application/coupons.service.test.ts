import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import type {
  CouponRecord,
  CouponRepository,
  CourseCategoryLookup,
  CreateCouponInput,
  InvoiceCouponPort,
  OpenInvoiceView,
} from '../domain/ports';
import { CouponsService } from './coupons.service';

const ids = { uuid: () => randomUUID() };
const audit: AuditRecordPort = { record: async () => {} };
const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock = { now: () => NOW };

class FakeCouponRepo implements CouponRepository {
  rows: CouponRecord[] = [];
  redemptions: { couponId: string; learnerId: string }[] = [];

  async create(input: CreateCouponInput): Promise<CouponRecord> {
    const row: CouponRecord = { ...input, redeemedCount: 0, active: true };
    this.rows.push(row);
    return row;
  }
  async findByCode(tenantId: string, code: string): Promise<CouponRecord | null> {
    return this.rows.find((r) => r.tenantId === tenantId && r.code === code) ?? null;
  }
  async findById(tenantId: string, id: string): Promise<CouponRecord | null> {
    return this.rows.find((r) => r.tenantId === tenantId && r.id === id) ?? null;
  }
  async list(tenantId: string, _filter: { page: number; pageSize: number }) {
    const items = this.rows.filter((r) => r.tenantId === tenantId);
    return { items, total: items.length };
  }
  async countRedemptionsForLearner(_t: string, couponId: string, learnerId: string) {
    return this.redemptions.filter((r) => r.couponId === couponId && r.learnerId === learnerId)
      .length;
  }
}

class FakeInvoicePort implements InvoiceCouponPort {
  invoice: OpenInvoiceView | null = null;
  price: number | null = 200000;
  applied: { couponId: string; discountCents: number; amountCents: number } | null = null;
  cleared = false;

  async findOpenCourseInvoice(): Promise<OpenInvoiceView | null> {
    return this.invoice;
  }
  async productPriceCents(): Promise<number | null> {
    return this.price;
  }
  async applyDiscount(
    _t: string,
    _i: string,
    couponId: string,
    discountCents: number,
    amountCents: number,
  ) {
    this.applied = { couponId, discountCents, amountCents };
  }
  async clearDiscount() {
    this.cleared = true;
  }
}

class FakeCategoryLookup implements CourseCategoryLookup {
  category: string | null = null;
  async categoryOf(): Promise<string | null> {
    return this.category;
  }
}

const make = () => {
  const coupons = new FakeCouponRepo();
  const invoices = new FakeInvoicePort();
  const categories = new FakeCategoryLookup();
  const svc = new CouponsService(
    coupons,
    invoices,
    categories,
    new PolicyService(),
    ids,
    clock,
    audit,
  );
  return { svc, coupons, invoices, categories };
};

const tenantId = randomUUID();
const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
const courseId = randomUUID();

const seedOpenInvoice = (invoices: FakeInvoicePort, couponId: string | null = null) => {
  invoices.invoice = {
    id: randomUUID(),
    tenantId,
    subscriberId: learner.accountId,
    courseId,
    status: 'open',
    currency: 'INR',
    couponId,
    discountCents: 0,
  };
};

describe('041 CouponsService', () => {
  let ctx: ReturnType<typeof make>;
  beforeEach(() => {
    ctx = make();
  });

  describe('createCoupon', () => {
    it('non-admin is refused (FR-015)', async () => {
      await expect(
        ctx.svc.createCoupon(learner, {
          code: 'X',
          kind: 'percent',
          percentBps: 1000,
          scope: 'any',
        }),
      ).rejects.toMatchObject({ code: 'COUPONS_SEATS_FORBIDDEN' });
    });
    it('rejects a duplicate code', async () => {
      await ctx.svc.createCoupon(admin, {
        code: 'SAVE',
        kind: 'percent',
        percentBps: 1000,
        scope: 'any',
      });
      await expect(
        ctx.svc.createCoupon(admin, {
          code: 'SAVE',
          kind: 'fixed',
          amountCents: 100,
          scope: 'any',
        }),
      ).rejects.toMatchObject({ code: 'COUPON_CODE_TAKEN' });
    });
    it('rejects incoherent kind/scope (percent without percentBps; both value fields; course w/o courseId)', async () => {
      await expect(
        ctx.svc.createCoupon(admin, { code: 'A', kind: 'percent', scope: 'any' }),
      ).rejects.toMatchObject({ code: 'COUPONS_SEATS_VALIDATION_FAILED' });
      await expect(
        ctx.svc.createCoupon(admin, {
          code: 'B',
          kind: 'fixed',
          amountCents: 100,
          percentBps: 10,
          scope: 'any',
        }),
      ).rejects.toMatchObject({ code: 'COUPONS_SEATS_VALIDATION_FAILED' });
      await expect(
        ctx.svc.createCoupon(admin, {
          code: 'C',
          kind: 'fixed',
          amountCents: 100,
          scope: 'course',
        }),
      ).rejects.toMatchObject({ code: 'COUPONS_SEATS_VALIDATION_FAILED' });
    });
    it('creates a valid percent coupon', async () => {
      const c = await ctx.svc.createCoupon(admin, {
        code: 'SAVE15',
        kind: 'percent',
        percentBps: 1500,
        scope: 'any',
      });
      expect(c).toMatchObject({ code: 'SAVE15', kind: 'percent', percentBps: 1500 });
    });
  });

  describe('applyToCheckout', () => {
    beforeEach(async () => {
      await ctx.svc.createCoupon(admin, {
        code: 'SAVE15',
        kind: 'percent',
        percentBps: 1500,
        scope: 'any',
      });
    });

    it('reduces the amount due from the product price (15% of 200000 = 30000 → due 170000)', async () => {
      seedOpenInvoice(ctx.invoices);
      const preview = await ctx.svc.applyToCheckout(learner, courseId, 'SAVE15');
      expect(preview).toMatchObject({
        originalCents: 200000,
        discountCents: 30000,
        amountDueCents: 170000,
        code: 'SAVE15',
      });
      expect(ctx.invoices.applied).toMatchObject({ discountCents: 30000, amountCents: 170000 });
    });

    it('replaces a prior code and recomputes from price (never compounds — no stacking)', async () => {
      await ctx.svc.createCoupon(admin, {
        code: 'HALF',
        kind: 'percent',
        percentBps: 5000,
        scope: 'any',
      });
      seedOpenInvoice(ctx.invoices, 'some-prior-coupon-id');
      const preview = await ctx.svc.applyToCheckout(learner, courseId, 'HALF');
      // recompute from price (200000), not from the previously-discounted amount
      expect(preview.discountCents).toBe(100000);
      expect(preview.amountDueCents).toBe(100000);
    });

    it('a fixed code exceeding the price clamps the amount due to zero (free)', async () => {
      await ctx.svc.createCoupon(admin, {
        code: 'FREE',
        kind: 'fixed',
        amountCents: 999999,
        scope: 'any',
      });
      seedOpenInvoice(ctx.invoices);
      const preview = await ctx.svc.applyToCheckout(learner, courseId, 'FREE');
      expect(preview.amountDueCents).toBe(0);
      expect(preview.discountCents).toBe(200000); // == price, never a credit
    });

    it('refuses an unknown/inactive code (amount unchanged)', async () => {
      seedOpenInvoice(ctx.invoices);
      await expect(ctx.svc.applyToCheckout(learner, courseId, 'NOPE')).rejects.toMatchObject({
        code: 'COUPON_NOT_FOUND',
      });
      expect(ctx.invoices.applied).toBeNull();
    });

    it('refuses an expired code', async () => {
      ctx.coupons.rows.push({
        id: randomUUID(),
        tenantId,
        code: 'OLD',
        kind: 'percent',
        percentBps: 1000,
        amountCents: null,
        currency: 'INR',
        scope: 'any',
        courseId: null,
        categoryId: null,
        expiresAt: new Date('2026-01-01'),
        maxRedemptions: null,
        maxPerLearner: null,
        redeemedCount: 0,
        active: true,
      });
      seedOpenInvoice(ctx.invoices);
      await expect(ctx.svc.applyToCheckout(learner, courseId, 'OLD')).rejects.toMatchObject({
        code: 'COUPON_EXPIRED',
        reason: 'coupon_expired',
      });
    });

    it('refuses an out-of-scope (course-scoped) code', async () => {
      await ctx.svc.createCoupon(admin, {
        code: 'OTHER',
        kind: 'percent',
        percentBps: 1000,
        scope: 'course',
        courseId: randomUUID(),
      });
      seedOpenInvoice(ctx.invoices);
      await expect(ctx.svc.applyToCheckout(learner, courseId, 'OTHER')).rejects.toMatchObject({
        reason: 'coupon_out_of_scope',
      });
    });

    it('refuses an exhausted code', async () => {
      const c = ctx.coupons.rows.find((r) => r.code === 'SAVE15')!;
      ctx.coupons.rows[ctx.coupons.rows.indexOf(c)] = { ...c, maxRedemptions: 1, redeemedCount: 1 };
      seedOpenInvoice(ctx.invoices);
      await expect(ctx.svc.applyToCheckout(learner, courseId, 'SAVE15')).rejects.toMatchObject({
        reason: 'coupon_redemption_exhausted',
      });
    });

    it('refuses when the per-learner cap is reached', async () => {
      const c = ctx.coupons.rows.find((r) => r.code === 'SAVE15')!;
      ctx.coupons.rows[ctx.coupons.rows.indexOf(c)] = { ...c, maxPerLearner: 1 };
      ctx.coupons.redemptions.push({ couponId: c.id, learnerId: learner.accountId });
      seedOpenInvoice(ctx.invoices);
      await expect(ctx.svc.applyToCheckout(learner, courseId, 'SAVE15')).rejects.toMatchObject({
        reason: 'coupon_per_learner_cap_reached',
      });
    });

    it('refuses with not-found when there is no open invoice', async () => {
      ctx.invoices.invoice = null;
      await expect(ctx.svc.applyToCheckout(learner, courseId, 'SAVE15')).rejects.toMatchObject({
        code: 'COUPONS_SEATS_NOT_FOUND',
      });
    });
  });

  describe('removeFromCheckout', () => {
    it('restores the full price', async () => {
      seedOpenInvoice(ctx.invoices, 'prior-coupon');
      const preview = await ctx.svc.removeFromCheckout(learner, courseId);
      expect(preview).toMatchObject({ couponId: null, discountCents: 0, amountDueCents: 200000 });
      expect(ctx.invoices.cleared).toBe(true);
    });
  });
});
