import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  CouponCatalogDto,
  CouponRedemptionDto,
  CouponRedemptionListDto,
} from './dto/usage-views.dto.js';
import { MeteringEvents } from './metering-events.js';

/**
 * Feature 040 (T011) — the non-request-scoped coupon discount resolver. The InvoiceIssuer (a
 * singleton called from the webhook/sweeper OUTSIDE any HTTP request) calls this in-tx to price a
 * coupon discount onto an invoice, scoping by an explicit organizationId via the caller's tx (the
 * InvoiceIssuer / GstInvoicingService precedent). KEPT SEPARATE from the REQUEST-scoped
 * CouponsService below so the issuer never depends on a request-scoped provider (which would make
 * the issuer request-scoped and break the sweeper/webhook). Per-currency; FX is OUT.
 */
@Injectable()
export class CouponDiscountResolver {
  async resolveActiveDiscount(
    tx: Prisma.TransactionClient,
    params: { organizationId: string; currency: string; subtotalMinor: number },
  ): Promise<{ code: string; discountMinor: number } | null> {
    const { organizationId, currency, subtotalMinor } = params;
    if (subtotalMinor <= 0) return null;
    const now = new Date();
    const redemptions = await tx.vmCouponRedemption.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      include: { coupon: true },
    });
    for (const r of redemptions) {
      const c = r.coupon;
      if (!c.isActive) continue;
      if (c.validFrom.getTime() > now.getTime()) continue;
      if (c.validUntil !== null && c.validUntil.getTime() < now.getTime()) continue;
      let discountMinor: number;
      if (c.discountType === 'PERCENT') {
        const pct = Math.min(100, Math.max(0, c.discountValue));
        discountMinor = Math.round((subtotalMinor * pct) / 100);
      } else {
        // FIXED — currency-bound. A coupon in a different currency does not apply (FX is OUT).
        if (c.currency !== null && c.currency !== currency) continue;
        discountMinor = c.discountValue;
      }
      discountMinor = Math.min(discountMinor, subtotalMinor);
      if (discountMinor <= 0) continue;
      return { code: c.code, discountMinor };
    }
    return null;
  }
}

/**
 * Feature 040 (T011) — the CouponsService: the coupon catalog read + idempotent redeem (FR-007).
 * REQUEST-scoped for the org reads (the tenant client scopes CouponRedemption — a foreign org's
 * redemption is invisible); the redeem WRITE runs in a raw transaction (the credit-notes
 * precedent). A double-redeem of the same coupon by the same org is refused by the
 * @@unique([organizationId, couponId]) → P2002 → 409 (SC-004). Money is minor units.
 */
@Injectable()
export class CouponsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  /** GET — the ACTIVE platform coupon catalog (the same for every org). */
  async getCatalog(): Promise<CouponCatalogDto> {
    const now = new Date();
    const coupons = await this.prisma.vmCoupon.findMany({
      where: {
        isActive: true,
        validFrom: { lte: now },
        OR: [{ validUntil: null }, { validUntil: { gte: now } }],
      },
      orderBy: { code: 'asc' },
    });
    return {
      items: coupons.map((c) => ({
        code: c.code,
        description: c.description,
        discountType: c.discountType,
        discountValue: c.discountValue,
        currency: c.currency,
      })),
    };
  }

  /** GET — this org's coupon redemptions (newest first; tenant-scoped → foreign invisible). */
  async listRedemptions(): Promise<CouponRedemptionListDto> {
    const rows = await this.tenantPrisma.tenant.vmCouponRedemption.findMany({
      where: { organizationId: this.tenantPrisma.organizationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      items: rows.map(
        (r): CouponRedemptionDto => ({
          id: r.id,
          code: r.code,
          redeemedAt: r.createdAt.toISOString(),
        }),
      ),
    };
  }

  /**
   * POST — redeem a coupon for this org (idempotent per org). A double-redeem → 409. An
   * unknown/inactive/expired coupon → 404/422.
   */
  async redeem(code: string, actorAccountId: string): Promise<CouponRedemptionDto> {
    const orgId = this.tenantPrisma.organizationId;
    const normalized = code.trim().toUpperCase();
    const now = new Date();
    const coupon = await this.prisma.vmCoupon.findUnique({ where: { code: normalized } });
    if (coupon === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Coupon not found');
    }
    if (
      !coupon.isActive ||
      coupon.validFrom.getTime() > now.getTime() ||
      (coupon.validUntil !== null && coupon.validUntil.getTime() < now.getTime())
    ) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'COUPON_INACTIVE',
        'Coupon is not currently redeemable',
      );
    }

    const cid = newCorrelationId();
    try {
      const redemption = await this.prisma.$transaction(async (tx) => {
        const row = await tx.vmCouponRedemption.create({
          data: {
            organizationId: orgId,
            couponId: coupon.id,
            code: coupon.code,
            redeemedByAccountId: actorAccountId,
            correlationId: cid,
          },
        });
        // Advisory platform counter (the per-org @@unique is the real guard).
        await tx.vmCoupon.update({
          where: { id: coupon.id },
          data: { redeemedCount: { increment: 1 } },
        });
        await this.audit.record(
          MeteringEvents.couponRedeemed({
            organizationId: orgId,
            actorAccountId,
            correlationId: cid,
            redemptionId: row.id,
            code: coupon.code,
          }),
          tx,
        );
        return row;
      });
      return {
        id: redemption.id,
        code: redemption.code,
        redeemedAt: redemption.createdAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // A coupon redeemed twice by the same org → 409 (SC-004).
        throw new AppException(
          HttpStatus.CONFLICT,
          'COUPON_ALREADY_REDEEMED',
          'Coupon already redeemed by this organization',
        );
      }
      throw error;
    }
  }
}
