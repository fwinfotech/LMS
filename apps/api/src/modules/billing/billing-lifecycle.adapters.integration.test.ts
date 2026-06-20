import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { GstCreditNoteAdapter } from './refund/infrastructure/gst-credit-note.adapter';
import { PrismaBillingConfigRepository } from './renewal/infrastructure/prisma-renewal.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe.skipIf(!hasTestDb)('042 lifecycle adapters (T047)', () => {
  const db = createTestClient();
  const tenantId = randomUUID();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('GstCreditNoteAdapter returns null until 038 issues the credit note, then the CRN number', async () => {
    const adapter = new GstCreditNoteAdapter();
    const billingInvoiceId = randomUUID();
    expect(await adapter.refForInvoice(tenantId, billingInvoiceId)).toBeNull();

    // Simulate 038's worker raising the credit note for this invoice.
    const taxInvoice = await db.gstTaxInvoice.create({
      data: {
        tenantId,
        billingInvoiceId,
        subscriberId: randomUUID(),
        docType: 'tax_invoice',
        seriesId: randomUUID(),
        seqValue: 1,
        number: 'INV/2026-27/000001',
        financialYear: '2026-27',
        invoiceDate: new Date(),
        sellerStateCode: '29',
        sellerLegalName: 'Acme',
        placeOfSupplyStateCode: '29',
        supplyType: 'intra_state',
        taxableCents: 8475,
        cgstCents: 763,
        sgstCents: 762,
        igstCents: 0,
        totalTaxCents: 1525,
        grandTotalCents: 10000,
        currency: 'INR',
      },
    });
    await db.gstCreditNote.create({
      data: {
        tenantId,
        taxInvoiceId: taxInvoice.id,
        billingInvoiceId,
        seriesId: randomUUID(),
        seqValue: 1,
        number: 'CRN/2026-27/000001',
        financialYear: '2026-27',
        issueDate: new Date(),
        taxableCents: 8475,
        cgstCents: 763,
        sgstCents: 762,
        igstCents: 0,
        totalTaxCents: 1525,
        grandTotalCents: 10000,
        currency: 'INR',
      },
    });
    expect(await adapter.refForInvoice(tenantId, billingInvoiceId)).toBe('CRN/2026-27/000001');
    // Tenant isolation — another org sees nothing.
    expect(await adapter.refForInvoice(randomUUID(), billingInvoiceId)).toBeNull();
  });

  it('PrismaBillingConfigRepository lazily creates shipped defaults and updates', async () => {
    const repo = new PrismaBillingConfigRepository();
    const cfg = await repo.getOrCreate(tenantId);
    expect(cfg.graceDays).toBe(7);
    expect(cfg.retryDaysOffsets).toEqual([1, 3, 5]);
    expect(cfg.defaultCancelPolicy).toBe('end_of_period');
    expect(cfg.selfServiceRefundEnabled).toBe(false);
    const updated = await repo.update(tenantId, { graceDays: 10, selfServiceRefundEnabled: true });
    expect(updated.graceDays).toBe(10);
    expect(updated.selfServiceRefundEnabled).toBe(true);
    // idempotent get does not reset
    const reread = await repo.getOrCreate(tenantId);
    expect(reread.graceDays).toBe(10);
  });
});
