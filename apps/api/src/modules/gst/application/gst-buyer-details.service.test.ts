import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { GstForbiddenError, GstInvalidStateError, GstNotFoundError } from '../domain/errors';
import { FakeBillingReader, FakeBuyerDetailsRepo, fakeIds, FakeTaxInvoiceRepo } from './fakes';
import { GstBuyerDetailsService } from './gst-buyer-details.service';

const TENANT = 't1';
const BUYER = 'buyer1';
const BILLING_INVOICE = 'bi1';

const make = () => {
  const details = new FakeBuyerDetailsRepo();
  const invoices = new FakeTaxInvoiceRepo();
  const billing = new FakeBillingReader();
  billing.seed({
    id: BILLING_INVOICE,
    tenantId: TENANT,
    subscriberId: BUYER,
    kind: 'course',
    courseId: 'c1',
    amountCents: 11800,
    currency: 'INR',
    status: 'paid',
  });
  const svc = new GstBuyerDetailsService(details, invoices, billing, new PolicyService(), fakeIds);
  return { svc, details, invoices };
};

const buyer: Principal = { accountId: BUYER, tenantId: TENANT, role: 'learner' };
const stranger: Principal = { accountId: 'other', tenantId: TENANT, role: 'learner' };

describe('GstBuyerDetailsService (038, FR-003/005/019)', () => {
  it('the buyer sets their own GSTIN + place-of-supply', async () => {
    const { svc } = make();
    const saved = await svc.setBuyerDetails(buyer, BILLING_INVOICE, {
      buyerGstin: '29ABCDE1234F1Z5',
      placeOfSupplyStateCode: '29',
    });
    expect(saved.buyerGstin).toBe('29ABCDE1234F1Z5');
    expect(saved.placeOfSupplyStateCode).toBe('29');
  });

  it('a foreign buyer is refused', async () => {
    const { svc } = make();
    await expect(
      svc.setBuyerDetails(stranger, BILLING_INVOICE, { placeOfSupplyStateCode: '29' }),
    ).rejects.toBeInstanceOf(GstForbiddenError);
  });

  it('an unknown invoice → not found', async () => {
    const { svc } = make();
    await expect(
      svc.setBuyerDetails(buyer, 'nope', { placeOfSupplyStateCode: '29' }),
    ).rejects.toBeInstanceOf(GstNotFoundError);
  });

  it('INV-7: editing after finalization is rejected (issued-immutable)', async () => {
    const { svc, invoices } = make();
    invoices.invoices.push({
      id: 'inv1',
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
      subscriberId: BUYER,
      docType: 'tax_invoice',
      seriesId: 's1',
      seqValue: 1,
      number: 'INV/2026-27/000001',
      financialYear: '2026-27',
      invoiceDate: new Date(),
      sellerGstin: null,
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
      documentStatus: 'pending',
      documentKey: null,
      lines: [],
    });
    await expect(
      svc.setBuyerDetails(buyer, BILLING_INVOICE, { placeOfSupplyStateCode: '29' }),
    ).rejects.toBeInstanceOf(GstInvalidStateError);
  });
});
