import { describe, expect, it } from 'vitest';

import type { GstTaxInvoiceSnapshot } from '../domain/types';
import {
  FakeAllocator,
  FakeCreditNoteRepo,
  fakeIds,
  FakeSellerProfileRepo,
  FakeTaxInvoiceRepo,
  fixedClock,
  recordingAudit,
} from './fakes';
import { GstCreditNoteService } from './gst-credit-note.service';

const TENANT = 't1';
const BILLING_INVOICE = 'bi1';

const originalInvoice = (): GstTaxInvoiceSnapshot => ({
  id: 'inv1',
  tenantId: TENANT,
  billingInvoiceId: BILLING_INVOICE,
  subscriberId: 'buyer1',
  docType: 'tax_invoice',
  seriesId: 's1',
  seqValue: 1,
  number: 'INV/2026-27/000001',
  financialYear: '2026-27',
  invoiceDate: new Date('2026-06-20T00:00:00.000Z'),
  sellerGstin: '27ABCDE1234F1Z5',
  sellerStateCode: '27',
  sellerLegalName: 'Acme',
  buyerGstin: null,
  placeOfSupplyStateCode: '27',
  supplyType: 'intra_state',
  taxableCents: 10000,
  cgstCents: 900,
  sgstCents: 900,
  igstCents: 0,
  totalTaxCents: 1800,
  grandTotalCents: 11800,
  currency: 'INR',
  documentStatus: 'ready',
  documentKey: 'k',
  lines: [],
});

const make = () => {
  const invoices = new FakeTaxInvoiceRepo();
  invoices.invoices.push(originalInvoice());
  const creditNotes = new FakeCreditNoteRepo();
  const allocator = new FakeAllocator();
  const profiles = new FakeSellerProfileRepo();
  const audit = recordingAudit();
  const svc = new GstCreditNoteService(
    invoices,
    creditNotes,
    allocator,
    profiles,
    fixedClock('2026-06-21T00:00:00.000Z'),
    fakeIds,
    audit,
  );
  return { svc, creditNotes, audit };
};

describe('GstCreditNoteService (038, P3, FR-013)', () => {
  it('INV-8 / SC-005: refund → exactly one credit note reversing the same split + CRN number + event', async () => {
    const { svc, creditNotes, audit } = make();
    const cn = await svc.issueFromRefund({ tenantId: TENANT, billingInvoiceId: BILLING_INVOICE });
    expect(cn).not.toBeNull();
    expect(cn!.taxInvoiceId).toBe('inv1');
    expect(cn!.cgstCents).toBe(900);
    expect(cn!.sgstCents).toBe(900);
    expect(cn!.totalTaxCents).toBe(1800);
    expect(cn!.number).toBe('CRN/2026-27/000001'); // its own gap-free series
    expect(creditNotes.events).toContain('CreditNoteIssued');
    expect(audit.records.map((r) => r.action)).toContain('gst.credit_note.issued');
  });

  it('idempotent: a re-delivered refund produces no second credit note', async () => {
    const { svc, creditNotes } = make();
    const first = await svc.issueFromRefund({
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
    });
    const second = await svc.issueFromRefund({
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
    });
    expect(second!.id).toBe(first!.id);
    expect(creditNotes.notes).toHaveLength(1);
  });

  it('no original tax invoice → no credit note', async () => {
    const { svc } = make();
    const cn = await svc.issueFromRefund({ tenantId: TENANT, billingInvoiceId: 'unknown' });
    expect(cn).toBeNull();
  });
});
