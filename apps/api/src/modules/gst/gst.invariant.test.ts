import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { GstCreditNoteService } from './application/gst-credit-note.service';
import { GstFinalizationService } from './application/gst-finalization.service';
import { computeGst } from './domain/compute-gst';
import { PlaceOfSupplyUnknownError } from './domain/errors';
import type { SellerStatus } from './gst.defaults';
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

describe.skipIf(!hasTestDb)('GST safety invariants (038, Art. II — GATE)', () => {
  const db = createTestClient();
  const profiles = new PrismaSellerTaxProfileRepository();
  const rules = new PrismaProductTaxRuleRepository();
  const buyerDetails = new PrismaGstBuyerDetailsRepository();
  const invoices = new PrismaGstTaxInvoiceRepository();
  const creditNotes = new PrismaGstCreditNoteRepository();
  const allocator = new PrismaInvoiceNumberAllocator();
  const billing = new PrismaBillingInvoiceReader();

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

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedSeller = (
    tenantId: string,
    stateCode: string | null = '27',
    status: SellerStatus = 'registered',
  ) =>
    profiles.upsert({
      id: randomUUID(),
      tenantId,
      status,
      gstin: status === 'registered' ? '27ABCDE1234F1Z5' : null,
      registeredStateCode: stateCode,
      legalName: 'Acme Learning Pvt Ltd',
      numberTemplate: '{PREFIX}/{FY}/{NNNNNN}',
      invoicePrefix: 'INV',
      creditNotePrefix: 'CRN',
      billOfSupplyPrefix: 'BOS',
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

  const withPos = (tenantId: string, billingInvoiceId: string, stateCode: string) =>
    buyerDetails.upsert({
      id: randomUUID(),
      tenantId,
      billingInvoiceId,
      buyerGstin: null,
      placeOfSupplyStateCode: stateCode,
    });

  it('TAX-SPLIT-CORRECT (INV-1): CGST+SGST (intra) or IGST (inter) equals the computed tax', () => {
    for (const amount of [11800, 10000, 12345, 5, 99999]) {
      const intra = computeGst({
        grandTotalCents: amount,
        ratePpm: 180000,
        priceMode: 'inclusive',
        supplyType: 'intra_state',
      });
      const inter = computeGst({
        grandTotalCents: amount,
        ratePpm: 180000,
        priceMode: 'inclusive',
        supplyType: 'inter_state',
      });
      expect(intra.cgstCents + intra.sgstCents).toBe(intra.totalTaxCents);
      expect(inter.igstCents).toBe(inter.totalTaxCents);
      expect(intra.totalTaxCents).toBe(inter.totalTaxCents); // both methods, same total
    }
  });

  it('NO-REPRICE (INV-2): finalizing an inclusive invoice never changes the buyer grand total', async () => {
    const tenantId = randomUUID();
    const buyerId = randomUUID();
    await seedSeller(tenantId, '27');
    const billingInvoiceId = await seedPaidInvoice(tenantId, buyerId, 9999);
    await withPos(tenantId, billingInvoiceId, '27');
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    expect(inv!.grandTotalCents).toBe(9999);
    expect(inv!.taxableCents + inv!.totalTaxCents).toBe(9999);
  });

  it('NO-INVOICE-WITHOUT-PLACE-OF-SUPPLY (INV-3, fail-closed): blocked, no number allocated', async () => {
    const tenantId = randomUUID();
    const buyerId = randomUUID();
    await seedSeller(tenantId, null); // registered, no state, no buyer POS → indeterminate
    const billingInvoiceId = await seedPaidInvoice(tenantId, buyerId);
    await expect(
      finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId }),
    ).rejects.toBeInstanceOf(PlaceOfSupplyUnknownError);
    expect(await db.gstTaxInvoice.count({ where: { tenantId } })).toBe(0);
    expect(await db.invoiceNumberSeries.count({ where: { tenantId } })).toBe(0);
  });

  it('GAPLESS-INVOICE-NUMBERS (INV-4, SC-004): concurrent finalizations get a gap-free unique series', async () => {
    const tenantId = randomUUID();
    await seedSeller(tenantId, '27');
    const N = 20;
    const billingIds = await Promise.all(
      Array.from({ length: N }, async () => {
        const buyerId = randomUUID();
        const bi = await seedPaidInvoice(tenantId, buyerId);
        await withPos(tenantId, bi, '27');
        return bi;
      }),
    );
    await Promise.all(
      billingIds.map((billingInvoiceId) =>
        finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId }),
      ),
    );
    const rows = await db.gstTaxInvoice.findMany({
      where: { tenantId },
      select: { seqValue: true, number: true },
    });
    const seqs = rows.map((r) => r.seqValue).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: N }, (_, i) => i + 1)); // contiguous 1..N
    expect(new Set(rows.map((r) => r.number)).size).toBe(N); // no duplicate human numbers
  });

  it('ONE-INVOICE-PER-SETTLEMENT (INV-6): re-finalization is a no-op', async () => {
    const tenantId = randomUUID();
    const buyerId = randomUUID();
    await seedSeller(tenantId, '27');
    const billingInvoiceId = await seedPaidInvoice(tenantId, buyerId);
    await withPos(tenantId, billingInvoiceId, '27');
    await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    expect(await db.gstTaxInvoice.count({ where: { tenantId, billingInvoiceId } })).toBe(1);
  });

  it('ISSUED-IMMUTABLE (INV-7): finalize allocates a number+date that the render step never alters', async () => {
    const tenantId = randomUUID();
    const buyerId = randomUUID();
    await seedSeller(tenantId, '27');
    const billingInvoiceId = await seedPaidInvoice(tenantId, buyerId);
    await withPos(tenantId, billingInvoiceId, '27');
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    await invoices.setDocument(tenantId, inv!.id, 'ready', 'k');
    const after = await db.gstTaxInvoice.findUnique({ where: { id: inv!.id } });
    expect(after!.number).toBe(inv!.number);
    expect(after!.invoiceDate.toISOString()).toBe(inv!.invoiceDate.toISOString());
    expect(after!.totalTaxCents).toBe(inv!.totalTaxCents);
    expect(after!.documentStatus).toBe('ready'); // only the document fields moved
  });

  it('CREDIT-NOTE-REVERSES (INV-8): a credit note reverses the same split with its own CRN series', async () => {
    const tenantId = randomUUID();
    const buyerId = randomUUID();
    await seedSeller(tenantId, '27');
    const billingInvoiceId = await seedPaidInvoice(tenantId, buyerId);
    await withPos(tenantId, billingInvoiceId, '27');
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    const cn = await creditNoteSvc.issueFromRefund({ tenantId, billingInvoiceId });
    expect(cn!.cgstCents).toBe(inv!.cgstCents);
    expect(cn!.sgstCents).toBe(inv!.sgstCents);
    expect(cn!.igstCents).toBe(inv!.igstCents);
    expect(cn!.totalTaxCents).toBe(inv!.totalTaxCents);
    expect(cn!.number.startsWith('CRN/')).toBe(true);
  });

  it('BILL-OF-SUPPLY-NO-TAX (INV-9): unregistered seller → zero tax, no split, BOS heading', async () => {
    const tenantId = randomUUID();
    const buyerId = randomUUID();
    await seedSeller(tenantId, null, 'unregistered');
    const billingInvoiceId = await seedPaidInvoice(tenantId, buyerId);
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    expect(inv!.docType).toBe('bill_of_supply');
    expect(inv!.totalTaxCents).toBe(0);
    expect(inv!.cgstCents + inv!.sgstCents + inv!.igstCents).toBe(0);
    expect(inv!.number.startsWith('BOS/')).toBe(true);
  });

  it('TENANT-ISOLATION (INV-10): no cross-org read of an invoice or credit note', async () => {
    const tenantId = randomUUID();
    const buyerId = randomUUID();
    await seedSeller(tenantId, '27');
    const billingInvoiceId = await seedPaidInvoice(tenantId, buyerId);
    await withPos(tenantId, billingInvoiceId, '27');
    const inv = await finalizer.finalizeFromPaidInvoice({ tenantId, billingInvoiceId });
    const cn = await creditNoteSvc.issueFromRefund({ tenantId, billingInvoiceId });
    const other = randomUUID();
    expect(await invoices.findById(other, inv!.id)).toBeNull();
    expect(await creditNotes.findById(other, cn!.id)).toBeNull();
    expect(await invoices.findByBillingInvoice(other, billingInvoiceId)).toBeNull();
  });
});
