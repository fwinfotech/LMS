import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-20T00:00:00.000Z');

describe.skipIf(!hasTestDb)('042 schema/constraints (Art. IX)', () => {
  const db = createTestClient();
  const tenantId = randomUUID();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedPaidPayment = async () => {
    const invoice = await db.billingInvoice.create({
      data: {
        tenantId,
        subscriberId: randomUUID(),
        kind: 'course',
        courseId: randomUUID(),
        amountCents: 10000,
        currency: 'INR',
        status: 'paid',
        paidAt: NOW,
      },
    });
    const payment = await db.billingPayment.create({
      data: {
        tenantId,
        invoiceId: invoice.id,
        amountCents: 10000,
        currency: 'INR',
        status: 'succeeded',
        idempotencyKey: randomUUID(),
      },
    });
    return { invoice, payment };
  };

  it('the (tenantId, refundIntentKey) unique rejects a second refund (P2002)', async () => {
    const { invoice, payment } = await seedPaidPayment();
    const base = {
      tenantId,
      paymentId: payment.id,
      invoiceId: invoice.id,
      refundIntentKey: 'intent-1',
      amountCents: 5000,
      currency: 'INR',
      kind: 'partial',
      actorId: randomUUID(),
      createdAt: NOW,
    };
    await db.refund.create({ data: base });
    await expect(db.refund.create({ data: { ...base, amountCents: 3000 } })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('the refund append-only trigger rejects UPDATE of a non-creditNoteRef column and any DELETE', async () => {
    const { invoice, payment } = await seedPaidPayment();
    const refund = await db.refund.create({
      data: {
        tenantId,
        paymentId: payment.id,
        invoiceId: invoice.id,
        refundIntentKey: 'r-imm',
        amountCents: 5000,
        currency: 'INR',
        kind: 'partial',
        actorId: randomUUID(),
        createdAt: NOW,
      },
    });
    // Mutating amount is blocked.
    await expect(
      db.refund.update({ where: { id: refund.id }, data: { amountCents: 1 } }),
    ).rejects.toBeTruthy();
    // Deleting is blocked.
    await expect(db.refund.delete({ where: { id: refund.id } })).rejects.toBeTruthy();
    // The one-time creditNoteRef stamp IS permitted.
    await db.refund.update({
      where: { id: refund.id },
      data: { creditNoteRef: 'CRN/2026-27/0001' },
    });
    const after = await db.refund.findUnique({ where: { id: refund.id } });
    expect(after?.creditNoteRef).toBe('CRN/2026-27/0001');
  });

  it('the (tenantId, subscriptionId, status) unique allows one in-flight dunning cycle', async () => {
    const subscriptionId = randomUUID();
    const base = {
      tenantId,
      subscriptionId,
      status: 'dunning',
      firstFailedAt: NOW,
      graceEndsAt: new Date(NOW.getTime() + 7 * 86400000),
    };
    await db.subscriptionDunning.create({ data: base });
    await expect(db.subscriptionDunning.create({ data: base })).rejects.toMatchObject({
      code: 'P2002',
    });
    // A recovered cycle for the same subscription is allowed (different status).
    await db.subscriptionDunning.create({ data: { ...base, status: 'recovered' } });
    expect(await db.subscriptionDunning.count({ where: { subscriptionId } })).toBe(2);
  });

  it('billing_config is unique per tenant', async () => {
    await db.billingConfig.create({ data: { tenantId } });
    await expect(db.billingConfig.create({ data: { tenantId } })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('a renewal invoice is at-most-once per (subscription, periodIndex)', async () => {
    const subscriptionId = randomUUID();
    const base = {
      tenantId,
      subscriberId: randomUUID(),
      kind: 'renewal',
      subscriptionId,
      periodIndex: 1,
      amountCents: 9900,
      currency: 'INR',
    };
    await db.billingInvoice.create({ data: base });
    await expect(db.billingInvoice.create({ data: base })).rejects.toMatchObject({ code: 'P2002' });
  });
});
