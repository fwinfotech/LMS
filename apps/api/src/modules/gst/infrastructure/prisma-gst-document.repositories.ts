import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  CreateCreditNoteInput,
  CreateTaxInvoiceInput,
  GstCreditNoteRepository,
  GstTaxInvoiceRepository,
} from '../domain/ports';
import type {
  GstCreditNoteSnapshot,
  GstTaxInvoiceLineSnapshot,
  GstTaxInvoiceSnapshot,
} from '../domain/types';
import type { DocType, DocumentStatus, PriceMode, SupplyType } from '../gst.defaults';

const db = () => getClient('primary');

const isUniqueViolation = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

@Injectable()
export class PrismaGstTaxInvoiceRepository implements GstTaxInvoiceRepository {
  async create(input: CreateTaxInvoiceInput): Promise<GstTaxInvoiceSnapshot | null> {
    try {
      return await db().$transaction(async (tx) => {
        const allocated = await input.allocate(tx);
        const inv = input.buildInvoice(allocated);
        await tx.gstTaxInvoice.create({
          data: {
            id: inv.id,
            tenantId: inv.tenantId,
            billingInvoiceId: inv.billingInvoiceId,
            subscriberId: inv.subscriberId,
            docType: inv.docType,
            seriesId: inv.seriesId,
            seqValue: inv.seqValue,
            number: inv.number,
            financialYear: inv.financialYear,
            invoiceDate: inv.invoiceDate,
            sellerGstin: inv.sellerGstin,
            sellerStateCode: inv.sellerStateCode,
            sellerLegalName: inv.sellerLegalName,
            buyerGstin: inv.buyerGstin,
            placeOfSupplyStateCode: inv.placeOfSupplyStateCode,
            supplyType: inv.supplyType,
            taxableCents: inv.taxableCents,
            cgstCents: inv.cgstCents,
            sgstCents: inv.sgstCents,
            igstCents: inv.igstCents,
            totalTaxCents: inv.totalTaxCents,
            grandTotalCents: inv.grandTotalCents,
            currency: inv.currency,
          },
        });
        await tx.gstTaxInvoiceLine.create({
          data: {
            id: input.line.id,
            tenantId: inv.tenantId,
            invoiceId: inv.id,
            description: input.line.description,
            hsnSac: input.line.hsnSac,
            ratePpm: input.line.ratePpm,
            priceMode: input.line.priceMode,
            lineGrandTotalCents: input.line.lineGrandTotalCents,
            taxableCents: input.line.taxableCents,
            cgstCents: input.line.cgstCents,
            sgstCents: input.line.sgstCents,
            igstCents: input.line.igstCents,
          },
        });
        await appendToOutbox(
          tx,
          {
            name: 'TaxInvoiceFinalized',
            occurredAt: inv.invoiceDate,
            tenantId: inv.tenantId,
            payload: {
              invoiceId: inv.id,
              number: inv.number,
              docType: inv.docType,
              totalTaxCents: inv.totalTaxCents,
            },
          },
          {
            aggregateType: 'GstTaxInvoice',
            aggregateId: inv.id,
            tenantId: inv.tenantId,
          },
        );
        return {
          ...inv,
          documentStatus: 'pending' as const,
          documentKey: null,
          lines: [input.line],
        };
      });
    } catch (e) {
      if (isUniqueViolation(e)) return null; // duplicate settlement / number — idempotent no-op (INV-6)
      throw e;
    }
  }

  async findById(tenantId: string, id: string): Promise<GstTaxInvoiceSnapshot | null> {
    const r = await db().gstTaxInvoice.findFirst({
      where: { id, tenantId },
      include: { lines: true },
    });
    return r ? toInvoice(r) : null;
  }

  async findByBillingInvoice(
    tenantId: string,
    billingInvoiceId: string,
  ): Promise<GstTaxInvoiceSnapshot | null> {
    const r = await db().gstTaxInvoice.findUnique({
      where: { tenantId_billingInvoiceId: { tenantId, billingInvoiceId } },
      include: { lines: true },
    });
    return r ? toInvoice(r) : null;
  }

  async list(
    tenantId: string,
    filter: { subscriberId?: string },
    page: number,
    pageSize: number,
  ): Promise<{ items: GstTaxInvoiceSnapshot[]; total: number }> {
    const where = {
      tenantId,
      ...(filter.subscriberId ? { subscriberId: filter.subscriberId } : {}),
    };
    const [rows, total] = await Promise.all([
      db().gstTaxInvoice.findMany({
        where,
        include: { lines: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db().gstTaxInvoice.count({ where }),
    ]);
    return { items: rows.map(toInvoice), total };
  }

  async setDocument(
    tenantId: string,
    id: string,
    status: 'ready' | 'failed',
    documentKey: string | null,
  ): Promise<void> {
    await db().gstTaxInvoice.updateMany({
      where: { id, tenantId },
      data: { documentStatus: status, documentKey },
    });
  }
}

@Injectable()
export class PrismaGstCreditNoteRepository implements GstCreditNoteRepository {
  async create(input: CreateCreditNoteInput): Promise<GstCreditNoteSnapshot | null> {
    try {
      return await db().$transaction(async (tx) => {
        const allocated = await input.allocate(tx);
        const cn = input.build(allocated);
        await tx.gstCreditNote.create({
          data: {
            id: cn.id,
            tenantId: cn.tenantId,
            taxInvoiceId: cn.taxInvoiceId,
            billingInvoiceId: cn.billingInvoiceId,
            seriesId: cn.seriesId,
            seqValue: cn.seqValue,
            number: cn.number,
            financialYear: cn.financialYear,
            issueDate: cn.issueDate,
            taxableCents: cn.taxableCents,
            cgstCents: cn.cgstCents,
            sgstCents: cn.sgstCents,
            igstCents: cn.igstCents,
            totalTaxCents: cn.totalTaxCents,
            grandTotalCents: cn.grandTotalCents,
            currency: cn.currency,
          },
        });
        await appendToOutbox(
          tx,
          {
            name: 'CreditNoteIssued',
            occurredAt: cn.issueDate,
            tenantId: cn.tenantId,
            payload: {
              creditNoteId: cn.id,
              number: cn.number,
              taxInvoiceId: cn.taxInvoiceId,
              totalTaxCents: cn.totalTaxCents,
            },
          },
          { aggregateType: 'GstCreditNote', aggregateId: cn.id, tenantId: cn.tenantId },
        );
        return { ...cn, documentStatus: 'pending' as const, documentKey: null };
      });
    } catch (e) {
      if (isUniqueViolation(e)) return null;
      throw e;
    }
  }

  async findById(tenantId: string, id: string): Promise<GstCreditNoteSnapshot | null> {
    const r = await db().gstCreditNote.findFirst({ where: { id, tenantId } });
    return r ? toCreditNote(r) : null;
  }

  async findByBillingInvoice(
    tenantId: string,
    billingInvoiceId: string,
  ): Promise<GstCreditNoteSnapshot | null> {
    const r = await db().gstCreditNote.findUnique({
      where: { tenantId_billingInvoiceId: { tenantId, billingInvoiceId } },
    });
    return r ? toCreditNote(r) : null;
  }

  async setDocument(
    tenantId: string,
    id: string,
    status: 'ready' | 'failed',
    documentKey: string | null,
  ): Promise<void> {
    await db().gstCreditNote.updateMany({
      where: { id, tenantId },
      data: { documentStatus: status, documentKey },
    });
  }
}

interface InvoiceRow {
  id: string;
  tenantId: string;
  billingInvoiceId: string;
  subscriberId: string;
  docType: string;
  seriesId: string;
  seqValue: number;
  number: string;
  financialYear: string;
  invoiceDate: Date;
  sellerGstin: string | null;
  sellerStateCode: string | null;
  sellerLegalName: string;
  buyerGstin: string | null;
  placeOfSupplyStateCode: string;
  supplyType: string;
  taxableCents: number;
  cgstCents: number;
  sgstCents: number;
  igstCents: number;
  totalTaxCents: number;
  grandTotalCents: number;
  currency: string;
  documentStatus: string;
  documentKey: string | null;
  lines: LineRow[];
}

interface LineRow {
  id: string;
  description: string;
  hsnSac: string;
  ratePpm: number;
  priceMode: string;
  lineGrandTotalCents: number;
  taxableCents: number;
  cgstCents: number;
  sgstCents: number;
  igstCents: number;
}

const toLine = (l: LineRow): GstTaxInvoiceLineSnapshot => ({
  id: l.id,
  description: l.description,
  hsnSac: l.hsnSac,
  ratePpm: l.ratePpm,
  priceMode: l.priceMode as PriceMode,
  lineGrandTotalCents: l.lineGrandTotalCents,
  taxableCents: l.taxableCents,
  cgstCents: l.cgstCents,
  sgstCents: l.sgstCents,
  igstCents: l.igstCents,
});

const toInvoice = (r: InvoiceRow): GstTaxInvoiceSnapshot => ({
  id: r.id,
  tenantId: r.tenantId,
  billingInvoiceId: r.billingInvoiceId,
  subscriberId: r.subscriberId,
  docType: r.docType as DocType,
  seriesId: r.seriesId,
  seqValue: r.seqValue,
  number: r.number,
  financialYear: r.financialYear,
  invoiceDate: r.invoiceDate,
  sellerGstin: r.sellerGstin,
  sellerStateCode: r.sellerStateCode,
  sellerLegalName: r.sellerLegalName,
  buyerGstin: r.buyerGstin,
  placeOfSupplyStateCode: r.placeOfSupplyStateCode,
  supplyType: r.supplyType as SupplyType,
  taxableCents: r.taxableCents,
  cgstCents: r.cgstCents,
  sgstCents: r.sgstCents,
  igstCents: r.igstCents,
  totalTaxCents: r.totalTaxCents,
  grandTotalCents: r.grandTotalCents,
  currency: r.currency,
  documentStatus: r.documentStatus as DocumentStatus,
  documentKey: r.documentKey,
  lines: r.lines.map(toLine),
});

const toCreditNote = (r: {
  id: string;
  tenantId: string;
  taxInvoiceId: string;
  billingInvoiceId: string;
  seriesId: string;
  seqValue: number;
  number: string;
  financialYear: string;
  issueDate: Date;
  taxableCents: number;
  cgstCents: number;
  sgstCents: number;
  igstCents: number;
  totalTaxCents: number;
  grandTotalCents: number;
  currency: string;
  documentStatus: string;
  documentKey: string | null;
}): GstCreditNoteSnapshot => ({
  id: r.id,
  tenantId: r.tenantId,
  taxInvoiceId: r.taxInvoiceId,
  billingInvoiceId: r.billingInvoiceId,
  seriesId: r.seriesId,
  seqValue: r.seqValue,
  number: r.number,
  financialYear: r.financialYear,
  issueDate: r.issueDate,
  taxableCents: r.taxableCents,
  cgstCents: r.cgstCents,
  sgstCents: r.sgstCents,
  igstCents: r.igstCents,
  totalTaxCents: r.totalTaxCents,
  grandTotalCents: r.grandTotalCents,
  currency: r.currency,
  documentStatus: r.documentStatus as DocumentStatus,
  documentKey: r.documentKey,
});
