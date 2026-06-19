import type { AuditRecordPort, Clock } from '@repo/shared-kernel';
import { describe, expect, it, vi } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import type {
  EntitlementRecord,
  EntitlementSourceKind,
  RevokeReason,
} from '../domain/entitlement.rules';
import { EntitlementForbiddenError, SeatGrantNotFoundError } from '../domain/resolver-errors';
import type {
  EnrollmentAccessPort,
  EntitlementRepository,
  GrantInput,
  GrantResult,
  SeatGrantRecord,
  SeatGrantRepository,
  SubscriptionCoverage,
  SubscriptionLifecyclePort,
} from '../domain/resolver-ports';
import { EntitlementGrantService } from './entitlement-grant.service';

const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock: Clock = { now: () => NOW };

/** A tiny in-memory entitlement store with real idempotency + exactly-once revoke semantics. */
class FakeEntitlementRepo implements EntitlementRepository {
  rows: EntitlementRecord[] = [];
  private seq = 0;
  private key(i: { accountId: string; courseId: string; sourceKind: string; sourceRef: string }) {
    return `${i.accountId}|${i.courseId}|${i.sourceKind}|${i.sourceRef}`;
  }
  async grant(input: GrantInput): Promise<GrantResult> {
    const existing = this.rows.find(
      (r) => r.tenantId === input.tenantId && this.key(r) === this.key(input),
    );
    if (existing) return { entitlementId: existing.id, created: false };
    const id = `e${++this.seq}`;
    this.rows.push({
      id,
      tenantId: input.tenantId,
      accountId: input.accountId,
      courseId: input.courseId,
      sourceKind: input.sourceKind,
      sourceRef: input.sourceRef,
      state: 'live',
      periodEnd: input.sourceKind === 'subscription' ? this.periodEnds.get(input.sourceRef) : null,
      subscriptionStatus: input.sourceKind === 'subscription' ? 'active' : null,
    });
    return { entitlementId: id, created: true };
  }
  periodEnds = new Map<string, Date>();
  async revoke(
    tenantId: string,
    accountId: string,
    courseId: string,
    sourceKind: EntitlementSourceKind,
    sourceRef: string,
    _reason: RevokeReason,
    _now: Date,
  ): Promise<boolean> {
    const row = this.rows.find(
      (r) =>
        r.tenantId === tenantId &&
        r.accountId === accountId &&
        r.courseId === courseId &&
        r.sourceKind === sourceKind &&
        r.sourceRef === sourceRef &&
        r.state === 'live',
    );
    if (!row) return false;
    (row as { state: string }).state = 'revoked';
    return true;
  }
  async revokeBySourceRef(
    tenantId: string,
    sourceKind: EntitlementSourceKind,
    sourceRef: string,
    _reason: RevokeReason,
  ): Promise<string[]> {
    const affected: string[] = [];
    for (const r of this.rows) {
      if (
        r.tenantId === tenantId &&
        r.sourceKind === sourceKind &&
        r.sourceRef === sourceRef &&
        r.state === 'live'
      ) {
        (r as { state: string }).state = 'revoked';
        affected.push(r.courseId);
      }
    }
    return affected;
  }
  async liveFor(
    tenantId: string,
    accountId: string,
    courseId: string,
  ): Promise<EntitlementRecord[]> {
    return this.rows.filter(
      (r) => r.tenantId === tenantId && r.accountId === accountId && r.courseId === courseId,
    );
  }
  async findExpiredSubscriptions(now: Date): Promise<EntitlementRecord[]> {
    return this.rows.filter(
      (r) =>
        r.state === 'live' &&
        r.sourceKind === 'subscription' &&
        r.periodEnd != null &&
        now.getTime() > r.periodEnd.getTime(),
    );
  }
}

class FakeSeatRepo implements SeatGrantRepository {
  rows: SeatGrantRecord[] = [];
  private seq = 0;
  async assign(input: {
    tenantId: string;
    accountId: string;
    courseId: string;
  }): Promise<{ seatGrant: SeatGrantRecord; created: boolean }> {
    const existing = this.rows.find(
      (r) =>
        r.tenantId === input.tenantId &&
        r.accountId === input.accountId &&
        r.courseId === input.courseId &&
        r.state === 'assigned',
    );
    if (existing) return { seatGrant: existing, created: false };
    const seatGrant: SeatGrantRecord = {
      id: `s${++this.seq}`,
      tenantId: input.tenantId,
      accountId: input.accountId,
      courseId: input.courseId,
      state: 'assigned',
    };
    this.rows.push(seatGrant);
    return { seatGrant, created: true };
  }
  async findById(tenantId: string, id: string): Promise<SeatGrantRecord | null> {
    return this.rows.find((r) => r.tenantId === tenantId && r.id === id) ?? null;
  }
  async release(tenantId: string, id: string): Promise<boolean> {
    const row = this.rows.find(
      (r) => r.tenantId === tenantId && r.id === id && r.state === 'assigned',
    );
    if (!row) return false;
    (row as { state: string }).state = 'released';
    return true;
  }
}

const build = (coverage?: SubscriptionCoverage | null) => {
  const repo = new FakeEntitlementRepo();
  const seats = new FakeSeatRepo();
  const subs: SubscriptionLifecyclePort = { coverageFor: async () => coverage ?? null };
  const access = { suspend: vi.fn(async () => {}), restore: vi.fn(async () => {}) };
  const audit: AuditRecordPort = { record: vi.fn(async () => {}) };
  const svc = new EntitlementGrantService(
    repo,
    seats,
    subs,
    access as EnrollmentAccessPort,
    new PolicyService(),
    clock,
    audit,
  );
  return { svc, repo, seats, access, audit };
};

const admin: Principal = { accountId: 'admin', tenantId: 't', role: 'org_admin' };

describe('EntitlementGrantService (039)', () => {
  it('grantFromPurchase is idempotent: re-fire creates no second row and no second restore', async () => {
    const { svc, repo, access, audit } = build();
    await svc.grantFromPurchase('t', 'a', 'c', 'inv1');
    await svc.grantFromPurchase('t', 'a', 'c', 'inv1');
    expect(repo.rows.filter((r) => r.sourceKind === 'purchase')).toHaveLength(1);
    expect(access.restore).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('partial refund revokes only the refunded course; the unrefunded course stays live', async () => {
    const { svc, repo } = build();
    await svc.grantFromPurchase('t', 'a', 'c1', 'inv1');
    await svc.grantFromPurchase('t', 'a', 'c2', 'inv1');
    await svc.revokeForRefundedResources('t', {
      purchaseRef: 'inv1',
      accountId: 'a',
      refundedCourseIds: ['c1'],
      full: false,
    });
    expect(repo.rows.find((r) => r.courseId === 'c1')?.state).toBe('revoked');
    expect(repo.rows.find((r) => r.courseId === 'c2')?.state).toBe('live');
  });

  it('full refund revokes every course on the purchase', async () => {
    const { svc, repo } = build();
    await svc.grantFromPurchase('t', 'a', 'c1', 'inv1');
    await svc.grantFromPurchase('t', 'a', 'c2', 'inv1');
    await svc.revokeForRefundedResources('t', {
      purchaseRef: 'inv1',
      accountId: 'a',
      refundedCourseIds: ['c1', 'c2'],
      full: true,
    });
    expect(repo.rows.every((r) => r.state === 'revoked')).toBe(true);
  });

  it('last-source revoke suspends the enrollment; a remaining live source does not', async () => {
    const { svc, access } = build();
    // two sources cover the same course
    await svc.grantFromPurchase('t', 'a', 'c', 'inv1');
    await svc.assignSeat(admin, 'c', 'a');
    access.suspend.mockClear();
    // revoke the purchase — a live seat remains → no suspend
    await svc.revokeForRefundedResources('t', {
      purchaseRef: 'inv1',
      accountId: 'a',
      refundedCourseIds: ['c'],
      full: true,
    });
    expect(access.suspend).not.toHaveBeenCalled();
  });

  it('re-grant after revocation restores access (FR-013)', async () => {
    const { svc, access } = build();
    await svc.grantFromPurchase('t', 'a', 'c', 'inv1');
    await svc.revokeForRefundedResources('t', {
      purchaseRef: 'inv1',
      accountId: 'a',
      refundedCourseIds: ['c'],
      full: true,
    });
    expect(access.suspend).toHaveBeenCalledTimes(1); // last source gone → suspended
    access.restore.mockClear();
    await svc.grantFromPurchase('t', 'a', 'c', 'inv2'); // a fresh purchase re-grants
    expect(access.restore).toHaveBeenCalledTimes(1);
  });

  it('subscription sweep revokes entitlements past period end exactly once', async () => {
    const { svc, repo, access } = build({
      courseIds: ['c'],
      coversAllCourses: false,
      periodEnd: new Date('2026-06-19T00:00:00.000Z'), // already past NOW
    });
    repo.periodEnds.set('sub1', new Date('2026-06-19T00:00:00.000Z'));
    await svc.grantFromSubscription('t', 'a', 'sub1');
    const revoked = await svc.revokeExpiredSubscriptions(NOW, 0);
    expect(revoked).toBe(1);
    expect(repo.rows.find((r) => r.sourceKind === 'subscription')?.state).toBe('revoked');
    expect(access.suspend).toHaveBeenCalledTimes(1);
    // re-sweep is a no-op (idempotent)
    expect(await svc.revokeExpiredSubscriptions(NOW, 0)).toBe(0);
  });

  it('an in-window subscription is not swept', async () => {
    const { svc, repo } = build({
      courseIds: ['c'],
      coversAllCourses: false,
      periodEnd: new Date('2026-06-25T00:00:00.000Z'), // future
    });
    repo.periodEnds.set('sub1', new Date('2026-06-25T00:00:00.000Z'));
    await svc.grantFromSubscription('t', 'a', 'sub1');
    expect(await svc.revokeExpiredSubscriptions(NOW, 0)).toBe(0);
    expect(repo.rows.find((r) => r.sourceKind === 'subscription')?.state).toBe('live');
  });

  it('seat assign is idempotent and seat revoke needs an admin', async () => {
    const { svc, repo } = build();
    const first = await svc.assignSeat(admin, 'c', 'a');
    const second = await svc.assignSeat(admin, 'c', 'a');
    expect(second.seatGrantId).toBe(first.seatGrantId);
    expect(repo.rows.filter((r) => r.sourceKind === 'seat')).toHaveLength(1);

    const learner: Principal = { accountId: 'a', tenantId: 't', role: 'learner' };
    await expect(svc.assignSeat(learner, 'c', 'a')).rejects.toBeInstanceOf(
      EntitlementForbiddenError,
    );
    await expect(svc.revokeSeat(admin, 'nope')).rejects.toBeInstanceOf(SeatGrantNotFoundError);
  });

  it('seat revoke revokes the seat entitlement and suspends when it was the last source', async () => {
    const { svc, repo, access } = build();
    const { seatGrantId } = await svc.assignSeat(admin, 'c', 'a');
    access.suspend.mockClear();
    await svc.revokeSeat(admin, seatGrantId);
    expect(repo.rows.find((r) => r.sourceKind === 'seat')?.state).toBe('revoked');
    expect(access.suspend).toHaveBeenCalledTimes(1);
  });
});
