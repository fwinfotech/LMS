import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { EventEnvelope } from '@repo/jobs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import {
  handleBillingInvoicePaid,
  handleBillingPaymentRefunded,
  handleGstDocumentRender,
} from './gst';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe.skipIf(!hasTestDb)('GST worker subscribers (038, Art. VII/XIV)', () => {
  const db = createTestClient();
  const onPaid = handleBillingInvoicePaid(db);
  const onRefund = handleBillingPaymentRefunded(db);
  const onRender = handleGstDocumentRender(db);

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedSeller = (tenantId: string, status = 'registered') =>
    db.sellerTaxProfile.create({
      data: {
        id: randomUUID(),
        tenantId,
        status,
        gstin: status === 'registered' ? '27ABCDE1234F1Z5' : null,
        registeredStateCode: status === 'registered' ? '27' : null,
        legalName: 'Acme Learning',
      },
    });

  const seedPaidInvoice = async (tenantId: string, subscriberId: string, amountCents = 11800) => {
    const id = randomUUID();
    await db.billingInvoice.create({
      data: {
        id,
        tenantId,
        subscriberId,
        kind: 'course',
        courseId: randomUUID(),
        amountCents,
        currency: 'INR',
        status: 'paid',
      },
    });
    return id;
  };

  const paidEnvelope = (
    tenantId: string,
    billingInvoiceId: string,
    rowId: string,
  ): EventEnvelope => ({
    envelopeVersion: 1,
    eventType: 'BillingInvoicePaid',
    aggregateType: 'BillingInvoice',
    aggregateId: billingInvoiceId,
    tenantId,
    correlationId: rowId,
    occurredAt: '2026-06-20T00:00:00.000Z',
    payload: { billingInvoiceId, tenantId },
  });

  it('BillingInvoicePaid finalizes a tax invoice exactly once, even on redelivery', async () => {
    const tenantId = randomUUID();
    const subscriberId = randomUUID();
    await seedSeller(tenantId);
    const billingInvoiceId = await seedPaidInvoice(tenantId, subscriberId);
    await db.gstBuyerDetails.create({
      data: { id: randomUUID(), tenantId, billingInvoiceId, placeOfSupplyStateCode: '27' },
    });
    const rowId = randomUUID();
    await onPaid(paidEnvelope(tenantId, billingInvoiceId, rowId));
    await onPaid(paidEnvelope(tenantId, billingInvoiceId, rowId)); // redelivery, same row id
    expect(await db.gstTaxInvoice.count({ where: { tenantId, billingInvoiceId } })).toBe(1);
    const inv = await db.gstTaxInvoice.findFirst({ where: { tenantId, billingInvoiceId } });
    expect(inv!.supplyType).toBe('intra_state');
    expect(inv!.cgstCents + inv!.sgstCents).toBe(inv!.totalTaxCents);
  });

  it('a redelivery past runOnce (new row id) still creates no duplicate (unique constraint)', async () => {
    const tenantId = randomUUID();
    const subscriberId = randomUUID();
    await seedSeller(tenantId);
    const billingInvoiceId = await seedPaidInvoice(tenantId, subscriberId);
    await db.gstBuyerDetails.create({
      data: { id: randomUUID(), tenantId, billingInvoiceId, placeOfSupplyStateCode: '27' },
    });
    await onPaid(paidEnvelope(tenantId, billingInvoiceId, randomUUID()));
    await onPaid(paidEnvelope(tenantId, billingInvoiceId, randomUUID()));
    expect(await db.gstTaxInvoice.count({ where: { tenantId, billingInvoiceId } })).toBe(1);
  });

  it('fail-closed: indeterminate place-of-supply finalizes nothing and consumes no number', async () => {
    const tenantId = randomUUID();
    const subscriberId = randomUUID();
    // registered seller but no state, no buyer details → POS indeterminate
    await db.sellerTaxProfile.create({
      data: {
        id: randomUUID(),
        tenantId,
        status: 'registered',
        gstin: '27ABCDE1234F1Z5',
        registeredStateCode: null,
        legalName: 'Acme',
      },
    });
    const billingInvoiceId = await seedPaidInvoice(tenantId, subscriberId);
    await onPaid(paidEnvelope(tenantId, billingInvoiceId, randomUUID()));
    expect(await db.gstTaxInvoice.count({ where: { tenantId } })).toBe(0);
    expect(await db.invoiceNumberSeries.count({ where: { tenantId } })).toBe(0);
  });

  it('refund raises a credit note reversing the split; document render flips status to ready', async () => {
    const tenantId = randomUUID();
    const subscriberId = randomUUID();
    await seedSeller(tenantId);
    const billingInvoiceId = await seedPaidInvoice(tenantId, subscriberId);
    await db.gstBuyerDetails.create({
      data: { id: randomUUID(), tenantId, billingInvoiceId, placeOfSupplyStateCode: '27' },
    });
    await onPaid(paidEnvelope(tenantId, billingInvoiceId, randomUUID()));
    const inv = await db.gstTaxInvoice.findFirst({ where: { tenantId, billingInvoiceId } });

    // render the invoice document
    const renderInvEnv: EventEnvelope = {
      envelopeVersion: 1,
      eventType: 'TaxInvoiceFinalized',
      aggregateType: 'GstTaxInvoice',
      aggregateId: inv!.id,
      tenantId,
      correlationId: randomUUID(),
      occurredAt: '2026-06-20T00:00:00.000Z',
      payload: {
        invoiceId: inv!.id,
        number: inv!.number,
        docType: inv!.docType,
        totalTaxCents: inv!.totalTaxCents,
      },
    };
    await onRender(renderInvEnv);
    const rendered = await db.gstTaxInvoice.findUnique({ where: { id: inv!.id } });
    expect(rendered!.documentStatus).toBe('ready');
    expect(rendered!.documentKey).toBeTruthy();

    // refund → credit note
    const refundEnv: EventEnvelope = {
      envelopeVersion: 1,
      eventType: 'BillingPaymentRefunded',
      aggregateType: 'BillingInvoice',
      aggregateId: billingInvoiceId,
      tenantId,
      correlationId: randomUUID(),
      occurredAt: '2026-06-21T00:00:00.000Z',
      payload: { billingInvoiceId, tenantId },
    };
    await onRefund(refundEnv);
    await onRefund(refundEnv); // idempotent
    const notes = await db.gstCreditNote.findMany({ where: { tenantId, billingInvoiceId } });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.cgstCents).toBe(inv!.cgstCents);
    expect(notes[0]!.totalTaxCents).toBe(inv!.totalTaxCents);
  });
});
