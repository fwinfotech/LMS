import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import {
  BillingCouponHooks,
  BillingEntitlementService,
  BillingGrantHooks,
  BillingService,
} from './billing.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-14T00:00:00.000Z');
const clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };

describe.skipIf(!hasTestDb)('BillingService (029)', () => {
  const db = createTestClient();
  const svc = new BillingService(
    new PolicyService(),
    clock,
    audit,
    new BillingGrantHooks(),
    new BillingCouponHooks(),
  );
  const ent = new BillingEntitlementService(clock);
  const admin: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'org_admin' };
  const learner = (): Principal => ({
    accountId: randomUUID(),
    tenantId: admin.tenantId,
    role: 'learner',
  });

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('course purchase: checkout opens an invoice, payment settles it and grants entitlement', async () => {
    const courseId = randomUUID();
    const buyer = learner();
    await svc.setProduct(admin, { courseId, priceCents: 4999 });

    expect(await ent.isEntitled(buyer.tenantId, buyer.accountId, courseId)).toBe(false); // paid, unpaid → denied

    const invoice = await svc.checkoutCourse(buyer, courseId);
    expect(invoice.status).toBe('open');
    expect(await svc.checkoutCourse(buyer, courseId)).toMatchObject({ id: invoice.id }); // reuses open invoice

    const res = await svc.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'k1',
      amountCents: 4999,
    });
    expect(res).toMatchObject({ duplicate: false, invoiceStatus: 'paid' });
    expect(await ent.isEntitled(buyer.tenantId, buyer.accountId, courseId)).toBe(true);
  });

  it('subscription: settling a subscription invoice activates the subscription and covers its courses', async () => {
    const courseId = randomUUID();
    const buyer = learner();
    await svc.setProduct(admin, { courseId, priceCents: 1000 });
    const plan = await svc.createPlan(admin, {
      name: 'Pro',
      priceCents: 9900,
      coversAllCourses: true,
    });

    const invoice = await svc.checkoutSubscription(buyer, plan.id);
    await svc.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'sub1',
      amountCents: 9900,
    });

    expect(await ent.isEntitled(buyer.tenantId, buyer.accountId, courseId)).toBe(true);
    const sub = await db.billingSubscription.findFirst({
      where: { subscriberId: buyer.accountId },
    });
    expect(sub?.status).toBe('active');
  });

  it('a free course (no product) is always entitled', async () => {
    expect(await ent.isEntitled(admin.tenantId, randomUUID(), randomUUID())).toBe(true);
  });

  // 038: settlement / refund announce on the outbox so the GST finalizer can derive a tax invoice / credit note.
  it('pay emits BillingInvoicePaid and refund emits BillingPaymentRefunded to the outbox', async () => {
    const courseId = randomUUID();
    const buyer = learner();
    await svc.setProduct(admin, { courseId, priceCents: 11800 });
    const invoice = await svc.checkoutCourse(buyer, courseId);

    await svc.pay({
      tenantId: buyer.tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'gst-emit',
      amountCents: 11800,
    });
    const paidEvents = await db.outboxEvent.findMany({
      where: { eventType: 'BillingInvoicePaid', aggregateId: invoice.id },
    });
    expect(paidEvents).toHaveLength(1);
    expect(paidEvents[0]?.payload).toMatchObject({
      billingInvoiceId: invoice.id,
      amountCents: 11800,
    });

    const refund = await svc.refund({ tenantId: buyer.tenantId, invoiceId: invoice.id });
    expect(refund.invoiceStatus).toBe('refunded');
    const refundEvents = await db.outboxEvent.findMany({
      where: { eventType: 'BillingPaymentRefunded', aggregateId: invoice.id },
    });
    expect(refundEvents).toHaveLength(1);

    // idempotent refund — no second event
    const again = await svc.refund({ tenantId: buyer.tenantId, invoiceId: invoice.id });
    expect(again.duplicate).toBe(true);
  });
});
