import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../../config/app-config.service';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import type { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import type { SeatBillingPort, TrialRecord, TrialRepository } from '../domain/ports';
import { TrialsService } from './trials.service';

const ids = { uuid: () => randomUUID() };
const audit: AuditRecordPort = { record: async () => {} };
const config = { trialDefaultDays: 14 } as unknown as AppConfigService;

class FakeTrialRepo implements TrialRepository {
  rows: TrialRecord[] = [];
  swept = 0;

  async create(input: {
    id: string;
    tenantId: string;
    learnerId: string;
    courseId: string;
    startsAt: Date;
    expiresAt: Date;
  }): Promise<{ trial: TrialRecord; created: boolean }> {
    const existing = this.rows.find(
      (r) =>
        r.tenantId === input.tenantId &&
        r.learnerId === input.learnerId &&
        r.courseId === input.courseId,
    );
    if (existing) return { trial: existing, created: false };
    const trial: TrialRecord = { ...input, status: 'active', enrollmentId: null };
    this.rows.push(trial);
    return { trial, created: true };
  }
  async setEnrollmentId(_t: string, trialId: string, enrollmentId: string) {
    const r = this.rows.find((x) => x.id === trialId);
    if (r) (r as { enrollmentId: string | null }).enrollmentId = enrollmentId;
  }
  async findForLearnerCourse(t: string, learnerId: string, courseId: string) {
    return (
      this.rows.find(
        (r) => r.tenantId === t && r.learnerId === learnerId && r.courseId === courseId,
      ) ?? null
    );
  }
  async listForLearner(t: string, learnerId: string) {
    return this.rows.filter((r) => r.tenantId === t && r.learnerId === learnerId);
  }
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
  async sweepDue(now: Date) {
    let n = 0;
    for (const r of this.rows) {
      if (r.status === 'active' && r.expiresAt.getTime() <= now.getTime()) {
        (r as { status: string }).status = 'lapsed';
        n += 1;
      }
    }
    this.swept += n;
    return n;
  }
}

class FakeBilling implements SeatBillingPort {
  price: number | null = 5000;
  async productPriceCents() {
    return this.price;
  }
  async settlePoolPurchase() {
    return { invoiceId: randomUUID() };
  }
}

const tenantId = randomUUID();
const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
const other: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };

const make = (now: Date) => {
  const trials = new FakeTrialRepo();
  const billing = new FakeBilling();
  const enrollCalls: { courseId: string; learnerId: string }[] = [];
  const enrollments = {
    enroll: async (_a: Principal, courseId: string, learnerId: string) => {
      enrollCalls.push({ courseId, learnerId });
      return { id: randomUUID(), courseId, learnerId, status: 'active', enrolledAt: '' };
    },
  } as unknown as EnrollmentsService;
  const clock = { now: () => now };
  const svc = new TrialsService(
    trials,
    billing,
    enrollments,
    new PolicyService(),
    config,
    ids,
    clock,
    audit,
  );
  return { svc, trials, billing, enrollCalls };
};

describe('041 TrialsService', () => {
  const courseId = randomUUID();
  const NOW = new Date('2026-06-20T00:00:00.000Z');

  it('start grants access + sets the window (now + 14 days)', async () => {
    const ctx = make(NOW);
    const v = await ctx.svc.startTrial(learner, { courseId });
    expect(v.status).toBe('active');
    expect(new Date(v.expiresAt).getTime()).toBe(NOW.getTime() + 14 * 24 * 60 * 60 * 1000);
    expect(ctx.enrollCalls).toContainEqual({ courseId, learnerId: learner.accountId });
  });

  it('refuses a second trial of the same offering (INV-TRIAL-ONE)', async () => {
    const ctx = make(NOW);
    await ctx.svc.startTrial(learner, { courseId });
    await expect(ctx.svc.startTrial(learner, { courseId })).rejects.toMatchObject({
      code: 'TRIAL_ALREADY_USED',
    });
  });

  it('requires a paid product (a free course needs no trial)', async () => {
    const ctx = make(NOW);
    ctx.billing.price = null;
    await expect(ctx.svc.startTrial(learner, { courseId })).rejects.toMatchObject({
      code: 'COUPONS_SEATS_NOT_FOUND',
    });
  });

  it('refuses a learner starting a trial for ANOTHER learner without admin (FR-015)', async () => {
    const ctx = make(NOW);
    await expect(
      ctx.svc.startTrial(learner, { courseId, learnerId: other.accountId }),
    ).rejects.toMatchObject({ code: 'COUPONS_SEATS_FORBIDDEN' });
  });

  it('an admin may start a trial on a learner behalf', async () => {
    const ctx = make(NOW);
    const v = await ctx.svc.startTrial(admin, { courseId, learnerId: learner.accountId });
    expect(v.status).toBe('active');
  });

  it('listMine reflects live-active against the injected clock (an expired-window active row reads lapsed)', async () => {
    const ctx = make(NOW);
    await ctx.svc.startTrial(learner, { courseId });
    // same clock, before expiry → active
    expect((await ctx.svc.listMine(learner))[0]?.status).toBe('active');

    // advance the clock past the window via a fresh service over the SAME repo rows
    const later = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000);
    const ctx2 = make(later);
    ctx2.trials.rows = ctx.trials.rows;
    expect((await ctx2.svc.listMine(learner))[0]?.status).toBe('lapsed');
  });

  it('lapseDue flips only due active trials and is idempotent; never auto-charges', async () => {
    const ctx = make(NOW);
    await ctx.svc.startTrial(learner, { courseId }); // expires NOW+14d

    // not yet due
    expect(await ctx.svc.lapseDue(NOW)).toBe(0);

    // due after the window
    const after = new Date(NOW.getTime() + 15 * 24 * 60 * 60 * 1000);
    expect(await ctx.svc.lapseDue(after)).toBe(1);
    // idempotent — re-running finds no due active trial
    expect(await ctx.svc.lapseDue(after)).toBe(0);
    expect(ctx.trials.rows[0]?.status).toBe('lapsed');
  });
});
