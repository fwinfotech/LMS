import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { ConflictError, ForbiddenError, NotFoundError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../../auth/application/policy.service';
import type {
  BillingConfigRecord,
  BillingConfigRepository,
  DueSubscription,
  RenewalRepository,
  RevokeEntitlementPort,
} from '../../billing-lifecycle.ports';
import { CancellationService } from './cancellation.service';

const NOW = new Date('2026-06-15T00:00:00.000Z'); // mid-period
const clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };
const tenantId = randomUUID();
const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
const buyerId = randomUUID();
const learner: Principal = { accountId: buyerId, tenantId, role: 'learner' };

const makeSub = (over: Partial<DueSubscription> = {}): DueSubscription => ({
  id: randomUUID(),
  tenantId,
  subscriberId: buyerId,
  planId: randomUUID(),
  priceCents: 30000,
  currency: 'INR',
  intervalDays: 30,
  periodIndex: 0,
  currentPeriodStart: new Date('2026-06-01T00:00:00.000Z'),
  currentPeriodEnd: new Date('2026-07-01T00:00:00.000Z'),
  cancelAtPeriodEnd: false,
  status: 'active',
  ...over,
});

const config = (over: Partial<BillingConfigRecord> = {}): BillingConfigRecord => ({
  tenantId,
  graceDays: 7,
  retryDaysOffsets: [1, 3, 5],
  defaultCancelPolicy: 'end_of_period',
  selfServiceRefundEnabled: false,
  cancelDayConsumed: true,
  renewalLeadDays: 1,
  ...over,
});

class FakeSubs implements RenewalRepository {
  canceledAtPeriodEnd: boolean | null = null;
  constructor(private sub: DueSubscription | null) {}
  async claimDueForRenewal() {
    return [];
  }
  async claimLapsed() {
    return [];
  }
  async byId(): Promise<DueSubscription | null> {
    return this.sub;
  }
  async raiseRenewalInvoice() {
    return { invoiceId: randomUUID(), created: true };
  }
  async extendPeriod() {
    return true;
  }
  async markPastDue() {}
  async markActive() {}
  async cancel(input: { atPeriodEnd: boolean }) {
    this.canceledAtPeriodEnd = input.atPeriodEnd;
  }
}

class FakeRevoke implements RevokeEntitlementPort {
  subCalls = 0;
  async revokeForRefund() {}
  async revokeForSubscription() {
    this.subCalls += 1;
  }
}

const build = (sub: DueSubscription | null, cfg = config()) => {
  const subs = new FakeSubs(sub);
  const revoke = new FakeRevoke();
  const configs: BillingConfigRepository = {
    getOrCreate: async () => cfg,
    update: async () => cfg,
  };
  const svc = new CancellationService(new PolicyService(), subs, configs, revoke, clock, audit);
  return { subs, revoke, svc };
};

describe('CancellationService (042 — FR-009/010, INV-R5)', () => {
  it('end-of-period (default) moves no money, keeps access to period end, no revoke now', async () => {
    const sub = makeSub();
    const { subs, revoke, svc } = build(sub);
    const res = await svc.cancel(learner, sub.id, {});
    expect(res.policy).toBe('end_of_period');
    expect(res.prorationCents).toBe(0);
    expect(res.accessEndsAt.toISOString()).toBe(sub.currentPeriodEnd.toISOString());
    expect(subs.canceledAtPeriodEnd).toBe(true);
    expect(revoke.subCalls).toBe(0);
  });

  it('immediate (admin) prorates the unused portion, revokes now', async () => {
    const sub = makeSub();
    const { subs, revoke, svc } = build(sub);
    const res = await svc.cancel(admin, sub.id, { policy: 'immediate', refundUnused: true });
    expect(res.policy).toBe('immediate');
    // period 06-01..07-01 (30d), cancel 06-15 (day 15 consumed) → unused 15/30 of 30000 = 15000
    expect(res.prorationCents).toBe(15000);
    expect(subs.canceledAtPeriodEnd).toBe(false);
    expect(revoke.subCalls).toBe(1);
  });

  it('a learner immediate-refund is rejected when self-service is off (403)', async () => {
    const sub = makeSub();
    const { svc } = build(sub, config({ selfServiceRefundEnabled: false }));
    await expect(
      svc.cancel(learner, sub.id, { policy: 'immediate', refundUnused: true }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a learner immediate-refund is allowed when self-service is on', async () => {
    const sub = makeSub();
    const { svc } = build(sub, config({ selfServiceRefundEnabled: true }));
    const res = await svc.cancel(learner, sub.id, { policy: 'immediate', refundUnused: true });
    expect(res.policy).toBe('immediate');
    expect(res.prorationCents).toBe(15000);
  });

  it('an already-canceled subscription is a 409', async () => {
    const sub = makeSub({ status: 'canceled' });
    const { svc } = build(sub);
    await expect(svc.cancel(admin, sub.id, {})).rejects.toBeInstanceOf(ConflictError);
  });

  it('a missing subscription is a 404', async () => {
    const { svc } = build(null);
    await expect(svc.cancel(admin, randomUUID(), {})).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a learner cannot cancel another account subscription (403)', async () => {
    const sub = makeSub({ subscriberId: randomUUID() });
    const { svc } = build(sub);
    await expect(svc.cancel(learner, sub.id, {})).rejects.toBeInstanceOf(ForbiddenError);
  });
});
