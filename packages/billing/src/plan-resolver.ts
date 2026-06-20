import type { PlanResolver, ResolvedPlan } from '@novaflow/permissions';

import { resolvePlanByTier } from './plan-catalog';
import type { SubscriptionService } from './subscription-service';

/**
 * 060 — bridges the billing SubscriptionService to the permissions {@link PlanResolver} port so the
 * EntitlementService derives a workspace's entitlements from its current durable Subscription node.
 * `resolve` returns the plan in force (free when no subscription); `lastRecorded` is the provider-
 * outage fallback (FR-015) — here it is the same durable node read, which IS the last recorded state.
 */
export class SubscriptionPlanResolver implements PlanResolver {
  constructor(private readonly subscriptions: SubscriptionService) {}

  async resolve(workspaceId: string): Promise<ResolvedPlan | null> {
    const view = await this.subscriptions.get(workspaceId);
    // A canceled subscription resolves to free; an active/past-due/trialing one to its tier. (Past-due
    // keeps plan access during the grace window; cancellation downgrades to free.)
    if (view.status === 'canceled' || view.status === 'free') return resolvePlanByTier('free');
    return resolvePlanByTier(view.planTier);
  }

  /** The last durably-recorded plan IS the node state (the durable source of truth), FR-015. */
  async lastRecorded(workspaceId: string): Promise<ResolvedPlan | null> {
    return this.resolve(workspaceId);
  }
}
