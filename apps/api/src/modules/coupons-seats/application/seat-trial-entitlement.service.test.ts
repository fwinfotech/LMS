import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type {
  SeatAssignmentRecord,
  SeatAssignmentRepository,
  TrialRecord,
  TrialRepository,
} from '../domain/ports';
import { SeatTrialEntitlementService } from './seat-trial-entitlement.service';

const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock = { now: () => NOW };

class FakeAssignments implements Partial<SeatAssignmentRepository> {
  rows: SeatAssignmentRecord[] = [];
  async hasActiveForCourse(t: string, accountId: string, courseId: string) {
    return this.rows.some(
      (r) =>
        r.tenantId === t &&
        r.learnerId === accountId &&
        r.courseId === courseId &&
        r.status === 'assigned',
    );
  }
}

class FakeTrials implements Partial<TrialRepository> {
  rows: TrialRecord[] = [];
  async hasLiveTrial(t: string, learnerId: string, courseId: string, now: Date) {
    return this.rows.some(
      (r) =>
        r.tenantId === t &&
        r.learnerId === learnerId &&
        r.courseId === courseId &&
        r.status === 'active' &&
        r.expiresAt.getTime() > now.getTime(),
    );
  }
}

const tenantId = randomUUID();
const accountId = randomUUID();
const courseId = randomUUID();

const make = () => {
  const assignments = new FakeAssignments();
  const trials = new FakeTrials();
  const svc = new SeatTrialEntitlementService(
    assignments as unknown as SeatAssignmentRepository,
    trials as unknown as TrialRepository,
    clock,
  );
  return { svc, assignments, trials };
};

const seat = (status: 'assigned' | 'revoked'): SeatAssignmentRecord => ({
  id: randomUUID(),
  tenantId,
  poolId: randomUUID(),
  courseId,
  learnerId: accountId,
  status,
  enrollmentId: null,
});

const trial = (status: 'active' | 'lapsed', expiresAt: Date): TrialRecord => ({
  id: randomUUID(),
  tenantId,
  learnerId: accountId,
  courseId,
  status,
  startsAt: new Date('2026-06-01'),
  expiresAt,
  enrollmentId: null,
});

describe('041 SeatTrialEntitlementService (FR-014, fail-closed)', () => {
  it('grants on an active seat assignment', async () => {
    const ctx = make();
    ctx.assignments.rows.push(seat('assigned'));
    expect(await ctx.svc.isEntitled(tenantId, accountId, courseId)).toBe(true);
  });

  it('grants on a live trial', async () => {
    const ctx = make();
    ctx.trials.rows.push(trial('active', new Date('2026-07-01')));
    expect(await ctx.svc.isEntitled(tenantId, accountId, courseId)).toBe(true);
  });

  it('refuses on a revoked seat', async () => {
    const ctx = make();
    ctx.assignments.rows.push(seat('revoked'));
    expect(await ctx.svc.isEntitled(tenantId, accountId, courseId)).toBe(false);
  });

  it('refuses on a lapsed trial', async () => {
    const ctx = make();
    ctx.trials.rows.push(trial('lapsed', new Date('2026-07-01')));
    expect(await ctx.svc.isEntitled(tenantId, accountId, courseId)).toBe(false);
  });

  it('refuses on an active-status trial whose window has already passed (live window, not stored status)', async () => {
    const ctx = make();
    ctx.trials.rows.push(trial('active', new Date('2026-06-19'))); // expired before NOW
    expect(await ctx.svc.isEntitled(tenantId, accountId, courseId)).toBe(false);
  });

  it('refuses cross-tenant rows', async () => {
    const ctx = make();
    ctx.assignments.rows.push({ ...seat('assigned'), tenantId: randomUUID() });
    ctx.trials.rows.push({ ...trial('active', new Date('2026-07-01')), tenantId: randomUUID() });
    expect(await ctx.svc.isEntitled(tenantId, accountId, courseId)).toBe(false);
  });
});
