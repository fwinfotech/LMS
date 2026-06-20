import { describe, expect, it } from 'vitest';

import { PlaceOfSupplyUnknownError } from '../domain/errors';
import type { SellerTaxProfileSnapshot } from '../domain/types';
import {
  FakeAllocator,
  FakeBillingReader,
  FakeBuyerDetailsRepo,
  fakeIds,
  FakeProductRuleRepo,
  FakeSellerProfileRepo,
  FakeTaxInvoiceRepo,
  fixedClock,
  recordingAudit,
} from './fakes';
import { GstFinalizationService } from './gst-finalization.service';

const TENANT = 't1';
const BUYER = 'buyer1';
const BILLING_INVOICE = 'bi1';
const COURSE = 'c1';

const registeredProfile = (stateCode: string | null): SellerTaxProfileSnapshot => ({
  id: 'p1',
  tenantId: TENANT,
  status: 'registered',
  gstin: '27ABCDE1234F1Z5',
  registeredStateCode: stateCode,
  legalName: 'Acme Learning Pvt Ltd',
  numberTemplate: '{PREFIX}/{FY}/{NNNNNN}',
  invoicePrefix: 'INV',
  creditNotePrefix: 'CRN',
  billOfSupplyPrefix: 'BOS',
});

const make = (opts: { profile?: SellerTaxProfileSnapshot | null; amountCents?: number } = {}) => {
  const profiles = new FakeSellerProfileRepo();
  if (opts.profile) profiles.seed(opts.profile);
  const rules = new FakeProductRuleRepo();
  const buyerDetails = new FakeBuyerDetailsRepo();
  const invoices = new FakeTaxInvoiceRepo();
  const allocator = new FakeAllocator();
  const billing = new FakeBillingReader();
  billing.seed({
    id: BILLING_INVOICE,
    tenantId: TENANT,
    subscriberId: BUYER,
    kind: 'course',
    courseId: COURSE,
    amountCents: opts.amountCents ?? 11800,
    currency: 'INR',
    status: 'paid',
  });
  const audit = recordingAudit();
  const svc = new GstFinalizationService(
    profiles,
    rules,
    buyerDetails,
    invoices,
    allocator,
    billing,
    fixedClock('2026-06-20T00:00:00.000Z'),
    fakeIds,
    audit,
  );
  return { svc, profiles, rules, buyerDetails, invoices, allocator, billing, audit };
};

describe('GstFinalizationService (038, P1)', () => {
  it('registered seller, intra-state → tax invoice with CGST/SGST split + number + audit + event', async () => {
    const { svc, buyerDetails, invoices, audit } = make({ profile: registeredProfile('27') });
    // buyer in the same state (27) → intra-state
    buyerDetails.seed({
      id: 'b1',
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
      buyerGstin: null,
      placeOfSupplyStateCode: '27',
    });
    const inv = await svc.finalizeFromPaidInvoice({
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
    });
    expect(inv).not.toBeNull();
    expect(inv!.docType).toBe('tax_invoice');
    expect(inv!.supplyType).toBe('intra_state');
    expect(inv!.number).toBe('INV/2026-27/000001');
    expect(inv!.cgstCents + inv!.sgstCents).toBe(inv!.totalTaxCents); // INV-1
    expect(inv!.igstCents).toBe(0);
    expect(inv!.sellerGstin).toBe('27ABCDE1234F1Z5');
    expect(inv!.lines[0]!.hsnSac).toBe('999293');
    expect(inv!.grandTotalCents).toBe(11800); // INV-2 no-reprice
    expect(invoices.events).toContain('TaxInvoiceFinalized');
    expect(audit.records.map((r) => r.action)).toContain('gst.invoice.finalized');
  });

  it('inter-state (buyer GSTIN in another state) → single IGST, no split', async () => {
    const { svc, buyerDetails } = make({ profile: registeredProfile('27') });
    buyerDetails.seed({
      id: 'b1',
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
      buyerGstin: '29ABCDE1234F1Z5', // state 29 ≠ seller 27
      placeOfSupplyStateCode: null,
    });
    const inv = await svc.finalizeFromPaidInvoice({
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
    });
    expect(inv!.supplyType).toBe('inter_state');
    expect(inv!.cgstCents).toBe(0);
    expect(inv!.sgstCents).toBe(0);
    expect(inv!.igstCents).toBe(inv!.totalTaxCents);
    expect(inv!.placeOfSupplyStateCode).toBe('29');
  });

  it('INV-3 FAIL-CLOSED: indeterminate POS blocks finalization and allocates no number', async () => {
    // registered seller but NO registered state and no buyer details → POS indeterminate
    const { svc, invoices, allocator } = make({ profile: registeredProfile(null) });
    await expect(
      svc.finalizeFromPaidInvoice({ tenantId: TENANT, billingInvoiceId: BILLING_INVOICE }),
    ).rejects.toBeInstanceOf(PlaceOfSupplyUnknownError);
    expect(invoices.invoices).toHaveLength(0);
    // no number consumed — the next successful allocate would still be #1
    const a = await allocator.allocate({} as never, TENANT, 'tax_invoice', '2026-27');
    expect(a.seqValue).toBe(1);
  });

  it('INV-2 NO-REPRICE: inclusive grand total equals 029 amount', async () => {
    const { svc, buyerDetails } = make({ profile: registeredProfile('27'), amountCents: 10000 });
    buyerDetails.seed({
      id: 'b1',
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
      buyerGstin: null,
      placeOfSupplyStateCode: '27',
    });
    const inv = await svc.finalizeFromPaidInvoice({
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
    });
    expect(inv!.grandTotalCents).toBe(10000);
    expect(inv!.taxableCents + inv!.totalTaxCents).toBe(10000);
  });

  it('INV-9 BILL-OF-SUPPLY: unregistered seller → bill of supply, zero tax, BOS series', async () => {
    const { svc } = make({
      profile: { ...registeredProfile('27'), status: 'unregistered', gstin: null },
    });
    const inv = await svc.finalizeFromPaidInvoice({
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
    });
    expect(inv!.docType).toBe('bill_of_supply');
    expect(inv!.totalTaxCents).toBe(0);
    expect(inv!.cgstCents + inv!.sgstCents + inv!.igstCents).toBe(0);
    expect(inv!.supplyType).toBe('none');
    expect(inv!.number).toBe('BOS/2026-27/000001');
    expect(inv!.sellerGstin).toBeNull();
  });

  it('INV-6 idempotent: a second finalization for the same settlement is a no-op', async () => {
    const { svc, buyerDetails, invoices } = make({ profile: registeredProfile('27') });
    buyerDetails.seed({
      id: 'b1',
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
      buyerGstin: null,
      placeOfSupplyStateCode: '27',
    });
    const first = await svc.finalizeFromPaidInvoice({
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
    });
    const second = await svc.finalizeFromPaidInvoice({
      tenantId: TENANT,
      billingInvoiceId: BILLING_INVOICE,
    });
    expect(second!.id).toBe(first!.id);
    expect(invoices.invoices).toHaveLength(1);
  });
});
