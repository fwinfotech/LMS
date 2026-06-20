import { Inject, Injectable } from '@nestjs/common';
import {
  type AuditRecordPort,
  type Clock,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../../common/tokens';
import { PolicyService, type Principal } from '../../../auth/application/policy.service';
import {
  type BillingConfigRepository,
  type CreditNotePort,
  type PaymentRefundSummary,
  type RefundRepository,
  type RevokeEntitlementPort,
} from '../../billing-lifecycle.ports';
import {
  BILLING_CONFIG_REPOSITORY,
  CREDIT_NOTE_PORT,
  REFUND_REPOSITORY,
  REVOKE_ENTITLEMENT_PORT,
} from '../../billing-lifecycle.tokens';
import { RefundAmount } from '../domain/refund-amount';

export interface RefundResult {
  readonly refundId: string;
  readonly kind: 'full' | 'partial';
  readonly amountCents: number;
  readonly currency: string;
  readonly creditNoteRef: string | null;
  readonly remainingCents: number;
  readonly entitlementRevoked: boolean;
  readonly duplicate: boolean;
}

/**
 * Issues a refund against a settled payment (042, FR-001/002/003/004; INV-R1/R2/R3/R7). Admin-only by
 * default. Exactly-once on the `refundIntentKey` (the Idempotency-Key header) — a redelivered request
 * returns the existing refund with `duplicate: true`, no second refund/credit note. Clamps the cumulative
 * refunded total to the original charge (over-refund → `ConflictError`/409). On a FULL course refund the
 * buyer's entitlement is revoked via 039's `RevokeEntitlementPort`; a partial refund leaves access intact.
 * The 038 GST credit note is raised asynchronously off the `BillingPaymentRefunded` event the repository
 * appends in the same transaction; this service stamps the CRN ref back when available. No HTTP/SQL/Redis.
 */
@Injectable()
export class RefundService {
  constructor(
    private readonly policy: PolicyService,
    @Inject(REFUND_REPOSITORY) private readonly refunds: RefundRepository,
    @Inject(BILLING_CONFIG_REPOSITORY) private readonly configs: BillingConfigRepository,
    @Inject(CREDIT_NOTE_PORT) private readonly creditNotes: CreditNotePort,
    @Inject(REVOKE_ENTITLEMENT_PORT) private readonly revoke: RevokeEntitlementPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async refund(
    actor: Principal,
    input: {
      paymentId: string;
      refundIntentKey: string;
      amountCents?: number;
      reason?: string;
      providerRef?: string;
    },
  ): Promise<RefundResult> {
    // Admin-only by default (FR-018). A learner may not issue a refund (the self-service refund window is
    // off by default — fail-closed on money movement; see BillingConfig.selfServiceRefundEnabled).
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      const cfg = await this.configs.getOrCreate(actor.tenantId);
      if (!cfg.selfServiceRefundEnabled) {
        throw new ForbiddenError('Refunds are restricted to administrators');
      }
    }

    const payment = await this.refunds.findRefundablePayment(actor.tenantId, input.paymentId);
    if (!payment) throw new NotFoundError('Payment not found');

    // Fast-path exactly-once (INV-R1): a redelivered intent returns the existing refund WITHOUT
    // re-validating the amount or the invoice state — a full refund already flipped the invoice to
    // `refunded`, so this MUST precede the settled-state guard (else a replay would 409).
    const prior = await this.refunds.findByIntentKey(actor.tenantId, input.refundIntentKey);
    if (prior)
      return this.duplicateResult(actor.tenantId, payment.invoiceId, prior, input.paymentId);

    if (payment.paymentStatus !== 'succeeded' || payment.invoiceStatus !== 'paid') {
      throw new ConflictError('Only a settled payment can be refunded');
    }

    const summary = await this.refunds.summaryForPayment(actor.tenantId, input.paymentId);
    const amount = RefundAmount.of(input.amountCents, summary.remainingCents);

    const now = this.clock.now();
    const { refund, duplicate } = await this.refunds.create({
      tenantId: actor.tenantId,
      paymentId: payment.paymentId,
      invoiceId: payment.invoiceId,
      refundIntentKey: input.refundIntentKey,
      amountCents: amount.amountCents,
      currency: payment.currency,
      kind: amount.kind,
      reason: input.reason ?? null,
      providerRef: input.providerRef ?? null,
      actorId: actor.accountId,
      subscriberId: payment.subscriberId,
      now,
    });

    if (duplicate) {
      // Idempotent (race lost the insert): return the existing refund. No second event/audit/revoke.
      return this.duplicateResult(actor.tenantId, payment.invoiceId, refund, input.paymentId);
    }

    // Revoke entitlement only on a FULL refund of a one-course purchase (INV-R7). A partial refund — or a
    // subscription/renewal refund — leaves access intact (the subscription lifecycle owns its own revoke).
    let entitlementRevoked = false;
    if (refund.kind === 'full' && payment.invoiceKind === 'course' && payment.courseId) {
      await this.revoke.revokeForRefund(actor.tenantId, {
        purchaseRef: payment.invoiceId,
        accountId: payment.subscriberId,
        refundedCourseIds: [payment.courseId],
        full: true,
      });
      entitlementRevoked = true;
    }

    await this.audit.record({
      action: 'billing.refund.issued',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'refund',
      resourceId: refund.id,
      metadata: {
        paymentId: payment.paymentId,
        invoiceId: payment.invoiceId,
        amountCents: refund.amountCents,
        kind: refund.kind,
        entitlementRevoked,
      },
      occurredAt: now,
    });

    const after = await this.refunds.summaryForPayment(actor.tenantId, input.paymentId);
    return {
      refundId: refund.id,
      kind: refund.kind,
      amountCents: refund.amountCents,
      currency: refund.currency,
      // The credit note is async (038 worker); surface it if already issued, else null (the read route
      // and the GET …/refunds summary reflect it once the worker stamps it).
      creditNoteRef: await this.creditNotes.refForInvoice(actor.tenantId, payment.invoiceId),
      remainingCents: after.remainingCents,
      entitlementRevoked,
      duplicate: false,
    };
  }

  private async duplicateResult(
    tenantId: string,
    invoiceId: string,
    refund: {
      id: string;
      kind: 'full' | 'partial';
      amountCents: number;
      currency: string;
      creditNoteRef: string | null;
    },
    paymentId: string,
  ): Promise<RefundResult> {
    const after = await this.refunds.summaryForPayment(tenantId, paymentId);
    return {
      refundId: refund.id,
      kind: refund.kind,
      amountCents: refund.amountCents,
      currency: refund.currency,
      creditNoteRef:
        refund.creditNoteRef ?? (await this.creditNotes.refForInvoice(tenantId, invoiceId)),
      remainingCents: after.remainingCents,
      entitlementRevoked: false,
      duplicate: true,
    };
  }

  async summary(actor: Principal, paymentId: string): Promise<PaymentRefundSummary> {
    const payment = await this.refunds.findRefundablePayment(actor.tenantId, paymentId);
    if (!payment) throw new NotFoundError('Payment not found');
    // Owner (their own payment) or admin may read the refund list (contract).
    const isOwner = payment.subscriberId === actor.accountId;
    if (!isOwner && !this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Not authorized to read this payment');
    }
    return this.refunds.summaryForPayment(actor.tenantId, paymentId);
  }
}
