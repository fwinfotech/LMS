import { EntitlementDeniedError, ForbiddenError, LimitReachedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import {
  type ConsumptionCounter,
  EntitlementService,
  FREE_PLAN,
  type PlanResolver,
  type ResolvedPlan,
} from './entitlement-service';
import { PolicyService, type Principal } from './policy';

/**
 * INVARIANT: entitlement-gate / no-bypass (060 SC-003, Art. III; FR-010).
 *
 * There is NO plan-gated path that grants a paid-only feature or exceeds a numeric limit when the plan
 * forbids it: every gated action runs through the ONE seam `PolicyService.assertCan(..., { entitlement
 * })`, which succeeds only when BOTH role AND entitlement permit it. The entitlement denial reason is
 * DISTINCT from a role denial (ENTITLEMENT_DENIED / LIMIT_REACHED vs FORBIDDEN).
 */
describe('INVARIANT entitlement-gate / no-bypass (SC-003)', () => {
  const policy = new PolicyService();
  const owner: Principal = { accountId: 'a', workspaceId: 'ws', role: 'org_owner' };
  const member: Principal = { accountId: 'b', workspaceId: 'ws', role: 'member' };

  const FREE_RESOLVER: PlanResolver = {
    async resolve(): Promise<ResolvedPlan | null> {
      return FREE_PLAN;
    },
    async lastRecorded(): Promise<ResolvedPlan | null> {
      return FREE_PLAN;
    },
  };
  const noConsumption: ConsumptionCounter = { async count() { return 0; } };

  it('role permits but plan forbids a flag → ENTITLEMENT_DENIED (distinct from role FORBIDDEN)', async () => {
    const ent = new EntitlementService(FREE_RESOLVER, noConsumption);
    const gate = await ent.flagGate('ws', 'webhooks'); // free plan: webhooks off
    // The owner's ROLE permits billing:manage, but the PLAN forbids the feature.
    let caught: unknown;
    try {
      policy.assertCan(owner, 'billing:manage', { entitlement: gate });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(EntitlementDeniedError);
    expect(caught).not.toBeInstanceOf(ForbiddenError);
    expect((caught as EntitlementDeniedError).code).toBe('ENTITLEMENT_DENIED');
  });

  it('role permits but the numeric limit is exhausted → LIMIT_REACHED with counts', async () => {
    const atCeiling: ConsumptionCounter = { async count() { return FREE_PLAN.entitlements.limits.max_webhook_endpoints; } };
    const ent = new EntitlementService(FREE_RESOLVER, atCeiling);
    const gate = await ent.limitGate('ws', 'max_webhook_endpoints');
    let caught: unknown;
    try {
      policy.assertCan(owner, 'billing:manage', { entitlement: gate });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(LimitReachedError);
    expect((caught as LimitReachedError).code).toBe('LIMIT_REACHED');
    expect((caught as LimitReachedError).details).toMatchObject({ limit: 0, current: 0 });
  });

  it('role check runs FIRST: a forbidden role gets FORBIDDEN even if the plan would grant the feature', async () => {
    const PRO: ResolvedPlan = {
      tier: 'pro',
      entitlements: {
        flags: { ...FREE_PLAN.entitlements.flags, webhooks: true },
        limits: FREE_PLAN.entitlements.limits,
      },
    };
    const ent = new EntitlementService(
      { async resolve() { return PRO; }, async lastRecorded() { return PRO; } },
      noConsumption,
    );
    const gate = await ent.flagGate('ws', 'webhooks'); // granted
    // A member's ROLE cannot billing:manage → FORBIDDEN regardless of the (granted) entitlement.
    let caught: unknown;
    try {
      policy.assertCan(member, 'billing:manage', { entitlement: gate });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ForbiddenError);
    expect((caught as ForbiddenError).code).toBe('FORBIDDEN');
  });

  it('BOTH role AND entitlement permit → the action succeeds', async () => {
    const PRO: ResolvedPlan = {
      tier: 'pro',
      entitlements: {
        flags: { ...FREE_PLAN.entitlements.flags, webhooks: true },
        limits: { ...FREE_PLAN.entitlements.limits, max_webhook_endpoints: 5 },
      },
    };
    const ent = new EntitlementService(
      { async resolve() { return PRO; }, async lastRecorded() { return PRO; } },
      noConsumption,
    );
    const gate = await ent.flagGate('ws', 'webhooks');
    expect(() => policy.assertCan(owner, 'billing:manage', { entitlement: gate })).not.toThrow();
  });

  it('a default assertCan with NO entitlement opts is unchanged (existing call sites)', () => {
    expect(() => policy.assertCan(owner, 'workspace:manage')).not.toThrow();
    expect(() => policy.assertCan(member, 'workspace:manage')).toThrow(ForbiddenError);
  });
});
