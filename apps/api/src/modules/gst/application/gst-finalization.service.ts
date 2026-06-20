import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { computeGst } from '../domain/compute-gst';
import { GstInvalidStateError, PlaceOfSupplyUnknownError } from '../domain/errors';
import { indianFinancialYear } from '../domain/financial-year';
import { formatInvoiceNumber } from '../domain/format-invoice-number';
import type {
  BillingInvoiceReader,
  GstBuyerDetailsRepository,
  GstTaxInvoiceRepository,
  InvoiceNumberAllocatorPort,
  ProductTaxRuleRepository,
  SellerTaxProfileRepository,
  TxClient,
} from '../domain/ports';
import { resolvePlaceOfSupply, supplyTypeFor } from '../domain/resolve-place-of-supply';
import type { GstTaxInvoiceSnapshot } from '../domain/types';
import { type DocType, GST_DEFAULTS, type SupplyType } from '../gst.defaults';
import {
  BILLING_INVOICE_READER,
  GST_BUYER_DETAILS_REPOSITORY,
  GST_TAX_INVOICE_REPOSITORY,
  INVOICE_NUMBER_ALLOCATOR,
  PRODUCT_TAX_RULE_REPOSITORY,
  SELLER_TAX_PROFILE_REPOSITORY,
} from '../gst.tokens';

/**
 * Finalize a settled 029 invoice into a compliant GST tax invoice (038, P1). Single subscriber of
 * `BillingInvoicePaid`. Resolves the seller profile + product rule + captured buyer details, resolves
 * place-of-supply FAIL-CLOSED (INV-3), computes the CGST/SGST or IGST split (INV-1), allocates a gap-free
 * FY-bounded number inside the persisting transaction (INV-4/5 — a rollback consumes no number), persists
 * the immutable invoice + line, audits, and appends `TaxInvoiceFinalized` for the renderer. An
 * unregistered/exempt seller produces a zero-tax Bill of Supply from its own series (INV-9). The grand
 * total equals 029's recorded amount — adding tax never re-prices the buyer (INV-2).
 */
@Injectable()
export class GstFinalizationService {
  constructor(
    @Inject(SELLER_TAX_PROFILE_REPOSITORY)
    private readonly profiles: SellerTaxProfileRepository,
    @Inject(PRODUCT_TAX_RULE_REPOSITORY)
    private readonly rules: ProductTaxRuleRepository,
    @Inject(GST_BUYER_DETAILS_REPOSITORY)
    private readonly buyerDetails: GstBuyerDetailsRepository,
    @Inject(GST_TAX_INVOICE_REPOSITORY)
    private readonly invoices: GstTaxInvoiceRepository,
    @Inject(INVOICE_NUMBER_ALLOCATOR)
    private readonly allocator: InvoiceNumberAllocatorPort,
    @Inject(BILLING_INVOICE_READER)
    private readonly billing: BillingInvoiceReader,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async finalizeFromPaidInvoice(input: {
    tenantId: string;
    billingInvoiceId: string;
  }): Promise<GstTaxInvoiceSnapshot | null> {
    const { tenantId, billingInvoiceId } = input;

    // Idempotency: a re-delivered event finds the existing invoice and is a no-op (INV-6).
    const already = await this.invoices.findByBillingInvoice(tenantId, billingInvoiceId);
    if (already) return already;

    const billingInvoice = await this.billing.find(tenantId, billingInvoiceId);
    if (!billingInvoice || billingInvoice.status !== 'paid') return null;

    const profile = await this.profiles.findByTenant(tenantId);
    const registered = profile?.status === 'registered';
    const isBillOfSupply = !registered; // unregistered/exempt → Bill of Supply (INV-9)

    const now = this.clock.now();
    const fy = indianFinancialYear(now);

    const courseId = billingInvoice.courseId;
    const rule = courseId !== null ? await this.rules.find(tenantId, courseId) : null;
    const ratePpm = isBillOfSupply ? 0 : (rule?.ratePpm ?? GST_DEFAULTS.RATE_PPM);
    const hsnSac = rule?.hsnSac ?? GST_DEFAULTS.SAC;
    const priceMode = rule?.priceMode ?? 'inclusive';

    // Place-of-supply (FAIL-CLOSED, FR-003): buyer GSTIN state → captured billing state → buyer-org
    // (the org's registered state, same-org as the seller in this single-tenant model).
    const captured = await this.buyerDetails.find(tenantId, billingInvoiceId);
    let placeOfSupply: string;
    let supplyType: SupplyType;
    let sellerStateCode: string | null;
    let sellerGstin: string | null;

    if (isBillOfSupply) {
      // A bill of supply carries no GST split; POS is recorded best-effort for the document but is not
      // tax-bearing, so it never fails closed (no tax is charged either way).
      const pos = resolvePlaceOfSupply(
        captured?.buyerGstin,
        captured?.placeOfSupplyStateCode,
        profile?.registeredStateCode,
      );
      placeOfSupply = pos.resolved ? pos.stateCode : '';
      supplyType = 'none';
      sellerStateCode = profile?.registeredStateCode ?? null;
      sellerGstin = null;
    } else {
      sellerStateCode = profile?.registeredStateCode ?? null;
      sellerGstin = profile?.gstin ?? null;
      const pos = resolvePlaceOfSupply(
        captured?.buyerGstin,
        captured?.placeOfSupplyStateCode,
        sellerStateCode,
      );
      if (!pos.resolved || sellerStateCode === null) throw new PlaceOfSupplyUnknownError();
      placeOfSupply = pos.stateCode;
      supplyType = supplyTypeFor(sellerStateCode, placeOfSupply);
    }

    const grandTotalCents = billingInvoice.amountCents; // INV-2 no-reprice
    const tax = computeGst({ grandTotalCents, ratePpm, priceMode, supplyType });

    const docType: DocType = isBillOfSupply ? 'bill_of_supply' : 'tax_invoice';
    const prefix = isBillOfSupply
      ? (profile?.billOfSupplyPrefix ?? GST_DEFAULTS.BILL_OF_SUPPLY_PREFIX)
      : (profile?.invoicePrefix ?? GST_DEFAULTS.INVOICE_PREFIX);
    const template = profile?.numberTemplate ?? GST_DEFAULTS.NUMBER_TEMPLATE;

    const invoiceId = this.ids.uuid();
    const lineId = this.ids.uuid();

    // The allocator runs inside the repo's persisting transaction; we pass it as a callback so a
    // rolled-back insert (e.g. a duplicate settlement) consumes no number (INV-3/4).
    const allocate = (tx: TxClient): Promise<{ seriesId: string; seqValue: number }> =>
      this.allocator.allocate(tx, tenantId, isBillOfSupply ? 'bill_of_supply' : docType, fy);

    const persisted = await this.invoices.create({
      allocate,
      buildInvoice: ({ seriesId, seqValue }) => ({
        id: invoiceId,
        tenantId,
        billingInvoiceId,
        subscriberId: billingInvoice.subscriberId,
        docType,
        seriesId,
        seqValue,
        number: formatInvoiceNumber(template, { prefix, fy, seq: seqValue }),
        financialYear: fy,
        invoiceDate: now,
        sellerGstin,
        sellerStateCode,
        sellerLegalName: profile?.legalName ?? '',
        buyerGstin: captured?.buyerGstin ?? null,
        placeOfSupplyStateCode: placeOfSupply,
        supplyType,
        taxableCents: tax.taxableCents,
        cgstCents: tax.cgstCents,
        sgstCents: tax.sgstCents,
        igstCents: tax.igstCents,
        totalTaxCents: tax.totalTaxCents,
        grandTotalCents,
        currency: billingInvoice.currency,
      }),
      line: {
        id: lineId,
        description: courseId !== null ? `Course ${courseId}` : billingInvoice.kind,
        hsnSac,
        ratePpm,
        priceMode,
        lineGrandTotalCents: grandTotalCents,
        taxableCents: tax.taxableCents,
        cgstCents: tax.cgstCents,
        sgstCents: tax.sgstCents,
        igstCents: tax.igstCents,
      },
    });

    if (!persisted) {
      // P2002 on insert. Either a genuine idempotency race (the SAME billing invoice was already
      // finalized → return the winner, INV-6), OR a human-readable number collision for a DIFFERENT
      // billing invoice (misconfigured series, e.g. {FY} omitted so two FYs render the same number).
      // The latter must FAIL LOUD (038 review) so the job DLQs instead of silently dropping a
      // compliant invoice.
      const winner = await this.invoices.findByBillingInvoice(tenantId, billingInvoiceId);
      if (winner) return winner;
      throw new GstInvalidStateError(
        'invoice number collision for a distinct billing invoice — check the seller numberTemplate/prefixes (series must stay FY-bounded and distinct)',
      );
    }

    await this.audit.record({
      action: 'gst.invoice.finalized',
      tenantId,
      resource: 'gst_tax_invoice',
      resourceId: persisted.id,
      metadata: {
        number: persisted.number,
        docType,
        taxableCents: persisted.taxableCents,
        totalTaxCents: persisted.totalTaxCents,
      },
      occurredAt: now,
    });

    return persisted;
  }
}
