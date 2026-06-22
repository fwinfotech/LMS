import { EntitlementDeniedError, LimitReachedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import {
  type ConsumptionCounter,
  type EntitlementLimit,
  EntitlementService,
  FREE_PLAN,
  type PlanResolver,
  type ResolvedPlan,
} from './entitlement-service';

const PRO: ResolvedPlan = {
  tier: 'pro',
  entitlements: {
    flags: {
      webhooks: true,
      connectors: true,
      marketplace: true,
      usage_metering: true,
      priority_support: false,
    },
    limits: {
      max_seats: 25,
      max_active_connectors: 10,
      max_webhook_endpoints: 5,
      monthly_metered_events: 1_000_000,
      marketplace_install_allowance: 10,
    },
  },
};

class StubResolver implements PlanResolver {
  constructor(
    private plan: ResolvedPlan | null,
    private last: ResolvedPlan | null = null,
    private outage = false,
  ) {}
  async resolve(): Promise<ResolvedPlan | null> {
    if (this.outage) throw new Error('provider outage');
    return this.plan;
  }
  async lastRecorded(): Promise<ResolvedPlan | null> {
    return this.last;
  }
  setPlan(p: ResolvedPlan | null): void {
    this.plan = p;
  }
}

const counter = (counts: Partial<Record<EntitlementLimit, number>>): ConsumptionCounter => ({
  async count(_ws, limit) {
    return counts[limit] ?? 0;
  },
});

describe('EntitlementService (US2 unit)', () => {
  it('defaults to the free plan when there is no active subscription (FR-006/009)', async () => {
    const svc = new EntitlementService(new StubResolver(null), counter({}));
    const plan = await svc.resolve('ws');
    expect(plan).toEqual(FREE_PLAN);
    expect(await svc.hasFlag('ws', 'webhooks')).toBe(false);
  });

  it('grants/denies a boolean flag from the resolved plan', async () => {
    const svc = new EntitlementService(new StubResolver(PRO), counter({}));
    expect(await svc.hasFlag('ws', 'webhooks')).toBe(true);
    expect(await svc.hasFlag('ws', 'priority_support')).toBe(false);
    await expect(svc.assertFlag('ws', 'priority_support')).rejects.toBeInstanceOf(EntitlementDeniedError);
    await expect(svc.assertFlag('ws', 'webhooks')).resolves.toBeUndefined();
  });

  it('evaluates a numeric limit against live consumption (FR-011)', async () => {
    const svc = new EntitlementService(new StubResolver(PRO), counter({ max_webhook_endpoints: 4 }));
    // 4 + 1 = 5 == ceiling → allowed.
    expect((await svc.checkLimit('ws', 'max_webhook_endpoints')).allowed).toBe(true);
    await expect(svc.assertLimit('ws', 'max_webhook_endpoints')).resolves.toBeUndefined();
  });

  it('denies a numeric limit at the ceiling with current-vs-limit counts (FR-012)', async () => {
    const svc = new EntitlementService(new StubResolver(PRO), counter({ max_webhook_endpoints: 5 }));
    const result = await svc.checkLimit('ws', 'max_webhook_endpoints');
    expect(result).toEqual({ allowed: false, limit: 5, current: 5 });
    await expect(svc.assertLimit('ws', 'max_webhook_endpoints')).rejects.toBeInstanceOf(LimitReachedError);
  });

  it('an upgrade lifts the limit on the NEXT resolve, no restart (FR-013/SC-004)', async () => {
    const resolver = new StubResolver(FREE_PLAN);
    const svc = new EntitlementService(resolver, counter({ max_webhook_endpoints: 0 }));
    // Free plan allows 0 endpoints → denied.
    await expect(svc.assertLimit('ws', 'max_webhook_endpoints')).rejects.toBeInstanceOf(LimitReachedError);
    // Upgrade.
    resolver.setPlan(PRO);
    await expect(svc.assertLimit('ws', 'max_webhook_endpoints')).resolves.toBeUndefined();
  });

  it('on a provider OUTAGE falls back to the last-recorded plan, never an upgrade (FR-015)', async () => {
    // Outage + last recorded was free → effective is free (never silently grants paid access).
    const svc = new EntitlementService(new StubResolver(PRO, FREE_PLAN, true), counter({}));
    const plan = await svc.resolve('ws');
    expect(plan.tier).toBe('free');
    expect(plan.entitlements.flags.webhooks).toBe(false);
  });

  it('on an outage with NO last-recorded plan falls back to free (never crashes)', async () => {
    const svc = new EntitlementService(new StubResolver(PRO, null, true), counter({}));
    expect((await svc.resolve('ws')).tier).toBe('free');
  });

  it('builds flag + limit gates for the PolicyService seam', async () => {
    const svc = new EntitlementService(new StubResolver(PRO), counter({ max_webhook_endpoints: 5 }));
    expect(await svc.flagGate('ws', 'webhooks')).toEqual({ granted: true, kind: 'flag', key: 'webhooks' });
    expect(await svc.limitGate('ws', 'max_webhook_endpoints')).toEqual({
      granted: false,
      kind: 'limit',
      key: 'max_webhook_endpoints',
      limit: 5,
      current: 5,
    });
  });
});
