import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import type { DueSubscription, RenewalRepository } from '../../billing-lifecycle.ports';
import { RenewalService, type SettlementRail } from './renewal.service';

const NOW = new Date('2026-06-20T00:00:00.000Z');
const audit: AuditRecordPort = { record: async () => {} };

const tenantId = randomUUID();
const makeSub = (over: Partial<DueSubscription> = {}): DueSubscription => ({
  id: randomUUID(),
  tenantId,
  subscriberId: randomUUID(),
  planId: randomUUID(),
  priceCents: 9900,
  currency: 'INR',
  intervalDays: 30,
  periodIndex: 0,
  currentPeriodStart: new Date('2026-05-22T00:00:00.000Z'),
  currentPeriodEnd: new Date('2026-06-21T00:00:00.000Z'),
  cancelAtPeriodEnd: false,
  status: 'active',
  ...over,
});

class FakeRepo implements RenewalRepository {
  invoices = new Map<string, string>(); // (sub:period) -> invoiceId
  extendedAt = new Map<string, number>(); // subId -> current periodIndex
  raiseCalls = 0;
  constructor(private readonly subs: DueSubscription[]) {}
  async claimDueForRenewal(): Promise<DueSubscription[]> {
    return this.subs;
  }
  async claimLapsed(): Promise<DueSubscription[]> {
    return [];
  }
  async byId(): Promise<DueSubscription | null> {
    return null;
  }
  async raiseRenewalInvoice(input: {
    tenantId: string;
    subscription: DueSubscription;
    nextPeriodIndex: number;
  }): Promise<{ invoiceId: string; created: boolean }> {
    const key = `${input.subscription.id}:${input.nextPeriodIndex}`;
    const existing = this.invoices.get(key);
    if (existing) return { invoiceId: existing, created: false };
    this.raiseCalls += 1;
    const invoiceId = randomUUID();
    this.invoices.set(key, invoiceId);
    return { invoiceId, created: true };
  }
  async extendPeriod(input: { subscriptionId: string; fromPeriodIndex: number }): Promise<boolean> {
    const current = this.extendedAt.get(input.subscriptionId) ?? 0;
    if (current !== input.fromPeriodIndex) return false; // already advanced (at-most-once)
    this.extendedAt.set(input.subscriptionId, input.fromPeriodIndex + 1);
    return true;
  }
  async markPastDue(): Promise<void> {}
  async markActive(): Promise<void> {}
  async cancel(): Promise<void> {}
}

const railThatSettles = (status = 'paid'): SettlementRail => ({
  pay: async () => ({ paymentId: randomUUID(), duplicate: false, invoiceStatus: status }),
});

describe('RenewalService (042 — FR-005, INV-R4)', () => {
  it('renews a due subscription: one invoice, one extension', async () => {
    const sub = makeSub();
    const repo = new FakeRepo([sub]);
    const svc = new RenewalService(repo, railThatSettles(), audit);
    const [res] = await svc.sweepDue(NOW, 1);
    expect(res?.outcome).toBe('renewed');
    expect(repo.raiseCalls).toBe(1);
    expect(repo.extendedAt.get(sub.id)).toBe(1);
  });

  it('a replayed tick bills and extends at most once per period', async () => {
    const sub = makeSub();
    const repo = new FakeRepo([sub]);
    const svc = new RenewalService(repo, railThatSettles(), audit);
    await svc.sweepDue(NOW, 1);
    // Replay the SAME period (the repo still reports periodIndex 0 for the stale claim).
    const [again] = await svc.sweepDue(NOW, 1);
    expect(again?.outcome).toBe('already_renewed');
    expect(repo.raiseCalls).toBe(1); // no second invoice
    expect(repo.extendedAt.get(sub.id)).toBe(1); // no second extension
  });

  it('does not extend on a settlement failure', async () => {
    const sub = makeSub();
    const repo = new FakeRepo([sub]);
    const svc = new RenewalService(repo, railThatSettles('open'), audit);
    const [res] = await svc.sweepDue(NOW, 1);
    expect(res?.outcome).toBe('failed');
    expect(repo.extendedAt.get(sub.id)).toBeUndefined();
  });

  it('skips a subscription flagged cancelAtPeriodEnd (no renewal)', async () => {
    const sub = makeSub({ cancelAtPeriodEnd: true });
    const repo = new FakeRepo([sub]);
    const svc = new RenewalService(repo, railThatSettles(), audit);
    const [res] = await svc.sweepDue(NOW, 1);
    expect(res?.outcome).toBe('skipped');
    expect(repo.raiseCalls).toBe(0);
  });
});
