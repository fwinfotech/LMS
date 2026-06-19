import { describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../../config/app-config.service';
import { EntitlementUnavailableError } from '../domain/entitlement.errors';
import type { AccessRequirement, FallbackPolicy } from '../domain/entitlement-decision';
import type {
  CourseAccessRequirementPort,
  FallbackGrantCounter,
  FallbackGrantSignalPort,
  ProviderProbe,
} from '../domain/ports';
import { EntitlementRequiredError } from '../domain/resolver-errors';
import { EntitlementGuard } from './entitlement.guard';

interface ProbeOpts {
  hasProvider: boolean;
  answer?: boolean;
}

const fakeConfig = (nodeEnv: string, override?: FallbackPolicy): AppConfigService =>
  ({ nodeEnv, entitlementFallbackPolicy: override }) as unknown as AppConfigService;

const setup = (opts: {
  requirement: AccessRequirement;
  nodeEnv: string;
  override?: FallbackPolicy;
  provider?: ProbeOpts;
}) => {
  const courseAccess: CourseAccessRequirementPort = {
    accessRequirement: async () => opts.requirement,
  };
  const probe: ProviderProbe = {
    hasProvider: () => opts.provider?.hasProvider ?? false,
    isAllowed: async () => opts.provider?.answer ?? true,
  };
  const grants: unknown[] = [];
  let count = 0;
  const counter: FallbackGrantCounter = {
    increment: () => {
      count += 1;
    },
    count: () => count,
  };
  // Mirror production: the signal adapter owns the counter increment, so one grant ⇒ one signal ⇒ +1.
  const signal: FallbackGrantSignalPort = {
    emitGrant: (input) => {
      grants.push(input);
      counter.increment();
    },
  };
  const guard = new EntitlementGuard(
    courseAccess,
    probe,
    signal,
    fakeConfig(opts.nodeEnv, opts.override),
  );
  return { guard, grants, counter };
};

describe('EntitlementGuard (035, FR-001/002/004/005/006)', () => {
  it('FREE + no provider → allow in every mode, zero signals (free short-circuit, fallback path only)', async () => {
    for (const nodeEnv of ['production', 'development']) {
      const { guard, grants, counter } = setup({
        requirement: 'free',
        nodeEnv,
        // no provider → the free short-circuit applies and the fallback is never consulted
      });
      expect(await guard.isAllowed('t', 'a', 'c')).toBe(true);
      expect(grants).toHaveLength(0);
      expect(counter.count()).toBe(0);
    }
  });

  it('provider present → guard DEFERS to the provider for FREE and PAID alike (provider wins, no free short-circuit)', async () => {
    // Regression for the 029-paywall hole: a course paywalled via billing (provider present) but left at
    // the default accessRequirement='free' must still be denied for an unpaid buyer. The guard must not
    // short-circuit on 'free' ahead of the provider.
    for (const requirement of ['free', 'paid'] as const) {
      for (const nodeEnv of ['production', 'development']) {
        // provider denies → guard denies even for a free-marked course
        const denied = setup({
          requirement,
          nodeEnv,
          provider: { hasProvider: true, answer: false },
        });
        // 039: a real provider (resolver) refusing a paid course now carries the distinct
        // ENTITLEMENT_REQUIRED code, not the interim ENTITLEMENT_UNAVAILABLE. Still a 403 deny.
        await expect(denied.guard.isAllowed('t', 'a', 'c')).rejects.toBeInstanceOf(
          EntitlementRequiredError,
        );
        expect(denied.grants).toHaveLength(0);
        expect(denied.counter.count()).toBe(0);

        // provider allows → guard allows, via the provider, zero fallback signals
        const allowed = setup({
          requirement,
          nodeEnv,
          provider: { hasProvider: true, answer: true },
        });
        expect(await allowed.guard.isAllowed('t', 'a', 'c')).toBe(true);
        expect(allowed.grants).toHaveLength(0);
        expect(allowed.counter.count()).toBe(0);
        expect((await allowed.guard.decide('t', 'a', 'c')).source).toBe('provider');
      }
    }
  });

  it('PAID + no provider + deny → throws ENTITLEMENT_UNAVAILABLE, zero grant signals', async () => {
    const { guard, grants, counter } = setup({
      requirement: 'paid',
      nodeEnv: 'production', // env-driven deny
    });
    await expect(guard.isAllowed('t', 'a', 'c')).rejects.toBeInstanceOf(
      EntitlementUnavailableError,
    );
    expect(grants).toHaveLength(0);
    expect(counter.count()).toBe(0);
  });

  it('PAID + no provider + allow → true and exactly one signal + counter +1', async () => {
    const { guard, grants, counter } = setup({
      requirement: 'paid',
      nodeEnv: 'development', // env-driven allow
    });
    expect(await guard.isAllowed('t', 'a', 'c')).toBe(true);
    expect(grants).toEqual([
      { tenantId: 't', accountId: 'a', courseId: 'c', accessRequirement: 'paid' },
    ]);
    expect(counter.count()).toBe(1);
  });

  it('PAID + provider present → defers to the probe, zero fallback signals regardless of answer', async () => {
    const granted = setup({
      requirement: 'paid',
      nodeEnv: 'development',
      provider: { hasProvider: true, answer: true },
    });
    expect(await granted.guard.isAllowed('t', 'a', 'c')).toBe(true);
    expect(granted.grants).toHaveLength(0);
    expect(granted.counter.count()).toBe(0);

    const refused = setup({
      requirement: 'paid',
      nodeEnv: 'development', // even though dev would "allow" by fallback, the provider wins
      provider: { hasProvider: true, answer: false },
    });
    // 039: provider-deny → distinct ENTITLEMENT_REQUIRED.
    await expect(refused.guard.isAllowed('t', 'a', 'c')).rejects.toBeInstanceOf(
      EntitlementRequiredError,
    );
    expect(refused.grants).toHaveLength(0);
    expect(refused.counter.count()).toBe(0);
  });

  it('an operator override forces deny even in development (fail closed on demand)', async () => {
    const { guard } = setup({ requirement: 'paid', nodeEnv: 'development', override: 'deny' });
    await expect(guard.isAllowed('t', 'a', 'c')).rejects.toBeInstanceOf(
      EntitlementUnavailableError,
    );
  });

  it('decide() reports the source: provider when a resolver answered, fallback otherwise', async () => {
    const viaProvider = setup({
      requirement: 'paid',
      nodeEnv: 'development',
      provider: { hasProvider: true, answer: true },
    });
    expect((await viaProvider.guard.decide('t', 'a', 'c')).source).toBe('provider');

    const viaFallback = setup({ requirement: 'paid', nodeEnv: 'development' });
    expect((await viaFallback.guard.decide('t', 'a', 'c')).source).toBe('fallback');
  });
});
