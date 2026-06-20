import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { PolicyService } from '../auth/application/policy.service';
import { GstCreditNoteService } from './application/gst-credit-note.service';
import { GstFinalizationService } from './application/gst-finalization.service';
import { GstQueryService } from './application/gst-query.service';
import { LocalGstObjectStorage } from './infrastructure/gst-object-storage.adapter';
import {
  PrismaBillingInvoiceReader,
  PrismaGstBuyerDetailsRepository,
  PrismaProductTaxRuleRepository,
  PrismaSellerTaxProfileRepository,
} from './infrastructure/prisma-config.repositories';
import {
  PrismaGstCreditNoteRepository,
  PrismaGstTaxInvoiceRepository,
} from './infrastructure/prisma-gst-document.repositories';
import { PrismaInvoiceNumberAllocator } from './infrastructure/prisma-invoice-number-allocator';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-20T00:00:00.000Z');
const clock = { now: () => NOW };
const audit: AuditRecordPort = { record: async () => {} };
const ids = { uuid: () => randomUUID() };

describe.skipIf(!hasTestDb)('GST end-to-end (038)', () => {
  const db = createTestClient();
  const profiles = new PrismaSellerTaxProfileRepository();
  const rules = new PrismaProductTaxRuleRepository();
  const buyerDetails = new PrismaGstBuyerDetailsRepository();
  const invoices = new PrismaGstTaxInvoiceRepository();
  const creditNotes = new PrismaGstCreditNoteRepository();
  const allocator = new PrismaInvoiceNumberAllocator();
  const billing = new PrismaBillingInvoiceReader();
  const storage = new LocalGstObjectStorage();

  const finalizer = new GstFinalizationService(
    profiles,
    rules,
    buyerDetails,
    invoices,
    allocator,
    billing,
    clock,
    ids,
    audit,
  );
  const creditNoteSvc = new GstCreditNoteService(
    invoices,
    creditNotes,
    allocator,
    profiles,
    clock,
    ids,
    audit,
  );
  const query = new GstQueryService(invoices, creditNotes, storage, new PolicyService());

  const tenantId = randomUUID();
  const buyerId = randomUUID();
  const buyer: Principal = { accountId: buyerId, tenantId, role: 'learner' };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedRegisteredSeller = (stateCode = '27') =>
    profiles.upsert({
      id: randomUUID(),
      tenantId,
      status: 'registered',
      gstin: '27ABCDE1234F1Z5',
      registeredStateCode: stateCode,
      legalName: 'Acme Learning Pvt Ltd',
      numberTemplate: '{PREFIX}/{FY}/{NNNNNN}',
      invoicePrefix: 'INV',
      creditNotePrefix: 'CRN',
      billOfSupplyPrefix: 'BOS',
    });

  const seedPaidInvoice = async (amountCents = 11800, courseId = randomUUID()) => {
    const id = randomUUID();
    await db.billingInvoice.create({
      data: {
        id,
        tenantId,
        subscriberId: buyerId,
        kind: 'course',
        courseId,
        amountCents,
        currency: 'INR',
        status: 'paid',
      },
    });
    return id;
  };

  it('finalizes a paid invoice → intra-state split, GSTIN, HSN, gap-free number, audit, outbox event', async () => {
    await seedRegisteredSeller('27');
    const billingInvoiceId = await seedPaidInvoice();
    await buyerDetails.upsert({
      id: randomUUID(),
      tenantId,
      billingInvoiceId,
      buyerGstin: null,
      placeOfSupplyStateCode: '27',
    });

    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    expect(inv).not.toBeNull();
    expect(inv!.docType).toBe('tax_invoice');
    expect(inv!.supplyType).toBe('intra_state');
    expect(inv!.number).toBe('INV/2026-27/000001');
    expect(inv!.cgstCents + inv!.sgstCents).toBe(inv!.totalTaxCents);
    expect(inv!.sellerGstin).toBe('27ABCDE1234F1Z5');
    expect(inv!.lines[0]!.hsnSac).toBe('999293');

    const event = await db.outboxEvent.findFirst({ where: { eventType: 'TaxInvoiceFinalized' } });
    expect(event).not.toBeNull();
  });

  it('INV-6: re-delivery (re-finalize) produces no duplicate invoice or number', async () => {
    await seedRegisteredSeller('27');
    const billingInvoiceId = await seedPaidInvoice();
    await buyerDetails.upsert({
      id: randomUUID(),
      tenantId,
      billingInvoiceId,
      buyerGstin: null,
      placeOfSupplyStateCode: '27',
    });
    const a = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    const b = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    expect(b!.id).toBe(a!.id);
    expect(await db.gstTaxInvoice.count({ where: { tenantId, billingInvoiceId } })).toBe(1);
  });

  it('a refund produces a credit note reversing the same tax split with its own CRN number', async () => {
    await seedRegisteredSeller('27');
    const billingInvoiceId = await seedPaidInvoice();
    await buyerDetails.upsert({
      id: randomUUID(),
      tenantId,
      billingInvoiceId,
      buyerGstin: null,
      placeOfSupplyStateCode: '27',
    });
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    const cn = await creditNoteSvc.issueFromRefund({ tenantId, billingInvoiceId });
    expect(cn).not.toBeNull();
    expect(cn!.taxInvoiceId).toBe(inv!.id);
    expect(cn!.cgstCents).toBe(inv!.cgstCents);
    expect(cn!.sgstCents).toBe(inv!.sgstCents);
    expect(cn!.totalTaxCents).toBe(inv!.totalTaxCents);
    expect(cn!.number).toBe('CRN/2026-27/000001');
  });

  it('an unregistered seller produces a Bill of Supply with zero tax', async () => {
    await profiles.upsert({
      id: randomUUID(),
      tenantId,
      status: 'unregistered',
      gstin: null,
      registeredStateCode: null,
      legalName: 'Indie Tutor',
      numberTemplate: '{PREFIX}/{FY}/{NNNNNN}',
      invoicePrefix: 'INV',
      creditNotePrefix: 'CRN',
      billOfSupplyPrefix: 'BOS',
    });
    const billingInvoiceId = await seedPaidInvoice();
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    expect(inv!.docType).toBe('bill_of_supply');
    expect(inv!.totalTaxCents).toBe(0);
    expect(inv!.number).toBe('BOS/2026-27/000001');
  });

  it('the document lifecycle moves pending → ready with a stored key (read returns pending first)', async () => {
    await seedRegisteredSeller('27');
    const billingInvoiceId = await seedPaidInvoice();
    await buyerDetails.upsert({
      id: randomUUID(),
      tenantId,
      billingInvoiceId,
      buyerGstin: null,
      placeOfSupplyStateCode: '27',
    });
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });

    const pending = await query.getInvoiceDocument(buyer, inv!.id);
    expect(pending.status).toBe('pending');

    // simulate the worker render: store + flip ready
    const key = `gst/${tenantId}/invoices/${inv!.id}.txt`;
    await storage.put(key, Buffer.from('doc', 'utf8'), 'text/plain');
    await invoices.setDocument(tenantId, inv!.id, 'ready', key);

    const ready = await query.getInvoiceDocument(buyer, inv!.id);
    expect(ready.status).toBe('ready');
    expect(ready.downloadUrl).toContain('cdn.local');
  });

  it('INV-10 TENANT-ISOLATION: another tenant cannot read this invoice', async () => {
    await seedRegisteredSeller('27');
    const billingInvoiceId = await seedPaidInvoice();
    await buyerDetails.upsert({
      id: randomUUID(),
      tenantId,
      billingInvoiceId,
      buyerGstin: null,
      placeOfSupplyStateCode: '27',
    });
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    const otherTenantRead = await invoices.findById(randomUUID(), inv!.id);
    expect(otherTenantRead).toBeNull();
  });
});
