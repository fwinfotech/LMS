import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { EntitlementGuard } from './application/entitlement.guard';
import { EntitlementUnavailableError } from './domain/entitlement.errors';
import type { AccessRequirement, FallbackPolicy } from './domain/entitlement-decision';
import type {
  CourseAccessRequirementPort,
  FallbackGrantCounter,
  FallbackGrantSignalPort,
} from './domain/ports';
import { EntitlementRequiredError } from './domain/resolver-errors';
import { InProcessFallbackGrantCounter } from './infrastructure/pino-fallback-grant-signal';
import { PrismaCourseAccessRequirement } from './infrastructure/prisma-course-access-requirement';
import { RegistryProviderProbe } from './infrastructure/registry-provider-probe';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const fakeConfig = (nodeEnv: string, override?: FallbackPolicy): AppConfigService =>
  ({ nodeEnv, entitlementFallbackPolicy: override }) as unknown as AppConfigService;

const fixedAccess = (requirement: AccessRequirement): CourseAccessRequirementPort => ({
  accessRequirement: async () => requirement,
});

const buildGuard = (opts: {
  requirement: AccessRequirement;
  nodeEnv: string;
  override?: FallbackPolicy;
  registry?: EntitlementRegistry;
  courseAccess?: CourseAccessRequirementPort;
}) => {
  const counter: FallbackGrantCounter = new InProcessFallbackGrantCounter();
  const grants: unknown[] = [];
  const signal: FallbackGrantSignalPort = {
    emitGrant: (input) => {
      grants.push(input);
      counter.increment();
    },
  };
  const guard = new EntitlementGuard(
    opts.courseAccess ?? fixedAccess(opts.requirement),
    new RegistryProviderProbe(opts.registry ?? new EntitlementRegistry()),
    signal,
    fakeConfig(opts.nodeEnv, opts.override),
  );
  return { guard, grants, counter };
};

describe('entitlement guard safety invariants (Art. II/IV/V/X — GATE, 035)', () => {
  it('INV-1 FREE-NEVER-CONSTRAINED-BY-FALLBACK: a free course is allowed in both modes when no provider is present, zero signals', async () => {
    // The free short-circuit lives on the NO-provider fallback path only. When a provider IS present the
    // guard defers to it for every course (free or paid) — see INV-1b — so 029's paywall is never bypassed
    // by a course left at the default accessRequirement='free'.
    for (const nodeEnv of ['production', 'development']) {
      for (const override of [undefined, 'deny'] as const) {
        const { guard, grants, counter } = buildGuard({
          requirement: 'free',
          nodeEnv,
          ...(override ? { override } : {}),
          // no provider registered → fallback path → free short-circuit applies
        });
        expect(await guard.isAllowed('t', 'a', 'c')).toBe(true);
        expect(grants).toHaveLength(0);
        expect(counter.count()).toBe(0);
      }
    }
  });

  it('INV-1b PROVIDER-WINS-FOR-EVERY-COURSE: with a provider present the guard defers to it for free AND paid (no free short-circuit ahead of it)', async () => {
    // Regression guard for the 029-paywall hole: a course paywalled via billing (provider present) but
    // left at the default accessRequirement='free' must still be refused for an unpaid buyer.
    for (const requirement of ['free', 'paid'] as const) {
      const refusing = new EntitlementRegistry();
      refusing.register(async () => false); // an unpaid buyer per the 039 resolver
      const denied = buildGuard({ requirement, nodeEnv: 'development', registry: refusing });
      // 039: provider-deny carries the distinct ENTITLEMENT_REQUIRED code (still a 403 deny).
      await expect(denied.guard.isAllowed('t', 'a', 'c')).rejects.toBeInstanceOf(
        EntitlementRequiredError,
      );
      expect(denied.grants).toHaveLength(0);
      expect(denied.counter.count()).toBe(0);

      const granting = new EntitlementRegistry();
      granting.register(async () => true); // entitled buyer
      const allowed = buildGuard({ requirement, nodeEnv: 'production', registry: granting });
      expect(await allowed.guard.isAllowed('t', 'a', 'c')).toBe(true);
      expect(allowed.grants).toHaveLength(0); // provider answered → zero fallback signals
      expect(allowed.counter.count()).toBe(0);
    }
  });

  it('INV-2 DENY-NEVER-SILENTLY-ALLOWS: a paid course with no provider in deny mode always refuses', async () => {
    const { guard, counter } = buildGuard({
      requirement: 'paid',
      nodeEnv: 'production', // env-driven deny — fail closed
    });
    await expect(guard.isAllowed('t', 'a', 'c')).rejects.toBeInstanceOf(
      EntitlementUnavailableError,
    );
    // And it never silently allowed: zero grants emitted.
    expect(counter.count()).toBe(0);
  });

  it('INV-3 PROVIDER-SUPPRESSES-FALLBACK: a registered resolver makes the guard defer entirely, zero fallback signals', async () => {
    const registry = new EntitlementRegistry();
    registry.register(async () => true); // 029-style resolver
    const { guard, grants, counter } = buildGuard({
      requirement: 'paid',
      nodeEnv: 'development', // dev would "allow via fallback" — but the provider wins, so no signal
      registry,
    });
    expect(await guard.isAllowed('t', 'a', 'c')).toBe(true);
    expect(grants).toHaveLength(0);
    expect(counter.count()).toBe(0);
  });

  it('INV-4 EXACTLY-ONE-SIGNAL-PER-GRANT: a fallback grant emits exactly one signal; deny + provider paths emit none', async () => {
    // grant → exactly one
    const granted = buildGuard({ requirement: 'paid', nodeEnv: 'development' });
    expect(await granted.guard.isAllowed('t', 'a', 'c')).toBe(true);
    expect(granted.counter.count()).toBe(1);
    expect(granted.grants).toHaveLength(1);

    // deny refusal → none
    const denied = buildGuard({ requirement: 'paid', nodeEnv: 'production' });
    await expect(denied.guard.isAllowed('t', 'a', 'c')).rejects.toBeInstanceOf(
      EntitlementUnavailableError,
    );
    expect(denied.counter.count()).toBe(0);

    // provider-backed → none
    const reg = new EntitlementRegistry();
    reg.register(async () => true);
    const viaProvider = buildGuard({ requirement: 'paid', nodeEnv: 'development', registry: reg });
    expect(await viaProvider.guard.isAllowed('t', 'a', 'c')).toBe(true);
    expect(viaProvider.counter.count()).toBe(0);
  });

  it('INV-6 DISTINCT-REFUSAL-CODE: a deny-mode refusal carries ENTITLEMENT_UNAVAILABLE / kind forbidden', async () => {
    const { guard } = buildGuard({ requirement: 'paid', nodeEnv: 'production' });
    await guard.isAllowed('t', 'a', 'c').then(
      () => expect.fail('expected a refusal'),
      (err: unknown) => {
        expect(err).toBeInstanceOf(EntitlementUnavailableError);
        const e = err as EntitlementUnavailableError;
        expect(e.code).toBe('ENTITLEMENT_UNAVAILABLE');
        expect(e.kind).toBe('forbidden');
      },
    );
  });
});

describe.skipIf(!hasTestDb)('entitlement guard tenant isolation (Art. IV — GATE, 035)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('INV-5 TENANT-ISOLATION: a paid course in org B is never granted to an org-A principal in deny mode', async () => {
    const orgA = randomUUID();
    const orgB = randomUUID();
    const courseInB = randomUUID();
    await db.course.create({
      data: {
        id: courseInB,
        tenantId: orgB,
        ownerId: randomUUID(),
        slug: `c-${randomUUID()}`,
        title: 'Paid in B',
        lifecycleState: 'published',
        accessRequirement: 'paid',
      },
    });

    // The guard reads the access-requirement tenant-scoped; from org A the course is "not found" →
    // fail-closed 'paid' → refused even though the course is free-marked nowhere visible to A.
    const guard = new EntitlementGuard(
      new PrismaCourseAccessRequirement(),
      new RegistryProviderProbe(new EntitlementRegistry()),
      { emitGrant: () => {} },
      fakeConfig('production'), // deny mode
    );

    await expect(guard.isAllowed(orgA, randomUUID(), courseInB)).rejects.toBeInstanceOf(
      EntitlementUnavailableError,
    );
    // Sanity: in its own org B, the same paid course is also refused in deny mode (paid + no provider).
    await expect(guard.isAllowed(orgB, randomUUID(), courseInB)).rejects.toBeInstanceOf(
      EntitlementUnavailableError,
    );
  });
});
