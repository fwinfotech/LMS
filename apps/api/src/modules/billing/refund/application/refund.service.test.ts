import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { ConflictError, ForbiddenError, NotFoundError } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../../auth/application/policy.service';
import type {
  BillingConfigRecord,
  BillingConfigRepository,
  CreateRefundInput,
  CreateRefundResult,
  CreditNotePort,
  PaymentRefundSummary,
  RefundablePayment,
  RefundRecord,
  RefundRepository,
  RefundResourceReport,
  RevokeEntitlementPort,
} from '../../billing-lifecycle.ports';
import { RefundService } from './refund.service';

const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };

class FakeRefundRepo implements RefundRepository {
  payment: RefundablePayment;
  rows: RefundRecord[] = [];
  constructor(payment: RefundablePayment) {
    this.payment = payment;
  }
  async findRefundablePayment(_t: string, paymentId: string): Promise<RefundablePayment | null> {
    return paymentId === this.payment.paymentId ? this.payment : null;
  }
  async findByIntentKey(_t: string, refundIntentKey: string): Promise<RefundRecord | null> {
    return this.rows.find((r) => r.refundIntentKey === refundIntentKey) ?? null;
  }
  async create(input: CreateRefundInput): Promise<CreateRefundResult> {
    const existing = this.rows.find((r) => r.refundIntentKey === input.refundIntentKey);
    if (existing) return { refund: existing, duplicate: true };
    const refund: RefundRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      paymentId: input.paymentId,
      invoiceId: input.invoiceId,
      refundIntentKey: input.refundIntentKey,
      amountCents: input.amountCents,
      currency: input.currency,
      kind: input.kind,
      reason: input.reason,
      creditNoteRef: null,
      providerRef: input.providerRef,
      actorId: input.actorId,
      createdAt: input.now,
    };
    this.rows.push(refund);
    return { refund, duplicate: false };
  }
  async summaryForPayment(_t: string, _p: string): Promise<PaymentRefundSummary> {
    const refundedCents = this.rows.reduce((s, r) => s + r.amountCents, 0);
    return {
      originalCents: this.payment.amountCents,
      refundedCents,
      remainingCents: this.payment.amountCents - refundedCents,
      refunds: this.rows,
    };
  }
  async stampCreditNoteRef(): Promise<void> {}
}

const config: BillingConfigRecord = {
  tenantId: 'x',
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
const noCreditNote: CreditNotePort = { refForInvoice: async () => null };

class FakeRevoke implements RevokeEntitlementPort {
  refundCalls: RefundResourceReport[] = [];
  async revokeForRefund(_t: string, report: RefundResourceReport): Promise<void> {
    this.refundCalls.push(report);
  }
  async revokeForSubscription(): Promise<void> {}
}

const tenantId = randomUUID();
const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
const buyerId = randomUUID();
const courseId = randomUUID();

const coursePayment = (): RefundablePayment => ({
  paymentId: randomUUID(),
  invoiceId: randomUUID(),
  subscriberId: buyerId,
  amountCents: 10000,
  currency: 'INR',
  invoiceStatus: 'paid',
  invoiceKind: 'course',
  courseId,
  paymentStatus: 'succeeded',
});

describe('RefundService (042 — FR-001/002/004, INV-R1/R2/R7)', () => {
  let repo: FakeRefundRepo;
  let revoke: FakeRevoke;
  let svc: RefundService;

  beforeEach(() => {
    repo = new FakeRefundRepo(coursePayment());
    revoke = new FakeRevoke();
    svc = new RefundService(new PolicyService(), repo, configs, noCreditNote, revoke, clock, audit);
  });

  it('a full course refund revokes entitlement', async () => {
    const res = await svc.refund(admin, {
      paymentId: repo.payment.paymentId,
      refundIntentKey: 'k1',
    });
    expect(res.kind).toBe('full');
    expect(res.amountCents).toBe(10000);
    expect(res.entitlementRevoked).toBe(true);
    expect(revoke.refundCalls).toHaveLength(1);
    expect(revoke.refundCalls[0]?.full).toBe(true);
  });

  it('a partial refund keeps access (no revoke)', async () => {
    const res = await svc.refund(admin, {
      paymentId: repo.payment.paymentId,
      refundIntentKey: 'k2',
      amountCents: 4000,
    });
    expect(res.kind).toBe('partial');
    expect(res.entitlementRevoked).toBe(false);
    expect(revoke.refundCalls).toHaveLength(0);
    expect(res.remainingCents).toBe(6000);
  });

  it('the cumulative refund clamp rejects an over-refund (409)', async () => {
    await svc.refund(admin, {
      paymentId: repo.payment.paymentId,
      refundIntentKey: 'p1',
      amountCents: 7000,
    });
    await expect(
      svc.refund(admin, {
        paymentId: repo.payment.paymentId,
        refundIntentKey: 'p2',
        amountCents: 4000, // 7000 + 4000 > 10000
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('a duplicate intent returns the existing refund without a second revoke', async () => {
    const first = await svc.refund(admin, {
      paymentId: repo.payment.paymentId,
      refundIntentKey: 'dup',
    });
    const second = await svc.refund(admin, {
      paymentId: repo.payment.paymentId,
      refundIntentKey: 'dup',
    });
    expect(second.duplicate).toBe(true);
    expect(second.refundId).toBe(first.refundId);
    expect(repo.rows).toHaveLength(1);
    expect(revoke.refundCalls).toHaveLength(1); // revoke only on the first
  });

  it('a non-admin is rejected when self-service refund is off (403)', async () => {
    const learner: Principal = { accountId: buyerId, tenantId, role: 'learner' };
    await expect(
      svc.refund(learner, { paymentId: repo.payment.paymentId, refundIntentKey: 'l1' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a missing payment is a 404', async () => {
    await expect(
      svc.refund(admin, { paymentId: randomUUID(), refundIntentKey: 'm1' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a non-settled payment cannot be refunded (409)', async () => {
    repo.payment = { ...repo.payment, invoiceStatus: 'open', paymentStatus: 'succeeded' };
    await expect(
      svc.refund(admin, { paymentId: repo.payment.paymentId, refundIntentKey: 'ns1' }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
