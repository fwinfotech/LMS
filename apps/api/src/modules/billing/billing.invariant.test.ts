import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { type AuditRecordPort, ConflictError, ForbiddenError } from '@repo/shared-kernel';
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
const days = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);

describe.skipIf(!hasTestDb)('billing safety invariants (Art. II/X/IV — GATE)', () => {
  const db = createTestClient();
  const svc = new BillingService(
    new PolicyService(),
    clock,
    audit,
    new BillingGrantHooks(),
    new BillingCouponHooks(),
  );
  const ent = new BillingEntitlementService(clock);
  const tenantId = randomUUID();
  const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('EXACTLY-ONCE: settling twice with the same idempotency key charges once', async () => {
    const courseId = randomUUID();
    const buyer: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await svc.setProduct(admin, { courseId, priceCents: 2500 });
    const invoice = await svc.checkoutCourse(buyer, courseId);

    const first = await svc.pay({
      tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'dup',
      amountCents: 2500,
    });
    const second = await svc.pay({
      tenantId,
      invoiceId: invoice.id,
      idempotencyKey: 'dup',
      amountCents: 2500,
    });

    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.paymentId).toBe(first.paymentId);
    expect(await db.billingPayment.count({ where: { invoiceId: invoice.id } })).toBe(1); // charged once
  });

  it('AMOUNT-INTEGRITY: a payment whose amount differs from the invoice is rejected (no charge)', async () => {
    const courseId = randomUUID();
    const buyer: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await svc.setProduct(admin, { courseId, priceCents: 2500 });
    const invoice = await svc.checkoutCourse(buyer, courseId);

    await expect(
      svc.pay({ tenantId, invoiceId: invoice.id, idempotencyKey: 'x', amountCents: 1 }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await db.billingPayment.count()).toBe(0);
  });

  it('PAYWALL: a paid course is denied without entitlement and an expired subscription does not grant it', async () => {
    const courseId = randomUUID();
    const account = randomUUID();
    await svc.setProduct(admin, { courseId, priceCents: 100 });
    expect(await ent.isEntitled(tenantId, account, courseId)).toBe(false);

    const plan = await db.billingPlan.create({
      data: { tenantId, name: 'Lapsed', priceCents: 1, coversAllCourses: true },
    });
    await db.billingSubscription.create({
      data: {
        tenantId,
        subscriberId: account,
        planId: plan.id,
        status: 'active',
        currentPeriodEnd: days(-1),
      },
    });
    expect(await ent.isEntitled(tenantId, account, courseId)).toBe(false); // expired period → no access
  });

  it('TENANT-ISOLATED: a subscription in another org never grants entitlement here', async () => {
    const courseId = randomUUID();
    const account = randomUUID();
    await svc.setProduct(admin, { courseId, priceCents: 100 });
    const otherTenant = randomUUID();
    const plan = await db.billingPlan.create({
      data: { tenantId: otherTenant, name: 'Other', priceCents: 1, coversAllCourses: true },
    });
    await db.billingSubscription.create({
      data: {
        tenantId: otherTenant,
        subscriberId: account,
        planId: plan.id,
        status: 'active',
        currentPeriodEnd: days(30),
      },
    });
    expect(await ent.isEntitled(tenantId, account, courseId)).toBe(false);
  });

  it('AUTHZ: a learner cannot create products or plans', async () => {
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(
      svc.setProduct(learner, { courseId: randomUUID(), priceCents: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.createPlan(learner, { name: 'x', priceCents: 1 })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
