import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import type { IdGenerator } from '@repo/shared-kernel';

import { ID_GENERATOR } from '../../../common/tokens';
import { BillingService } from '../../billing/billing.module';
import type { InvoiceCouponPort, OpenInvoiceView, SeatBillingPort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * Bridges 041 coupon application to 029's BillingInvoice/Product (no new money state). The discount is
 * applied to `billing_invoice.amountCents` itself — the post-discount amount due — so 029's `pay`
 * (which asserts the payment amount equals `amountCents`) settles the discounted amount and 038's GST
 * finalizer (which reads `billingInvoice.amountCents` as the grand total) computes tax on the DISCOUNTED
 * base with no extra coordination and no double-discount.
 */
@Injectable()
export class InvoiceCouponAdapter implements InvoiceCouponPort {
  async findOpenCourseInvoice(
    tenantId: string,
    subscriberId: string,
    courseId: string,
  ): Promise<OpenInvoiceView | null> {
    const inv = await db().billingInvoice.findFirst({
      where: { tenantId, subscriberId, kind: 'course', courseId, status: 'open' },
    });
    if (!inv) return null;
    return {
      id: inv.id,
      tenantId: inv.tenantId,
      subscriberId: inv.subscriberId,
      courseId: inv.courseId,
      status: inv.status,
      currency: inv.currency,
      couponId: inv.couponId,
      discountCents: inv.discountCents,
    };
  }

  async productPriceCents(tenantId: string, courseId: string): Promise<number | null> {
    const product = await db().billingProduct.findUnique({
      where: { tenantId_courseId: { tenantId, courseId } },
    });
    if (!product || !product.active) return null;
    return product.priceCents;
  }

  async applyDiscount(
    tenantId: string,
    invoiceId: string,
    couponId: string,
    discountCents: number,
    amountCents: number,
  ): Promise<void> {
    await db().billingInvoice.updateMany({
      where: { id: invoiceId, tenantId, status: 'open' },
      data: { couponId, discountCents, amountCents },
    });
  }

  async clearDiscount(tenantId: string, invoiceId: string, amountCents: number): Promise<void> {
    await db().billingInvoice.updateMany({
      where: { id: invoiceId, tenantId, status: 'open' },
      data: { couponId: null, discountCents: 0, amountCents },
    });
  }
}

/**
 * Buys a seat pool by opening + settling a one-shot course invoice of `price * totalSeats` via 029's
 * exactly-once `BillingService.pay`. The invoice records the seat-block purchase; the pool references it as
 * `purchasedInvoiceId`. Settlement is exactly-once on (tenant, idempotencyKey).
 */
@Injectable()
export class SeatBillingAdapter implements SeatBillingPort {
  constructor(
    private readonly billing: BillingService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
  ) {}

  async productPriceCents(tenantId: string, courseId: string): Promise<number | null> {
    const product = await db().billingProduct.findUnique({
      where: { tenantId_courseId: { tenantId, courseId } },
    });
    if (!product || !product.active) return null;
    return product.priceCents;
  }

  async settlePoolPurchase(input: {
    tenantId: string;
    buyerId: string;
    courseId: string;
    totalSeats: number;
    priceCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{ invoiceId: string }> {
    const amountCents = input.priceCents * input.totalSeats;
    // Open a course invoice for the pool's total amount. (We write it directly rather than via
    // checkoutCourse so a single-seat course price doesn't shadow the pool total.)
    const invoice = await db().billingInvoice.create({
      data: {
        id: this.ids.uuid(),
        tenantId: input.tenantId,
        subscriberId: input.buyerId,
        kind: 'course',
        courseId: input.courseId,
        amountCents,
        currency: input.currency,
      },
    });
    await this.billing.pay({
      tenantId: input.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: input.idempotencyKey,
      amountCents,
    });
    return { invoiceId: invoice.id };
  }
}
