import type { DocType, DocumentStatus, PriceMode, SellerStatus, SupplyType } from '../gst.defaults';

export interface SellerTaxProfileSnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly status: SellerStatus;
  readonly gstin: string | null;
  readonly registeredStateCode: string | null;
  readonly legalName: string;
  readonly numberTemplate: string;
  readonly invoicePrefix: string;
  readonly creditNotePrefix: string;
  readonly billOfSupplyPrefix: string;
}

export interface ProductTaxRuleSnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly courseId: string;
  readonly ratePpm: number;
  readonly hsnSac: string;
  readonly priceMode: PriceMode;
}

export interface GstTaxInvoiceLineSnapshot {
  readonly id: string;
  readonly description: string;
  readonly hsnSac: string;
  readonly ratePpm: number;
  readonly priceMode: PriceMode;
  readonly lineGrandTotalCents: number;
  readonly taxableCents: number;
  readonly cgstCents: number;
  readonly sgstCents: number;
  readonly igstCents: number;
}

export interface GstTaxInvoiceSnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly billingInvoiceId: string;
  readonly subscriberId: string;
  readonly docType: DocType;
  readonly seriesId: string;
  readonly seqValue: number;
  readonly number: string;
  readonly financialYear: string;
  readonly invoiceDate: Date;
  readonly sellerGstin: string | null;
  readonly sellerStateCode: string | null;
  readonly sellerLegalName: string;
  readonly buyerGstin: string | null;
  readonly placeOfSupplyStateCode: string;
  readonly supplyType: SupplyType;
  readonly taxableCents: number;
  readonly cgstCents: number;
  readonly sgstCents: number;
  readonly igstCents: number;
  readonly totalTaxCents: number;
  readonly grandTotalCents: number;
  readonly currency: string;
  readonly documentStatus: DocumentStatus;
  readonly documentKey: string | null;
  readonly lines: readonly GstTaxInvoiceLineSnapshot[];
}

export interface GstCreditNoteSnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly taxInvoiceId: string;
  readonly billingInvoiceId: string;
  readonly seriesId: string;
  readonly seqValue: number;
  readonly number: string;
  readonly financialYear: string;
  readonly issueDate: Date;
  readonly taxableCents: number;
  readonly cgstCents: number;
  readonly sgstCents: number;
  readonly igstCents: number;
  readonly totalTaxCents: number;
  readonly grandTotalCents: number;
  readonly currency: string;
  readonly documentStatus: DocumentStatus;
  readonly documentKey: string | null;
}

export interface GstBuyerDetailsSnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly billingInvoiceId: string;
  readonly buyerGstin: string | null;
  readonly placeOfSupplyStateCode: string | null;
}

/** The minimal 029 BillingInvoice view the GST module reads (never mutates). */
export interface BillingInvoiceView {
  readonly id: string;
  readonly tenantId: string;
  readonly subscriberId: string;
  readonly kind: string;
  readonly courseId: string | null;
  readonly amountCents: number;
  readonly currency: string;
  readonly status: string;
}
