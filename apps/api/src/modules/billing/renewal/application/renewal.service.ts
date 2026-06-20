import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort } from '@repo/shared-kernel';

import { AUDIT_RECORD } from '../../../../common/tokens';
import { type DueSubscription, type RenewalRepository } from '../../billing-lifecycle.ports';
import { RENEWAL_REPOSITORY } from '../../billing-lifecycle.tokens';

/** The settlement rail (029's BillingService.pay) the renewal/dunning paths reuse. */
export interface SettlementRail {
  pay(input: {
    tenantId: string;
    invoiceId: string;
    idempotencyKey: string;
    amountCents: number;
    providerRef?: string;
  }): Promise<{ paymentId: string; duplicate: boolean; invoiceStatus: string }>;
}

export const SETTLEMENT_RAIL = Symbol('SETTLEMENT_RAIL');

/** Outcome of renewing a single subscription. */
export interface RenewOutcome {
  readonly subscriptionId: string;
  readonly outcome: 'renewed' | 'already_renewed' | 'failed' | 'skipped';
  readonly invoiceId?: string;
  readonly newPeriodEnd?: Date;
}

/**
 * Renews active subscriptions as their period nears its end (042, FR-005, INV-R4). For each due
 * subscription it raises a `kind='renewal'` invoice for the NEXT period (at-most-once on the unique
 * `(subscription, periodIndex)` key), settles it via 029's exactly-once `pay` rail keyed on
 * `(subscriptionId:renew:nextPeriodIndex)`, and on success extends the subscription by one period
 * exactly once. A re-run finds the invoice already raised and the period already advanced — billing and
 * extension are at-most-once per period regardless of how many times the tick runs. A subscription marked
 * `cancelAtPeriodEnd` is NOT renewed (it lapses at period end). Settlement failure leaves the renewal for
 * the dunning path (the caller records the failure); no extension happens. Clock supplied by the caller.
 */
@Injectable()
export class RenewalService {
  constructor(
    @Inject(RENEWAL_REPOSITORY) private readonly repo: RenewalRepository,
    @Inject(SETTLEMENT_RAIL) private readonly rail: SettlementRail,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  /** Sweep all subscriptions due for renewal and renew each (idempotent). Returns per-sub outcomes. */
  async sweepDue(now: Date, leadDays: number, limit = 100): Promise<RenewOutcome[]> {
    const due = await this.repo.claimDueForRenewal(now, leadDays, limit);
    const outcomes: RenewOutcome[] = [];
    for (const sub of due) {
      outcomes.push(await this.renewOne(sub, now));
    }
    return outcomes;
  }

  /** Renew one subscription (at-most-once). Exposed for the worker tick + tests. */
  async renewOne(sub: DueSubscription, now: Date): Promise<RenewOutcome> {
    if (sub.cancelAtPeriodEnd) {
      return { subscriptionId: sub.id, outcome: 'skipped' };
    }
    const nextPeriodIndex = sub.periodIndex + 1;

    const { invoiceId } = await this.repo.raiseRenewalInvoice({
      tenantId: sub.tenantId,
      subscription: sub,
      nextPeriodIndex,
      now,
    });

    // Exactly-once settlement keyed on the renewal period — a redelivered tick reuses the same key.
    const settle = await this.rail.pay({
      tenantId: sub.tenantId,
      invoiceId,
      idempotencyKey: `renew:${sub.id}:${nextPeriodIndex}`,
      amountCents: sub.priceCents,
    });

    if (settle.invoiceStatus !== 'paid') {
      return { subscriptionId: sub.id, outcome: 'failed', invoiceId };
    }

    const newPeriodStart = sub.currentPeriodEnd;
    const newPeriodEnd = new Date(
      sub.currentPeriodEnd.getTime() + sub.intervalDays * 24 * 60 * 60 * 1000,
    );
    const extended = await this.repo.extendPeriod({
      tenantId: sub.tenantId,
      subscriptionId: sub.id,
      fromPeriodIndex: sub.periodIndex, // at-most-once: only advances from the seen index
      newPeriodStart,
      newPeriodEnd,
      now,
    });

    if (!extended) {
      // Already advanced by a concurrent/replayed tick — billing + extension stay at-most-once (INV-R4).
      return { subscriptionId: sub.id, outcome: 'already_renewed', invoiceId };
    }

    await this.audit.record({
      action: 'billing.subscription.renewed',
      tenantId: sub.tenantId,
      resource: 'billing_subscription',
      resourceId: sub.id,
      metadata: {
        invoiceId,
        periodIndex: nextPeriodIndex,
        newPeriodEnd: newPeriodEnd.toISOString(),
      },
      occurredAt: now,
    });
    return { subscriptionId: sub.id, outcome: 'renewed', invoiceId, newPeriodEnd };
  }
}
