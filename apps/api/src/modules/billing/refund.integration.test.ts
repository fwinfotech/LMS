import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import type {
  BillingConfigRepository,
  CreditNotePort,
  RefundResourceReport,
  RevokeEntitlementPort,
} from './billing-lifecycle.ports';
import { RefundService } from './refund/application/refund.service';
import { GstCreditNoteAdapter } from './refund/infrastructure/gst-credit-note.adapter';
import { PrismaRefundRepository } from './refund/infrastructure/prisma-refund.repository';
import { PrismaBillingConfigRepository } from './renewal/infrastructure/prisma-renewal.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };

class RecordingRevoke implements RevokeEntitlementPort {
  refundCalls: RefundResourceReport[] = [];
  async revokeForRefund(_t: string, report: RefundResourceReport): Promise<void> {
    this.refundCalls.push(report);
  }
  async revokeForSubscription(): Promise<void> {}
}

describe.skipIf(!hasTestDb)('refund integration (042 — T041)', () => {
  const db = createTestClient();
  const configRepo: BillingConfigRepository = new PrismaBillingConfigRepository();
  const creditNotes: CreditNotePort = new GstCreditNoteAdapter();
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };

  const svc = (revoke: RevokeEntitlementPort) =>
    new RefundService(
      new PolicyService(),
      new PrismaRefundRepository(),
      configRepo,
      creditNotes,
      revoke,
      clock,
      audit,
    );

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedCoursePurchase = async (t = tenantId, amount = 10000) => {
    const courseId = randomUUID();
    const invoice = await db.billingInvoice.create({
      data: {
        tenantId: t,
        subscriberId: randomUUID(),
        kind: 'course',
        courseId,
        amountCents: amount,
        currency: 'INR',
        status: 'paid',
        paidAt: NOW,
      },
    });
    const payment = await db.billingPayment.create({
      data: {
        tenantId: t,
        invoiceId: invoice.id,
        amountCents: amount,
        currency: 'INR',
        status: 'succeeded',
        idempotencyKey: randomUUID(),
      },
    });
    return { invoice, payment, courseId };
  };

  it('a full course refund: revokes, retires the invoice, emits BillingPaymentRefunded once', async () => {
    const { invoice, payment, courseId } = await seedCoursePurchase();
    const revoke = new RecordingRevoke();
    const res = await svc(revoke).refund(admin, { paymentId: payment.id, refundIntentKey: 'i1' });
    expect(res.kind).toBe('full');
    expect(res.entitlementRevoked).toBe(true);
    expect(revoke.refundCalls[0]?.refundedCourseIds).toEqual([courseId]);
    const inv = await db.billingInvoice.findUnique({ where: { id: invoice.id } });
    expect(inv?.status).toBe('refunded');
    const events = await db.outboxEvent.findMany({
      where: { eventType: 'BillingPaymentRefunded', aggregateId: invoice.id },
    });
    expect(events).toHaveLength(1);
  });

  it('a partial refund leaves access (no revoke) and keeps the invoice paid', async () => {
    const { invoice, payment } = await seedCoursePurchase();
    const revoke = new RecordingRevoke();
    const res = await svc(revoke).refund(admin, {
      paymentId: payment.id,
      refundIntentKey: 'p1',
      amountCents: 4000,
    });
    expect(res.kind).toBe('partial');
    expect(revoke.refundCalls).toHaveLength(0);
    const inv = await db.billingInvoice.findUnique({ where: { id: invoice.id } });
    expect(inv?.status).toBe('paid');
    expect(res.remainingCents).toBe(6000);
  });

  it('a re-sent intent returns duplicate with no second refund or event', async () => {
    const { invoice, payment } = await seedCoursePurchase();
    const service = svc(new RecordingRevoke());
    await service.refund(admin, { paymentId: payment.id, refundIntentKey: 'dup' });
    const second = await service.refund(admin, { paymentId: payment.id, refundIntentKey: 'dup' });
    expect(second.duplicate).toBe(true);
    expect(await db.refund.count({ where: { paymentId: payment.id } })).toBe(1);
    const events = await db.outboxEvent.findMany({
      where: { eventType: 'BillingPaymentRefunded', aggregateId: invoice.id },
    });
    expect(events).toHaveLength(1);
  });

  it('a cross-tenant refund cannot see another org payment (404)', async () => {
    const { payment } = await seedCoursePurchase(otherTenant);
    await expect(
      svc(new RecordingRevoke()).refund(admin, { paymentId: payment.id, refundIntentKey: 'x' }),
    ).rejects.toMatchObject({ kind: 'not_found' });
  });
});
