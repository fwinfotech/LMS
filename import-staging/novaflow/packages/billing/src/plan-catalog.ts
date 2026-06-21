import type { Entitlements, PlanTier, ResolvedPlan } from '@novaflow/permissions';

/**
 * 060 T040 — the Plan catalog. A plan's entitlements (boolean flags + numeric limits) live here as the
 * canonical mapping from a plan tier to its grant. In production, Plan catalog NODES carry these same
 * values (data-model.md: Plans are graph nodes); this constant is the seed/source the Subscription
 * service and the EntitlementService PlanResolver read so the gate has a plan to derive entitlements
 * from. Keeping it framework-agnostic (no pg) keeps the catalog usable from any layer.
 */
export const PLAN_CATALOG: Record<PlanTier, Entitlements> = {
  free: {
    flags: {
      webhooks: false,
      connectors: false,
      marketplace: false,
      usage_metering: false,
      priority_support: false,
    },
    limits: {
      max_seats: 3,
      max_active_connectors: 0,
      max_webhook_endpoints: 0,
      monthly_metered_events: 1_000,
      marketplace_install_allowance: 0,
    },
  },
  pro: {
    flags: {
      webhooks: true,
      connectors: true,
      marketplace: true,
      usage_metering: true,
      priority_support: false,
    },
    limits: {
      max_seats: 25,
      max_active_connectors: 5,
      max_webhook_endpoints: 5,
      monthly_metered_events: 100_000,
      marketplace_install_allowance: 5,
    },
  },
  business: {
    flags: {
      webhooks: true,
      connectors: true,
      marketplace: true,
      usage_metering: true,
      priority_support: true,
    },
    limits: {
      max_seats: 200,
      max_active_connectors: 25,
      max_webhook_endpoints: 25,
      monthly_metered_events: 5_000_000,
      marketplace_install_allowance: 25,
    },
  },
  enterprise: {
    flags: {
      webhooks: true,
      connectors: true,
      marketplace: true,
      usage_metering: true,
      priority_support: true,
    },
    limits: {
      max_seats: 100_000,
      max_active_connectors: 1_000,
      max_webhook_endpoints: 1_000,
      monthly_metered_events: 1_000_000_000,
      marketplace_install_allowance: 1_000,
    },
  },
};

const TIERS: readonly string[] = ['free', 'pro', 'business', 'enterprise'];

export function isPlanTier(value: string): value is PlanTier {
  return TIERS.includes(value);
}

/** Resolve a plan tier to its full entitlement grant (defaults to free for an unknown tier). */
export function resolvePlanByTier(tier: string): ResolvedPlan {
  const t: PlanTier = isPlanTier(tier) ? tier : 'free';
  return { tier: t, entitlements: PLAN_CATALOG[t] };
}

/** Seat allotment baked into each tier (used as the default when subscribing). */
export function defaultSeatsForTier(tier: string): number {
  return resolvePlanByTier(tier).entitlements.limits.max_seats;
}
