import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  CouponKind,
  CouponRecord,
  CouponRepository,
  CouponScope,
  CreateCouponInput,
} from '../domain/ports';

const db = () => getClient('primary');

interface CouponRow {
  id: string;
  tenantId: string;
  code: string;
  kind: string;
  percentBps: number | null;
  amountCents: number | null;
  currency: string;
  scope: string;
  courseId: string | null;
  categoryId: string | null;
  expiresAt: Date | null;
  maxRedemptions: number | null;
  maxPerLearner: number | null;
  redeemedCount: number;
  active: boolean;
}

const toRecord = (r: CouponRow): CouponRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  code: r.code,
  kind: r.kind as CouponKind,
  percentBps: r.percentBps,
  amountCents: r.amountCents,
  currency: r.currency,
  scope: r.scope as CouponScope,
  courseId: r.courseId,
  categoryId: r.categoryId,
  expiresAt: r.expiresAt,
  maxRedemptions: r.maxRedemptions,
  maxPerLearner: r.maxPerLearner,
  redeemedCount: r.redeemedCount,
  active: r.active,
});

/** Prisma coupon repository (041). Tenant-filtered + soft-delete aware. */
@Injectable()
export class PrismaCouponRepository implements CouponRepository {
  async create(input: CreateCouponInput): Promise<CouponRecord> {
    const row = await db().coupon.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        code: input.code,
        kind: input.kind,
        percentBps: input.percentBps,
        amountCents: input.amountCents,
        currency: input.currency,
        scope: input.scope,
        courseId: input.courseId,
        categoryId: input.categoryId,
        expiresAt: input.expiresAt,
        maxRedemptions: input.maxRedemptions,
        maxPerLearner: input.maxPerLearner,
      },
    });
    return toRecord(row as CouponRow);
  }

  async findByCode(tenantId: string, code: string): Promise<CouponRecord | null> {
    const row = await db().coupon.findFirst({ where: { tenantId, code, deletedAt: null } });
    return row ? toRecord(row as CouponRow) : null;
  }

  async findById(tenantId: string, id: string): Promise<CouponRecord | null> {
    const row = await db().coupon.findFirst({ where: { id, tenantId, deletedAt: null } });
    return row ? toRecord(row as CouponRow) : null;
  }

  async list(
    tenantId: string,
    filter: { active?: boolean; scope?: CouponScope; page: number; pageSize: number },
  ): Promise<{ items: CouponRecord[]; total: number }> {
    const where: Prisma.CouponWhereInput = {
      tenantId,
      deletedAt: null,
      ...(filter.active !== undefined ? { active: filter.active } : {}),
      ...(filter.scope !== undefined ? { scope: filter.scope } : {}),
    };
    const [rows, total] = await Promise.all([
      db().coupon.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
      }),
      db().coupon.count({ where }),
    ]);
    return { items: rows.map((r) => toRecord(r as CouponRow)), total };
  }

  async countRedemptionsForLearner(
    tenantId: string,
    couponId: string,
    learnerId: string,
  ): Promise<number> {
    return db().couponRedemption.count({ where: { tenantId, couponId, learnerId } });
  }
}

/** A coupon as the redemption path reads it (only the cap-relevant fields). */
interface CouponCapRow {
  id: string;
  redeemed_count: number;
  max_redemptions: number | null;
  max_per_learner: number | null;
}

/**
 * Records a coupon redemption EXACTLY ONCE per settled invoice inside the caller's settlement transaction
 * (041, INV-CAP/INV-ONE-COUPON). Hooked into 029's `BillingService.pay`. Under a `FOR UPDATE` lock on the
 * coupon row it re-checks the total + per-learner caps (so concurrent last-slot settlements cannot both
 * succeed), writes the single `CouponRedemption` (unique on (tenant, invoiceId)), bumps `redeemedCount`,
 * and appends `CouponRedeemed`. If the caps are already reached the discount stands but NO redemption is
 * counted beyond the cap — the redemption simply does not exceed it (returns false).
 */
@Injectable()
export class CouponRedemptionRecorder {
  /**
   * Called from inside 029's settlement tx. `tx` is the Prisma transaction client. Returns true when a
   * redemption was recorded (or already existed for this invoice — idempotent), false when the cap blocks it.
   */
  async redeemUnderLock(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      couponId: string;
      learnerId: string;
      invoiceId: string;
      discountCents: number;
      now: Date;
    },
  ): Promise<boolean> {
    // Idempotent: a redemption already recorded for this invoice (a retried settle) is a no-op success.
    const existing = await tx.couponRedemption.findFirst({
      where: { tenantId: input.tenantId, invoiceId: input.invoiceId },
    });
    if (existing) return true;

    // Lock the coupon row so the cap re-check + counter bump is atomic against concurrent settlements.
    const locked = await tx.$queryRaw<CouponCapRow[]>(Prisma.sql`
      SELECT id, redeemed_count, max_redemptions, max_per_learner
      FROM coupon
      WHERE id = ${input.couponId}::uuid AND tenant_id = ${input.tenantId}::uuid
      FOR UPDATE
    `);
    const coupon = locked[0];
    if (!coupon) return false;

    if (coupon.max_redemptions !== null && coupon.redeemed_count >= coupon.max_redemptions) {
      return false; // total cap reached — do not over-redeem
    }
    if (coupon.max_per_learner !== null) {
      const learnerCount = await tx.couponRedemption.count({
        where: { tenantId: input.tenantId, couponId: input.couponId, learnerId: input.learnerId },
      });
      if (learnerCount >= coupon.max_per_learner) return false; // per-learner cap reached
    }

    await tx.couponRedemption.create({
      data: {
        tenantId: input.tenantId,
        couponId: input.couponId,
        learnerId: input.learnerId,
        invoiceId: input.invoiceId,
        discountCents: input.discountCents,
        redeemedAt: input.now,
      },
    });
    await tx.coupon.update({
      where: { id: input.couponId },
      data: { redeemedCount: { increment: 1 } },
    });
    await appendToOutbox(
      tx,
      {
        name: 'CouponRedeemed',
        occurredAt: input.now,
        tenantId: input.tenantId,
        payload: {
          couponId: input.couponId,
          learnerId: input.learnerId,
          invoiceId: input.invoiceId,
          discountCents: input.discountCents,
        },
      },
      { aggregateType: 'Coupon', aggregateId: input.couponId, tenantId: input.tenantId },
    );
    return true;
  }
}
