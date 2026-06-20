import { Injectable } from '@nestjs/common';

import type { RefundResourceReport, RevokeEntitlementPort } from '../../billing-lifecycle.ports';
import { BillingRevokeHooks } from '../../billing-revoke-hooks';

/**
 * `RevokeEntitlementPort` bound to 039 (042 → 039 — the TRIGGER 039 left for this slice). This closes the
 * documented "wired in 042" seam: billing's refund/cancel now fires 039's revoke CAPABILITY through the
 * `BillingRevokeHooks` registry (the entitlement module fills the hooks at init — no billing→entitlement
 * import, keeping the layering inverted, Art. XII). A full refund routes to `revokeForRefundedResources`
 * (full report → every refunded course revoked; partial leaves access); a subscription cancel/lapse routes
 * to `revokeSubscription`. 039 owns the read-time fail-closed liveness; this adapter only fires the trigger.
 */
@Injectable()
export class EntitlementRevokeAdapter implements RevokeEntitlementPort {
  constructor(private readonly hooks: BillingRevokeHooks) {}

  async revokeForRefund(tenantId: string, report: RefundResourceReport): Promise<void> {
    await this.hooks.refundRevoke(tenantId, {
      purchaseRef: report.purchaseRef,
      accountId: report.accountId,
      refundedCourseIds: report.refundedCourseIds,
      full: report.full,
    });
  }

  async revokeForSubscription(
    tenantId: string,
    accountId: string,
    subscriptionId: string,
    reason: 'subscription_canceled' | 'subscription_expired',
  ): Promise<void> {
    await this.hooks.subscriptionRevoke(tenantId, accountId, subscriptionId, reason);
  }
}
