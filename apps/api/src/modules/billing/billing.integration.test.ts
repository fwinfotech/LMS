import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { BillingEntitlementService, BillingGrantHooks, BillingService } from './billing.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-14T00:00:00.000Z');
const clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };

describe.skipIf(!hasTestDb)('BillingService (029)', () => {
  const db = createTestClient();
  const svc = new BillingService(new PolicyService(), clock, audit, new BillingGrantHooks());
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
});
