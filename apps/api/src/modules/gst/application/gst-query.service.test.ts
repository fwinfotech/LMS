import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { GstForbiddenError, GstNotFoundError } from '../domain/errors';
import type { GstTaxInvoiceSnapshot } from '../domain/types';
import { FakeCreditNoteRepo, FakeObjectStorage, FakeTaxInvoiceRepo } from './fakes';
import { GstQueryService } from './gst-query.service';

const TENANT = 't1';
const BUYER = 'buyer1';

const invoiceFor = (
  id: string,
  subscriberId: string,
  documentStatus: GstTaxInvoiceSnapshot['documentStatus'] = 'pending',
  documentKey: string | null = null,
): GstTaxInvoiceSnapshot => ({
  id,
  tenantId: TENANT,
  billingInvoiceId: `bi-${id}`,
  subscriberId,
  docType: 'tax_invoice',
  seriesId: 's1',
  seqValue: 1,
  number: `INV/2026-27/00000${id}`,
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
  documentStatus,
  documentKey,
  lines: [
    {
      id: 'l1',
      description: 'Course c1',
      hsnSac: '999293',
      ratePpm: 180000,
      priceMode: 'inclusive',
      lineGrandTotalCents: 11800,
      taxableCents: 10000,
      cgstCents: 900,
      sgstCents: 900,
      igstCents: 0,
    },
  ],
});

const make = () => {
  const invoices = new FakeTaxInvoiceRepo();
  const creditNotes = new FakeCreditNoteRepo();
  const storage = new FakeObjectStorage();
  const svc = new GstQueryService(invoices, creditNotes, storage, new PolicyService());
  return { svc, invoices, creditNotes, storage };
};

const buyer: Principal = { accountId: BUYER, tenantId: TENANT, role: 'learner' };
const otherBuyer: Principal = { accountId: 'other', tenantId: TENANT, role: 'learner' };
const admin: Principal = { accountId: 'admin', tenantId: TENANT, role: 'org_admin' };

describe('GstQueryService (038, P1/P4)', () => {
  it('a buyer lists only their own invoices; an admin lists org-wide', async () => {
    const { svc, invoices } = make();
    invoices.invoices.push(invoiceFor('1', BUYER), invoiceFor('2', 'someoneElse'));
    const mine = await svc.listInvoices(buyer);
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]!.id).toBe('1');
    const all = await svc.listInvoices(admin);
    expect(all.items).toHaveLength(2);
  });

  it('list paginates', async () => {
    const { svc, invoices } = make();
    for (let i = 0; i < 5; i++) invoices.invoices.push(invoiceFor(String(i), BUYER));
    const page1 = await svc.listInvoices(buyer, { page: 1, pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBe(5);
  });

  it('full view carries the FR-012 fields with INR formatting', async () => {
    const { svc, invoices } = make();
    invoices.invoices.push(invoiceFor('1', BUYER));
    const view = await svc.getInvoice(buyer, '1');
    expect(view.heading).toBe('Tax Invoice');
    expect(view.seller.gstin).toBe('27ABCDE1234F1Z5');
    expect(view.lines[0]!.hsnSac).toBe('999293');
    expect(view.grandTotalFormatted).toMatch(/₹/);
    expect(view.cgstCents + view.sgstCents).toBe(view.totalTaxCents);
  });

  it('SC-006: a pending document returns pending — never an error', async () => {
    const { svc, invoices } = make();
    invoices.invoices.push(invoiceFor('1', BUYER, 'pending'));
    const doc = await svc.getInvoiceDocument(buyer, '1');
    expect(doc.status).toBe('pending');
    expect(doc.retryAfterMs).toBeGreaterThan(0);
  });

  it('a ready document returns a signed download url', async () => {
    const { svc, invoices } = make();
    invoices.invoices.push(invoiceFor('1', BUYER, 'ready', 'gst/t1/invoices/1.txt'));
    const doc = await svc.getInvoiceDocument(buyer, '1');
    expect(doc.status).toBe('ready');
    expect(doc.downloadUrl).toContain('cdn.local');
  });

  it('INV-10: a different buyer cannot read the invoice', async () => {
    const { svc, invoices } = make();
    invoices.invoices.push(invoiceFor('1', BUYER));
    await expect(svc.getInvoice(otherBuyer, '1')).rejects.toBeInstanceOf(GstForbiddenError);
  });

  it('unknown invoice → not found', async () => {
    const { svc } = make();
    await expect(svc.getInvoice(buyer, 'nope')).rejects.toBeInstanceOf(GstNotFoundError);
  });
});
