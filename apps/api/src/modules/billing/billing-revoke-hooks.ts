import { Injectable } from '@nestjs/common';

/** A settled refund's resources for the revoke trigger (mirrors 039's RefundReport shape). */
export interface RefundRevokeReport {
  readonly purchaseRef: string;
  readonly accountId: string;
  readonly refundedCourseIds: readonly string[];
  readonly full: boolean;
}

type RevokeReason = 'subscription_canceled' | 'subscription_expired';

/**
 * Hook seam (042 → 039) so billing's refund/cancel/lapse paths can fire 039's revoke CAPABILITY WITHOUT
 * billing importing the entitlement module (which would invert the layering — entitlement already imports
 * billing). This is the TRIGGER half of the seam 039 documented as "wired in 042": 039 built
 * `revokeForRefundedResources` / `revokeSubscription` but left them WITHOUT a billing caller. The
 * `EntitlementModule` registers the two revoke functions here at `onModuleInit`; until then they are
 * no-ops. Mirrors the `BillingGrantHooks` indirection. The 042 `EntitlementRevokeAdapter` (bound to
 * `REVOKE_ENTITLEMENT_PORT`) calls these hooks; the refund/cancel/dunning use cases depend only on the port.
 *
 * Lives in its OWN file (not `billing.module.ts`) so the `EntitlementRevokeAdapter` — itself a billing
 * provider — can import it without a circular `provider → module → provider` import (which leaves the class
 * undefined at injection time).
 */
@Injectable()
export class BillingRevokeHooks {
  private onRefund: ((tenantId: string, report: RefundRevokeReport) => Promise<void>) | null = null;
  private onSubscriptionRevoke:
    | ((
        tenantId: string,
        accountId: string,
        subscriptionId: string,
        reason: RevokeReason,
      ) => Promise<void>)
    | null = null;

  registerRefundHook(fn: (tenantId: string, report: RefundRevokeReport) => Promise<void>): void {
    this.onRefund = fn;
  }
  registerSubscriptionRevokeHook(
    fn: (
      tenantId: string,
      accountId: string,
      subscriptionId: string,
      reason: RevokeReason,
    ) => Promise<void>,
  ): void {
    this.onSubscriptionRevoke = fn;
  }

  async refundRevoke(tenantId: string, report: RefundRevokeReport): Promise<void> {
    if (this.onRefund) await this.onRefund(tenantId, report);
  }
  async subscriptionRevoke(
    tenantId: string,
    accountId: string,
    subscriptionId: string,
    reason: RevokeReason,
  ): Promise<void> {
    if (this.onSubscriptionRevoke)
      await this.onSubscriptionRevoke(tenantId, accountId, subscriptionId, reason);
  }
}
