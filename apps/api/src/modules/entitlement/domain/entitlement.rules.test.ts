import { describe, expect, it } from 'vitest';

import { anyLiveSource, type EntitlementRecord, isLive } from './entitlement.rules';

const NOW = new Date('2026-06-20T00:00:00.000Z');
const hours = (n: number) => new Date(NOW.getTime() + n * 60 * 60 * 1000);

const rec = (over: Partial<EntitlementRecord>): EntitlementRecord => ({
  id: 'e1',
  tenantId: 't',
  accountId: 'a',
  courseId: 'c',
  sourceKind: 'purchase',
  sourceRef: 'r',
  state: 'live',
  periodEnd: null,
  subscriptionStatus: null,
  ...over,
});

describe('isLive (039)', () => {
  it('a revoked source is never live, whatever the kind', () => {
    for (const kind of ['purchase', 'subscription', 'seat'] as const) {
      expect(isLive(rec({ sourceKind: kind, state: 'revoked' }), NOW, 0)).toBe(false);
    }
  });

  it('a live purchase has no time bound', () => {
    expect(isLive(rec({ sourceKind: 'purchase' }), hours(10_000), 0)).toBe(true);
  });

  it('a live seat has no time bound', () => {
    expect(isLive(rec({ sourceKind: 'seat' }), hours(10_000), 0)).toBe(true);
  });

  it('an active subscription is live up to and including period end with grace 0', () => {
    const e = rec({
      sourceKind: 'subscription',
      periodEnd: hours(24),
      subscriptionStatus: 'active',
    });
    expect(isLive(e, hours(24), 0)).toBe(true); // exactly at period end → still live
    expect(isLive(e, hours(24.001), 0)).toBe(false); // one tick past → dead (fail-closed)
  });

  it('an active subscription stays live through a non-zero grace window then dies', () => {
    const e = rec({
      sourceKind: 'subscription',
      periodEnd: hours(24),
      subscriptionStatus: 'active',
    });
    expect(isLive(e, hours(24 + 47), 48)).toBe(true); // within 48h grace
    expect(isLive(e, hours(24 + 48), 48)).toBe(true); // boundary inclusive
    expect(isLive(e, hours(24 + 49), 48)).toBe(false); // past grace → dead
  });

  it('a subscription with no known period end is not live (cannot be proven)', () => {
    expect(
      isLive(
        rec({ sourceKind: 'subscription', periodEnd: null, subscriptionStatus: 'active' }),
        NOW,
        0,
      ),
    ).toBe(false);
  });

  it('a canceled/past_due subscription is NOT live even within its period (fail-closed — FIX-2/P2)', () => {
    for (const status of ['canceled', 'past_due', null] as const) {
      const e = rec({
        sourceKind: 'subscription',
        periodEnd: hours(24),
        subscriptionStatus: status,
      });
      expect(isLive(e, NOW, 0)).toBe(false); // future period end, but status not active → dead
    }
  });
});

describe('anyLiveSource (039, FR-006)', () => {
  it('is open while at least one source is live', () => {
    const revoked = rec({ id: '1', state: 'revoked' });
    const live = rec({ id: '2', sourceKind: 'seat' });
    expect(anyLiveSource([revoked, live], NOW, 0)).toBe(true);
  });

  it('is closed when no source is live', () => {
    const revoked = rec({ id: '1', state: 'revoked' });
    const expiredSub = rec({ id: '2', sourceKind: 'subscription', periodEnd: hours(-1) });
    expect(anyLiveSource([revoked, expiredSub], NOW, 0)).toBe(false);
  });

  it('is closed for an empty set', () => {
    expect(anyLiveSource([], NOW, 0)).toBe(false);
  });
});
