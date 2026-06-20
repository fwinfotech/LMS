import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  BillingInvoiceReader,
  GstBuyerDetailsRepository,
  ProductTaxRuleRepository,
  SellerTaxProfileRepository,
} from '../domain/ports';
import type {
  BillingInvoiceView,
  GstBuyerDetailsSnapshot,
  ProductTaxRuleSnapshot,
  SellerTaxProfileSnapshot,
} from '../domain/types';
import type { PriceMode, SellerStatus } from '../gst.defaults';

const db = () => getClient('primary');

@Injectable()
export class PrismaSellerTaxProfileRepository implements SellerTaxProfileRepository {
  async findByTenant(tenantId: string): Promise<SellerTaxProfileSnapshot | null> {
    const r = await db().sellerTaxProfile.findUnique({ where: { tenantId } });
    if (!r || r.deletedAt) return null;
    return toProfile(r);
  }

  async upsert(
    input: Omit<SellerTaxProfileSnapshot, 'id'> & { id: string },
  ): Promise<SellerTaxProfileSnapshot> {
    const r = await db().sellerTaxProfile.upsert({
      where: { tenantId: input.tenantId },
      create: {
        id: input.id,
        tenantId: input.tenantId,
        status: input.status,
        gstin: input.gstin,
        registeredStateCode: input.registeredStateCode,
        legalName: input.legalName,
        numberTemplate: input.numberTemplate,
        invoicePrefix: input.invoicePrefix,
        creditNotePrefix: input.creditNotePrefix,
        billOfSupplyPrefix: input.billOfSupplyPrefix,
      },
      update: {
        status: input.status,
        gstin: input.gstin,
        registeredStateCode: input.registeredStateCode,
        legalName: input.legalName,
        numberTemplate: input.numberTemplate,
        invoicePrefix: input.invoicePrefix,
        creditNotePrefix: input.creditNotePrefix,
        billOfSupplyPrefix: input.billOfSupplyPrefix,
        deletedAt: null,
      },
    });
    return toProfile(r);
  }
}

@Injectable()
export class PrismaProductTaxRuleRepository implements ProductTaxRuleRepository {
  async find(tenantId: string, courseId: string): Promise<ProductTaxRuleSnapshot | null> {
    const r = await db().productTaxRule.findUnique({
      where: { tenantId_courseId: { tenantId, courseId } },
    });
    if (!r || r.deletedAt) return null;
    return toRule(r);
  }

  async upsert(
    input: Omit<ProductTaxRuleSnapshot, 'id'> & { id: string },
  ): Promise<ProductTaxRuleSnapshot> {
    const r = await db().productTaxRule.upsert({
      where: { tenantId_courseId: { tenantId: input.tenantId, courseId: input.courseId } },
      create: {
        id: input.id,
        tenantId: input.tenantId,
        courseId: input.courseId,
        ratePpm: input.ratePpm,
        hsnSac: input.hsnSac,
        priceMode: input.priceMode,
      },
      update: {
        ratePpm: input.ratePpm,
        hsnSac: input.hsnSac,
        priceMode: input.priceMode,
        deletedAt: null,
      },
    });
    return toRule(r);
  }
}

@Injectable()
export class PrismaGstBuyerDetailsRepository implements GstBuyerDetailsRepository {
  async find(tenantId: string, billingInvoiceId: string): Promise<GstBuyerDetailsSnapshot | null> {
    const r = await db().gstBuyerDetails.findUnique({
      where: { tenantId_billingInvoiceId: { tenantId, billingInvoiceId } },
    });
    return r ? toBuyerDetails(r) : null;
  }

  async upsert(
    input: Omit<GstBuyerDetailsSnapshot, 'id'> & { id: string },
  ): Promise<GstBuyerDetailsSnapshot> {
    const r = await db().gstBuyerDetails.upsert({
      where: {
        tenantId_billingInvoiceId: {
          tenantId: input.tenantId,
          billingInvoiceId: input.billingInvoiceId,
        },
      },
      create: {
        id: input.id,
        tenantId: input.tenantId,
        billingInvoiceId: input.billingInvoiceId,
        buyerGstin: input.buyerGstin,
        placeOfSupplyStateCode: input.placeOfSupplyStateCode,
      },
      update: {
        buyerGstin: input.buyerGstin,
        placeOfSupplyStateCode: input.placeOfSupplyStateCode,
      },
    });
    return toBuyerDetails(r);
  }
}

/** Reads 029's billing_invoice via the GST module's port — never mutates it. */
@Injectable()
export class PrismaBillingInvoiceReader implements BillingInvoiceReader {
  async find(tenantId: string, billingInvoiceId: string): Promise<BillingInvoiceView | null> {
    const r = await db().billingInvoice.findFirst({
      where: { id: billingInvoiceId, tenantId },
    });
    if (!r) return null;
    return {
      id: r.id,
      tenantId: r.tenantId,
      subscriberId: r.subscriberId,
      kind: r.kind,
      courseId: r.courseId,
      amountCents: r.amountCents,
      currency: r.currency,
      status: r.status,
    };
  }
}

const toProfile = (r: {
  id: string;
  tenantId: string;
  status: string;
  gstin: string | null;
  registeredStateCode: string | null;
  legalName: string;
  numberTemplate: string;
  invoicePrefix: string;
  creditNotePrefix: string;
  billOfSupplyPrefix: string;
}): SellerTaxProfileSnapshot => ({
  id: r.id,
  tenantId: r.tenantId,
  status: r.status as SellerStatus,
  gstin: r.gstin,
  registeredStateCode: r.registeredStateCode,
  legalName: r.legalName,
  numberTemplate: r.numberTemplate,
  invoicePrefix: r.invoicePrefix,
  creditNotePrefix: r.creditNotePrefix,
  billOfSupplyPrefix: r.billOfSupplyPrefix,
});

const toRule = (r: {
  id: string;
  tenantId: string;
  courseId: string;
  ratePpm: number;
  hsnSac: string;
  priceMode: string;
}): ProductTaxRuleSnapshot => ({
  id: r.id,
  tenantId: r.tenantId,
  courseId: r.courseId,
  ratePpm: r.ratePpm,
  hsnSac: r.hsnSac,
  priceMode: r.priceMode as PriceMode,
});

const toBuyerDetails = (r: {
  id: string;
  tenantId: string;
  billingInvoiceId: string;
  buyerGstin: string | null;
  placeOfSupplyStateCode: string | null;
}): GstBuyerDetailsSnapshot => ({
  id: r.id,
  tenantId: r.tenantId,
  billingInvoiceId: r.billingInvoiceId,
  buyerGstin: r.buyerGstin,
  placeOfSupplyStateCode: r.placeOfSupplyStateCode,
});
