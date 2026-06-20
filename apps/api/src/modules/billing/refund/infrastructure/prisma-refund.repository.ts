import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  CreateRefundInput,
  CreateRefundResult,
  PaymentRefundSummary,
  RefundablePayment,
  RefundRecord,
  RefundRepository,
} from '../../billing-lifecycle.ports';
import type { RefundKind } from '../domain/refund-amount';

const db = () => getClient('primary');

interface RefundRow {
  id: string;
  tenantId: string;
  paymentId: string;
  invoiceId: string;
  refundIntentKey: string;
  amountCents: number;
  currency: string;
  kind: string;
  reason: string | null;
  creditNoteRef: string | null;
  providerRef: string | null;
  actorId: string;
  createdAt: Date;
}

const toRecord = (r: RefundRow): RefundRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  paymentId: r.paymentId,
  invoiceId: r.invoiceId,
  refundIntentKey: r.refundIntentKey,
  amountCents: r.amountCents,
  currency: r.currency,
  kind: r.kind as RefundKind,
  reason: r.reason,
  creditNoteRef: r.creditNoteRef,
  providerRef: r.providerRef,
  actorId: r.actorId,
  createdAt: r.createdAt,
});

/**
 * The refund money ledger (042, INV-R1/R8). `create` writes the refund, flips the invoice to `refunded`
 * (full refund only) and appends `BillingPaymentRefunded` — the event 038's worker subscriber consumes to
 * raise the GST credit note reversing the original tax — all in ONE transaction. A P2002 on
 * `(tenantId, refundIntentKey)` returns the existing refund flagged `duplicate` (exactly-once). Every read
 * filters by `tenantId` (tenant isolation). The GST credit note is NOT built here — 038 owns it; this repo
 * only emits the event the GST slice already consumes (no double-build).
 */
@Injectable()
export class PrismaRefundRepository implements RefundRepository {
  async findRefundablePayment(
    tenantId: string,
    paymentId: string,
  ): Promise<RefundablePayment | null> {
    const payment = await db().billingPayment.findFirst({
      where: { id: paymentId, tenantId },
      include: { invoice: true },
    });
    if (!payment) return null;
    return {
      paymentId: payment.id,
      invoiceId: payment.invoiceId,
      subscriberId: payment.invoice.subscriberId,
      amountCents: payment.amountCents,
      currency: payment.currency,
      invoiceStatus: payment.invoice.status,
      invoiceKind: payment.invoice.kind,
      courseId: payment.invoice.courseId,
      paymentStatus: payment.status,
    };
  }

  async findByIntentKey(tenantId: string, refundIntentKey: string): Promise<RefundRecord | null> {
    const row = await db().refund.findUnique({
      where: { tenantId_refundIntentKey: { tenantId, refundIntentKey } },
    });
    return row ? toRecord(row) : null;
  }

  async create(input: CreateRefundInput): Promise<CreateRefundResult> {
    try {
      const refund = await db().$transaction(async (tx) => {
        const created = await tx.refund.create({
          data: {
            tenantId: input.tenantId,
            paymentId: input.paymentId,
            invoiceId: input.invoiceId,
            refundIntentKey: input.refundIntentKey,
            amountCents: input.amountCents,
            currency: input.currency,
            kind: input.kind,
            reason: input.reason,
            providerRef: input.providerRef,
            actorId: input.actorId,
            createdAt: input.now,
          },
        });
        // A full refund retires the invoice; a partial refund leaves it `paid` (further partials allowed).
        if (input.kind === 'full') {
          await tx.billingInvoice.updateMany({
            where: { id: input.invoiceId, tenantId: input.tenantId, status: 'paid' },
            data: { status: 'refunded' },
          });
        }
        // 042 → 038: announce the refund so the GST credit-note finalizer (single subscriber) reverses the
        // original invoice's tax. The credit note is built by 038's worker, never here (no double-build).
        await appendToOutbox(
          tx,
          {
            name: 'BillingPaymentRefunded',
            occurredAt: input.now,
            tenantId: input.tenantId,
            payload: {
              billingInvoiceId: input.invoiceId,
              tenantId: input.tenantId,
              refundId: created.id,
              amountCents: input.amountCents,
            },
          },
          {
            aggregateType: 'BillingInvoice',
            aggregateId: input.invoiceId,
            tenantId: input.tenantId,
          },
        );
        return created;
      });
      return { refund: toRecord(refund), duplicate: false };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await db().refund.findUnique({
          where: {
            tenantId_refundIntentKey: {
              tenantId: input.tenantId,
              refundIntentKey: input.refundIntentKey,
            },
          },
        });
        return { refund: toRecord(existing!), duplicate: true };
      }
      throw e;
    }
  }

  async summaryForPayment(tenantId: string, paymentId: string): Promise<PaymentRefundSummary> {
    const payment = await db().billingPayment.findFirst({ where: { id: paymentId, tenantId } });
    const refunds = await db().refund.findMany({
      where: { tenantId, paymentId },
      orderBy: { createdAt: 'asc' },
    });
    const originalCents = payment?.amountCents ?? 0;
    const refundedCents = refunds.reduce((s, r) => s + r.amountCents, 0);
    return {
      originalCents,
      refundedCents,
      remainingCents: originalCents - refundedCents,
      refunds: refunds.map(toRecord),
    };
  }

  async stampCreditNoteRef(
    tenantId: string,
    refundId: string,
    creditNoteRef: string,
  ): Promise<void> {
    // Only stamps when not already set — the append-only trigger permits this one-time write.
    await db().refund.updateMany({
      where: { id: refundId, tenantId, creditNoteRef: null },
      data: { creditNoteRef },
    });
  }
}
