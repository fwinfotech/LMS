import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import type {
  BillingConfigRecord,
  BillingConfigRepository,
  DunningCycle,
  DunningRepository,
  OpenDunningInput,
  RenewalRepository,
  RevokeEntitlementPort,
} from '../../billing-lifecycle.ports';
import type { SettlementRail } from '../../renewal/application/renewal.service';
import { DunningService } from './dunning.service';

const audit: AuditRecordPort = { record: async () => {} };
const tenantId = randomUUID();
const subscriptionId = randomUUID();
const accountId = randomUUID();
const FIRST = new Date('2026-06-01T00:00:00.000Z');
const day = (n: number): Date => new Date(FIRST.getTime() + n * 24 * 60 * 60 * 1000);

const config: BillingConfigRecord = {
  tenantId,
  graceDays: 7,
  retryDaysOffsets: [1, 3, 5],
  defaultCancelPolicy: 'end_of_period',
  selfServiceRefundEnabled: false,
  cancelDayConsumed: true,
  renewalLeadDays: 1,
};
const configs: BillingConfigRepository = {
  getOrCreate: async () => config,
  update: async () => config,
};

class FakeDunningRepo implements DunningRepository {
  cycle: DunningCycle | null = null;
  retries: { attemptsMade: number; nextRetryAt: Date | null }[] = [];
  recovered = false;
  exhausted = false;
  async open(input: OpenDunningInput): Promise<{ cycle: DunningCycle; created: boolean }> {
    if (this.cycle) return { cycle: this.cycle, created: false };
    this.cycle = {
      id: randomUUID(),
      tenantId: input.tenantId,
      subscriptionId: input.subscriptionId,
      status: 'dunning',
      firstFailedAt: input.firstFailedAt,
      graceEndsAt: input.graceEndsAt,
      attemptsMade: 0,
      nextRetryAt: input.nextRetryAt,
    };
    return { cycle: this.cycle, created: true };
  }
  async findActive(): Promise<DunningCycle | null> {
    return this.cycle && this.cycle.status === 'dunning' ? this.cycle : null;
  }
  async recordRetry(
    _t: string,
    _id: string,
    attemptsMade: number,
    nextRetryAt: Date | null,
  ): Promise<void> {
    this.retries.push({ attemptsMade, nextRetryAt });
    if (this.cycle) this.cycle = { ...this.cycle, attemptsMade, nextRetryAt };
  }
  async recover(): Promise<boolean> {
    if (this.cycle?.status !== 'dunning') return false;
    this.recovered = true;
    this.cycle = { ...this.cycle, status: 'recovered' };
    return true;
  }
  async exhaust(): Promise<boolean> {
    if (this.cycle?.status !== 'dunning') return false;
    this.exhausted = true;
    this.cycle = { ...this.cycle, status: 'exhausted' };
    return true;
  }
  async claimDueRetries(): Promise<DunningCycle[]> {
    return [];
  }
}

class FakeSubs implements RenewalRepository {
  pastDue = false;
  active = false;
  canceled = false;
  async claimDueForRenewal() {
    return [];
  }
  async claimLapsed() {
    return [];
  }
  async byId() {
    return null;
  }
  async raiseRenewalInvoice() {
    return { invoiceId: randomUUID(), created: true };
  }
  async extendPeriod() {
    return true;
  }
  async markPastDue() {
    this.pastDue = true;
  }
  async markActive() {
    this.active = true;
  }
  async cancel() {
    this.canceled = true;
  }
}

class FakeRevoke implements RevokeEntitlementPort {
  subCalls = 0;
  async revokeForRefund() {}
  async revokeForSubscription() {
    this.subCalls += 1;
  }
}

const rail = (status: string): SettlementRail => ({
  pay: async () => ({ paymentId: randomUUID(), duplicate: false, invoiceStatus: status }),
});

const build = (railStatus: string) => {
  const dunning = new FakeDunningRepo();
  const subs = new FakeSubs();
  const revoke = new FakeRevoke();
  const svc = new DunningService(dunning, subs, configs, rail(railStatus), revoke, audit);
  return { dunning, subs, revoke, svc };
};

describe('DunningService (042 — FR-006/007/008, INV-R5/R6)', () => {
  it('recordFailure moves to past_due, opens a grace cycle, schedules day-1 retry', async () => {
    const { dunning, subs, svc } = build('open');
    const cycle = await svc.recordFailure(tenantId, subscriptionId, FIRST);
    expect(subs.pastDue).toBe(true);
    expect(cycle.graceEndsAt.toISOString()).toBe(day(7).toISOString());
    expect(cycle.nextRetryAt?.toISOString()).toBe(day(1).toISOString());
    expect(dunning.cycle?.status).toBe('dunning');
  });

  it('a retry that succeeds recovers and returns to active, stopping the cycle (INV-R6)', async () => {
    const { dunning, subs, svc } = build('paid');
    const cycle = await svc.recordFailure(tenantId, subscriptionId, FIRST);
    const res = await svc.runRetry(cycle, { invoiceId: randomUUID(), amountCents: 9900 }, day(1));
    expect(res.outcome).toBe('recovered');
    expect(subs.active).toBe(true);
    expect(dunning.recovered).toBe(true);
    // A second retry after recovery is a no-op — zero further messages.
    const again = await svc.runRetry(
      dunning.cycle!,
      { invoiceId: randomUUID(), amountCents: 9900 },
      day(3),
    );
    expect(again.outcome).toBe('noop');
  });

  it('all retries fail then the grace end exhausts → cancel + revoke (access closes only at grace end)', async () => {
    const { dunning, subs, revoke, svc } = build('open');
    let cycle = await svc.recordFailure(tenantId, subscriptionId, FIRST);
    // day 1, 3, 5 retries all fail
    for (const d of [day(1), day(3), day(5)]) {
      const r = await svc.runRetry(
        dunning.cycle!,
        { invoiceId: randomUUID(), amountCents: 9900 },
        d,
      );
      expect(r.outcome).toBe('retried');
    }
    expect(subs.canceled).toBe(false); // not yet — access still live through the grace window
    expect(revoke.subCalls).toBe(0);
    // grace end → exhaust
    cycle = dunning.cycle!;
    const ex = await svc.exhaust(cycle, accountId, day(7));
    expect(ex.outcome).toBe('exhausted');
    expect(subs.canceled).toBe(true);
    expect(revoke.subCalls).toBe(1);
  });

  it('exhaust is idempotent once already exhausted', async () => {
    const { dunning, revoke, svc } = build('open');
    await svc.recordFailure(tenantId, subscriptionId, FIRST);
    await svc.exhaust(dunning.cycle!, accountId, day(7));
    const again = await svc.exhaust(dunning.cycle!, accountId, day(7));
    expect(again.outcome).toBe('noop');
    expect(revoke.subCalls).toBe(1); // not revoked twice
  });
});
