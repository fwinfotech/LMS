/**
 * Feature 024 — INVOICE-IMMUTABLE (SC-004). A raw UPDATE/DELETE on an ISSUED Invoice, a
 * CreditNote, or an InvoiceIrn row is refused BY THE DATABASE (the append-only triggers). A
 * credit note credits an invoice WITHOUT mutating the source invoice (the invoice byte-stays).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Prisma } from '@repo/database';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { issueInvoiceViaIssuer, seedGstProfile } from './billing-helpers.js';

describe('invoice/credit-note/IRN immutability — INVOICE-IMMUTABLE (SC-004)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    await seedGstProfile(h, org);
  });
  afterAll(async () => {
    await h.close();
  });

  it('a raw UPDATE on an ISSUED invoice is refused by the DB trigger', async () => {
    const invoiceId = await issueInvoiceViaIssuer(h, org);
    await expect(
      h.prisma.$executeRaw(
        Prisma.sql`UPDATE "Invoice" SET "totalMinor" = 0 WHERE "id" = ${invoiceId}`,
      ),
    ).rejects.toThrow(/immutable|append-only/i);
  });

  it('a raw DELETE on an ISSUED invoice is refused by the DB trigger', async () => {
    const invoiceId = await issueInvoiceViaIssuer(h, org);
    await expect(
      h.prisma.$executeRaw(
        Prisma.sql`DELETE FROM "Invoice" WHERE "id" = ${invoiceId}`,
      ),
    ).rejects.toThrow(/append-only/i);
  });

  it('a raw UPDATE/DELETE on a CreditNote is refused by the DB trigger', async () => {
    const invoiceId = await issueInvoiceViaIssuer(h, org);
    const { GstInvoicingService } = await import(
      '../src/billing/gst-invoicing.service.js'
    );
    const gst = h.app.get(GstInvoicingService);
    const invoice = await h.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const creditNoteId = await h.prisma.$transaction((tx) =>
      gst.issueCreditNote(tx, {
        organizationId: org.orgId,
        actorAccountId: org.owner.accountId,
        correlationId: 'cid-immutable-cn',
        invoice: {
          id: invoice.id,
          currency: invoice.currency,
          isInterState: invoice.isInterState,
          taxRatePercent: invoice.taxRatePercent,
          supplierGstin: invoice.supplierGstin,
          supplierStateCode: invoice.supplierStateCode,
          placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
        },
        lines: [{ description: 'Refund', quantity: 1, unitPriceMinor: 10000 }],
      }),
    );
    await expect(
      h.prisma.$executeRaw(
        Prisma.sql`UPDATE "credit_note" SET "totalMinor" = 0 WHERE "id" = ${creditNoteId}`,
      ),
    ).rejects.toThrow(/append-only/i);
    await expect(
      h.prisma.$executeRaw(
        Prisma.sql`DELETE FROM "credit_note" WHERE "id" = ${creditNoteId}`,
      ),
    ).rejects.toThrow(/append-only/i);
  });

  it('a raw UPDATE/DELETE on an InvoiceIrn is refused by the DB trigger', async () => {
    const invoiceId = await issueInvoiceViaIssuer(h, org);
    const irn = await h.prisma.invoiceIrn.create({
      data: {
        organizationId: org.orgId,
        invoiceId,
        irn: 'a'.repeat(64),
        ackNumber: '1234567890123456',
        ackDate: new Date(),
        signedQrPayload: 'qr',
        status: 'GENERATED',
      },
    });
    await expect(
      h.prisma.$executeRaw(
        Prisma.sql`UPDATE "invoice_irn" SET "status" = 'CANCELLED' WHERE "id" = ${irn.id}`,
      ),
    ).rejects.toThrow(/append-only/i);
    await expect(
      h.prisma.$executeRaw(
        Prisma.sql`DELETE FROM "invoice_irn" WHERE "id" = ${irn.id}`,
      ),
    ).rejects.toThrow(/append-only/i);
  });

  it('a credit note credits the invoice WITHOUT mutating the source invoice (byte-stable)', async () => {
    const invoiceId = await issueInvoiceViaIssuer(h, org);
    const before = await h.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const { GstInvoicingService } = await import(
      '../src/billing/gst-invoicing.service.js'
    );
    const gst = h.app.get(GstInvoicingService);
    await h.prisma.$transaction((tx) =>
      gst.issueCreditNote(tx, {
        organizationId: org.orgId,
        actorAccountId: org.owner.accountId,
        correlationId: 'cid-no-mutate',
        invoice: {
          id: before.id,
          currency: before.currency,
          isInterState: before.isInterState,
          taxRatePercent: before.taxRatePercent,
          supplierGstin: before.supplierGstin,
          supplierStateCode: before.supplierStateCode,
          placeOfSupplyStateCode: before.placeOfSupplyStateCode,
        },
        lines: [{ description: 'Partial refund', quantity: 1, unitPriceMinor: 5000 }],
      }),
    );
    const after = await h.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    // The invoice is unchanged (totals, number, tax — all byte-stable).
    expect(after.totalMinor).toBe(before.totalMinor);
    expect(after.taxAmountMinor).toBe(before.taxAmountMinor);
    expect(after.invoiceNumber).toBe(before.invoiceNumber);
    expect(after.cgstMinor).toBe(before.cgstMinor);
    // The credit note exists against it.
    const creditNotes = await h.prisma.creditNote.findMany({
      where: { invoiceId },
    });
    expect(creditNotes.length).toBeGreaterThanOrEqual(1);
  });
});
