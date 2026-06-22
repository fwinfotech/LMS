import { EntitlementDeniedError, LimitReachedError } from '@repo/novaflow-shared-kernel';

import type { EntitlementGate } from './policy';

/**
 * 060 T016 — the entitlement engine (US2; FR-009/010/011/015; Art. III, Art. X).
 *
 * A plan grants ENTITLEMENTS: boolean feature flags (on/off) + numeric limits (a ceiling compared
 * against live consumption). A workspace's EFFECTIVE entitlements are derived from its current
 * `Subscription` node's plan — or the FREE plan when there is no active subscription (FR-006/009).
 *
 * Numeric-limit checks compare the plan limit to a CONSUMPTION COUNT that is a live workspace-scoped
 * aggregate over the graph (FR-011: "NovaQL aggregates"). The aggregate itself is injected as the
 * {@link ConsumptionCounter} port so this domain service stays pure (Art. X) — the composition root
 * wires the concrete NovaQL/Postgres counter. On a provider outage the resolver falls back to the last
 * durably-recorded plan and NEVER silently grants unpaid access (FR-015).
 */

/** A boolean feature flag key (paid-only feature on/off). */
export type EntitlementFlag =
  | 'webhooks'
  | 'connectors'
  | 'marketplace'
  | 'usage_metering'
  | 'priority_support';

/** A numeric-limit key (a ceiling compared against live consumption). */
export type EntitlementLimit =
  | 'max_seats'
  | 'max_active_connectors'
  | 'max_webhook_endpoints'
  | 'monthly_metered_events'
  | 'marketplace_install_allowance';

/** A plan's entitlement grant: which flags are on + each numeric ceiling. */
export interface Entitlements {
  flags: Record<EntitlementFlag, boolean>;
  limits: Record<EntitlementLimit, number>;
}

/** A plan tier identifier (matches the Plan catalog node's `tier` property). */
export type PlanTier = 'free' | 'pro' | 'business' | 'enterprise';

/** A resolved plan: its tier + its entitlement grant. */
export interface ResolvedPlan {
  tier: PlanTier;
  entitlements: Entitlements;
}

/**
 * The FREE plan — the implicit default for any workspace without an active subscription (FR-006).
 * Deliberately conservative: paid-only features are off, limits are small.
 */
export const FREE_PLAN: ResolvedPlan = {
  tier: 'free',
  entitlements: {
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
      monthly_metered_events: 1000,
      marketplace_install_allowance: 0,
    },
  },
};

/**
 * Resolves the plan currently in force for a workspace. Returns null when there is no active
 * subscription (the caller falls back to {@link FREE_PLAN}). Throws only on a true provider/store
 * OUTAGE — never to be confused with "no subscription".
 */
export interface PlanResolver {
  resolve(workspaceId: string): Promise<ResolvedPlan | null>;
  /** The last durably-recorded plan for the workspace (provider-outage fallback, FR-015). */
  lastRecorded(workspaceId: string): Promise<ResolvedPlan | null>;
}

/**
 * Counts current consumption of a limited resource for a workspace as a live aggregate (FR-011). The
 * concrete adapter runs a NovaQL count over workspace-scoped nodes (e.g. live `Connector` nodes).
 */
export interface ConsumptionCounter {
  count(workspaceId: string, limit: EntitlementLimit): Promise<number>;
}

export interface EntitlementCheckResult {
  allowed: boolean;
  /** For a numeric limit: the plan ceiling + current consumption (reported in the denial). */
  limit?: number;
  current?: number;
}

export class EntitlementService {
  constructor(
    private readonly plans: PlanResolver,
    private readonly consumption: ConsumptionCounter,
  ) {}

  /**
   * Resolve a workspace's effective entitlements. Free plan when no active subscription; on a provider
   * outage, the last durably-recorded plan (never an upgrade, never a silent grant — FR-015).
   */
  async resolve(workspaceId: string): Promise<ResolvedPlan> {
    try {
      const plan = await this.plans.resolve(workspaceId);
      return plan ?? FREE_PLAN;
    } catch {
      // Provider/store outage: fall back to the last durably-recorded plan, else free. We never
      // upgrade or grant unpaid access on an outage.
      const last = await this.plans.lastRecorded(workspaceId).catch(() => null);
      return last ?? FREE_PLAN;
    }
  }

  /** True when the plan grants the boolean feature flag. */
  async hasFlag(workspaceId: string, flag: EntitlementFlag): Promise<boolean> {
    const plan = await this.resolve(workspaceId);
    return plan.entitlements.flags[flag] === true;
  }

  /**
   * Check a numeric limit against live consumption. `additional` is the number of new resources the
   * caller is about to create (default 1). Allowed when current + additional <= limit.
   */
  async checkLimit(
    workspaceId: string,
    limit: EntitlementLimit,
    additional = 1,
  ): Promise<EntitlementCheckResult> {
    const plan = await this.resolve(workspaceId);
    const ceiling = plan.entitlements.limits[limit];
    const current = await this.consumption.count(workspaceId, limit);
    return { allowed: current + additional <= ceiling, limit: ceiling, current };
  }

  /**
   * Build the {@link EntitlementGate} for a boolean flag, to pass to `PolicyService.assertCan(...,
   * { entitlement })` so the ONE seam enforces role AND entitlement (FR-010, SC-003).
   */
  async flagGate(workspaceId: string, flag: EntitlementFlag): Promise<EntitlementGate> {
    return { granted: await this.hasFlag(workspaceId, flag), kind: 'flag', key: flag };
  }

  /** Build the {@link EntitlementGate} for a numeric limit (carries current-vs-limit counts). */
  async limitGate(
    workspaceId: string,
    limit: EntitlementLimit,
    additional = 1,
  ): Promise<EntitlementGate> {
    const r = await this.checkLimit(workspaceId, limit, additional);
    return { granted: r.allowed, kind: 'limit', key: limit, limit: r.limit, current: r.current };
  }

  /**
   * Assert a boolean entitlement flag is granted, else throw {@link EntitlementDeniedError} (a denial
   * reason DISTINCT from a role FORBIDDEN, SC-003).
   */
  async assertFlag(workspaceId: string, flag: EntitlementFlag): Promise<void> {
    if (!(await this.hasFlag(workspaceId, flag))) {
      throw new EntitlementDeniedError(`Your plan does not include '${flag}'`, { entitlement: flag });
    }
  }

  /**
   * Assert a numeric limit is not exhausted, else throw {@link LimitReachedError} with current-vs-limit
   * counts (SC-003/FR-012).
   */
  async assertLimit(workspaceId: string, limit: EntitlementLimit, additional = 1): Promise<void> {
    const result = await this.checkLimit(workspaceId, limit, additional);
    if (!result.allowed) {
      throw new LimitReachedError(`Plan limit reached for '${limit}'`, {
        entitlement: limit,
        limit: result.limit,
        current: result.current,
      });
    }
  }
}
