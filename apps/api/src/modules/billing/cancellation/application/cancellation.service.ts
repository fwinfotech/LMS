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
  type RenewalRepository,
  type RevokeEntitlementPort,
} from '../../billing-lifecycle.ports';
import {
  BILLING_CONFIG_REPOSITORY,
  RENEWAL_REPOSITORY,
  REVOKE_ENTITLEMENT_PORT,
} from '../../billing-lifecycle.tokens';
import { proration } from '../domain/proration';

export type CancelPolicy = 'end_of_period' | 'immediate';

export interface CancelResult {
  readonly subscriptionId: string;
  readonly policy: CancelPolicy;
  readonly effectiveAt: Date;
  readonly prorationCents: number;
  readonly accessEndsAt: Date;
}

/**
 * Cancels a subscription (042, FR-009/010, INV-R5). The DEFAULT is `end_of_period`: no money moves, no
 * further renewals (`cancelAtPeriodEnd`), and access runs to `currentPeriodEnd` (the lapse sweep revokes
 * then). `immediate` is an admin-only opt-in: the unused portion is prorated by the whole-calendar-day rule
 * (FR-010), the subscription is canceled now, and entitlement is revoked at the effective time. A learner
 * may cancel THEIR OWN subscription end-of-period, but may not issue/auto-trigger a refund — an `immediate`
 * (refunding) cancel by a learner is rejected unless `selfServiceRefundEnabled` (403, fail-closed). A
 * subscription already `canceled` is a 409. The actual prorated refund money + credit note are issued via
 * the same `BillingPaymentRefunded` event path as a normal refund (raised by the caller wiring); this
 * service computes the proration, flips the lifecycle, revokes access, and reports the amount.
 */
@Injectable()
export class CancellationService {
  constructor(
    private readonly policy: PolicyService,
    @Inject(RENEWAL_REPOSITORY) private readonly subs: RenewalRepository,
    @Inject(BILLING_CONFIG_REPOSITORY) private readonly configs: BillingConfigRepository,
    @Inject(REVOKE_ENTITLEMENT_PORT) private readonly revoke: RevokeEntitlementPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async cancel(
    actor: Principal,
    subscriptionId: string,
    input: { policy?: CancelPolicy; refundUnused?: boolean },
  ): Promise<CancelResult> {
    const sub = await this.subs.byId(actor.tenantId, subscriptionId);
    if (!sub) throw new NotFoundError('Subscription not found');

    const isAdmin = this.policy.canManageMembers(actor, actor.tenantId);
    const isOwner = sub.subscriberId === actor.accountId;
    if (!isAdmin && !isOwner) {
      throw new ForbiddenError('Not authorized to cancel this subscription');
    }

    // Fail-closed on a double cancel (FR-009): a fully-canceled subscription cannot be canceled again.
    if (sub.status === 'canceled') {
      throw new ConflictError('Subscription is already canceled');
    }

    const cfg = await this.configs.getOrCreate(actor.tenantId);
    const wantsImmediate = (input.policy ?? 'end_of_period') === 'immediate';
    const wantsRefund = wantsImmediate && (input.refundUnused ?? false);

    // A learner cannot issue/auto-trigger a refund (FR-009/FR-018) unless the self-service window is on.
    if (wantsRefund && !isAdmin && !cfg.selfServiceRefundEnabled) {
      throw new ForbiddenError('A refunding cancellation is restricted to administrators');
    }

    const now = this.clock.now();

    if (!wantsImmediate) {
      // End-of-period: no money, no revoke now; access runs to currentPeriodEnd, the lapse sweep revokes.
      await this.subs.cancel({
        tenantId: actor.tenantId,
        subscriptionId,
        atPeriodEnd: true,
        now,
      });
      await this.audit.record({
        action: 'billing.subscription.canceled',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'billing_subscription',
        resourceId: subscriptionId,
        metadata: { policy: 'end_of_period', accessEndsAt: sub.currentPeriodEnd.toISOString() },
        occurredAt: now,
      });
      return {
        subscriptionId,
        policy: 'end_of_period',
        effectiveAt: sub.currentPeriodEnd,
        prorationCents: 0,
        accessEndsAt: sub.currentPeriodEnd,
      };
    }

    // Immediate: compute proration (if a refund was requested), cancel now, revoke now.
    const prorationCents = wantsRefund
      ? proration({
          periodChargeCents: sub.priceCents,
          periodStart: sub.currentPeriodStart,
          periodEnd: sub.currentPeriodEnd,
          cancelAt: now,
          cancelDayConsumed: cfg.cancelDayConsumed,
        })
      : 0;

    await this.subs.cancel({ tenantId: actor.tenantId, subscriptionId, atPeriodEnd: false, now });
    await this.revoke.revokeForSubscription(
      actor.tenantId,
      sub.subscriberId,
      subscriptionId,
      'subscription_canceled',
    );
    await this.audit.record({
      action: 'billing.subscription.canceled',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'billing_subscription',
      resourceId: subscriptionId,
      metadata: { policy: 'immediate', prorationCents, accessEndsAt: now.toISOString() },
      occurredAt: now,
    });
    return {
      subscriptionId,
      policy: 'immediate',
      effectiveAt: now,
      prorationCents,
      accessEndsAt: now,
    };
  }
}
