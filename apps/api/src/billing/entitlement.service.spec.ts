/**
 * T026 (US2, SC-003/FR-015/FR-016): a pure/seeded test of the EntitlementService status
 * policy — full plan for TRIALING/ACTIVE; full for PAST_DUE within grace; free-tier-or-none
 * beyond grace / LAPSED / CANCELLED; NONE + all-null limits + empty features when no
 * subscription row; seatAllowance = base + Σ(ACTIVE grants); default-deny absent key.
 */
import { describe, expect, it } from 'vitest';
import type { ApiEnv } from '../config/env.js';
import { EntitlementService } from './entitlement.service.js';

const PLAN = {
  entitlements: {
    limits: { maxConcurrentActiveMeetings: 10, maxRoomParticipants: 50, maxSeats: 100 },
    features: ['recording'],
  },
};

interface FakeState {
  subscription:
    | (Record<string, unknown> & { plan: { entitlements: unknown } | null })
    | null;
  grants: { seats: number }[];
  addOns: { addOn: { entitlements: unknown } }[];
}

/** A minimal in-memory Prisma double for the four reads resolve() performs. */
function fakePrisma(state: FakeState): unknown {
  return {
    subscription: {
      findUnique: async () => state.subscription,
    },
    seatGrant: {
      findMany: async () => state.grants,
    },
    subscriptionAddOn: {
      findMany: async () => state.addOns,
    },
  };
}

const ENV = { pastDueGraceDays: 7 } as ApiEnv;

function service(state: FakeState): EntitlementService {
  return new EntitlementService(fakePrisma(state) as never, ENV);
}

describe('EntitlementService.resolve — status policy (T026)', () => {
  it('TRIALING / ACTIVE → full plan entitlements', async () => {
    for (const status of ['TRIALING', 'ACTIVE'] as const) {
      const svc = service({
        subscription: { status, seats: 5, pastDueSince: null, plan: PLAN },
        grants: [],
        addOns: [],
      });
      const ent = await svc.resolve('org');
      expect(ent.status).toBe(status);
      expect(ent.limits.maxConcurrentActiveMeetings).toBe(10);
      expect(ent.features.has('recording')).toBe(true);
    }
  });

  it('PAST_DUE within grace → full plan entitlements', async () => {
    const svc = service({
      subscription: {
        status: 'PAST_DUE',
        seats: 5,
        pastDueSince: new Date(Date.now() - 2 * 86_400_000),
        plan: PLAN,
      },
      grants: [],
      addOns: [],
    });
    const ent = await svc.resolve('org');
    expect(ent.limits.maxConcurrentActiveMeetings).toBe(10);
    expect(ent.features.has('recording')).toBe(true);
  });

  it('PAST_DUE beyond grace → paid gates withdrawn, limits unbounded', async () => {
    const svc = service({
      subscription: {
        status: 'PAST_DUE',
        seats: 5,
        pastDueSince: new Date(Date.now() - 30 * 86_400_000),
        plan: PLAN,
      },
      grants: [],
      addOns: [],
    });
    const ent = await svc.resolve('org');
    expect(ent.limits.maxConcurrentActiveMeetings).toBeNull();
    expect(ent.features.size).toBe(0);
  });

  it('LAPSED / CANCELLED → paid gates withdrawn', async () => {
    for (const status of ['LAPSED', 'CANCELLED'] as const) {
      const svc = service({
        subscription: { status, seats: 5, pastDueSince: null, plan: PLAN },
        grants: [],
        addOns: [],
      });
      const ent = await svc.resolve('org');
      expect(ent.features.size).toBe(0);
      expect(ent.limits.maxRoomParticipants).toBeNull();
    }
  });

  it('no subscription row → NONE, all-null limits, empty features', async () => {
    const svc = service({ subscription: null, grants: [], addOns: [] });
    const ent = await svc.resolve('org');
    expect(ent.status).toBe('NONE');
    expect(ent.limits.maxConcurrentActiveMeetings).toBeNull();
    expect(ent.limits.maxSeats).toBeNull();
    expect(ent.features.size).toBe(0);
    expect(ent.seatAllowance).toBe(0);
  });

  it('seatAllowance = base + Σ(ACTIVE grants); add-on features unioned', async () => {
    const svc = service({
      subscription: { status: 'ACTIVE', seats: 5, pastDueSince: null, plan: PLAN },
      grants: [{ seats: 2 }, { seats: 3 }],
      addOns: [{ addOn: { entitlements: { limits: {}, features: ['compliance_pack'] } } }],
    });
    const ent = await svc.resolve('org');
    expect(ent.seatAllowance).toBe(10);
    expect(ent.features.has('recording')).toBe(true);
    expect(ent.features.has('compliance_pack')).toBe(true);
  });

  it('isEntitled default-denies an absent key', async () => {
    const svc = service({
      subscription: { status: 'ACTIVE', seats: 5, pastDueSince: null, plan: PLAN },
      grants: [],
      addOns: [],
    });
    expect(await svc.isEntitled('org', 'recording')).toBe(true);
    expect(await svc.isEntitled('org', 'legal_hold')).toBe(false);
  });
});
