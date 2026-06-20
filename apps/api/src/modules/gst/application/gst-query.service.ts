import { Inject, Injectable } from '@nestjs/common';
import { formatCurrency } from '@repo/i18n';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { GstForbiddenError, GstNotFoundError } from '../domain/errors';
import type {
  GstCreditNoteRepository,
  GstObjectStoragePort,
  GstTaxInvoiceRepository,
} from '../domain/ports';
import type { GstCreditNoteSnapshot, GstTaxInvoiceSnapshot } from '../domain/types';
import {
  GST_CREDIT_NOTE_REPOSITORY,
  GST_OBJECT_STORAGE,
  GST_TAX_INVOICE_REPOSITORY,
} from '../gst.tokens';

const DOWNLOAD_TTL_SECONDS = 300;

export interface DocumentStatusView {
  readonly status: 'pending' | 'ready' | 'failed';
  readonly downloadUrl?: string;
  readonly retryAfterMs?: number;
}

const inr = (cents: number): string =>
  formatCurrency(cents / 100, { locale: 'en', currency: 'INR' });

const summaryOf = (s: GstTaxInvoiceSnapshot) => ({
  id: s.id,
  number: s.number,
  docType: s.docType,
  invoiceDate: s.invoiceDate.toISOString(),
  totalTaxCents: s.totalTaxCents,
  grandTotalCents: s.grandTotalCents,
  grandTotalFormatted: inr(s.grandTotalCents),
  documentStatus: s.documentStatus,
});

/**
 * Read side for tax invoices / credit notes (038, P1/P4). Buyer reads are self-scoped to their own
 * `subscriberId`; admins read org-wide (FR-016, INV-10). The full view carries every FR-012 field with
 * INR-formatted money (FR-010). Document status returns `pending` while the worker renders — never an
 * error (FR-011, SC-006).
 */
@Injectable()
export class GstQueryService {
  constructor(
    @Inject(GST_TAX_INVOICE_REPOSITORY)
    private readonly invoices: GstTaxInvoiceRepository,
    @Inject(GST_CREDIT_NOTE_REPOSITORY)
    private readonly creditNotes: GstCreditNoteRepository,
    @Inject(GST_OBJECT_STORAGE)
    private readonly storage: GstObjectStoragePort,
    private readonly policy: PolicyService,
  ) {}

  async listInvoices(
    actor: Principal,
    opts: { page?: number; pageSize?: number } = {},
  ): Promise<{
    items: ReturnType<typeof summaryOf>[];
    page: number;
    pageSize: number;
    total: number;
  }> {
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 20));
    const isAdmin = this.policy.canManageMembers(actor, actor.tenantId);
    const filter = isAdmin ? {} : { subscriberId: actor.accountId };
    const { items, total } = await this.invoices.list(actor.tenantId, filter, page, pageSize);
    return { items: items.map(summaryOf), page, pageSize, total };
  }

  async getInvoice(actor: Principal, invoiceId: string) {
    const invoice = await this.invoices.findById(actor.tenantId, invoiceId);
    if (!invoice) throw new GstNotFoundError('Tax invoice not found');
    this.assertCanRead(actor, invoice.subscriberId);
    return this.invoiceView(invoice);
  }

  /** Document status for an invoice; `pending` returns a being-prepared view, never an error. */
  async getInvoiceDocument(actor: Principal, invoiceId: string): Promise<DocumentStatusView> {
    const invoice = await this.invoices.findById(actor.tenantId, invoiceId);
    if (!invoice) throw new GstNotFoundError('Tax invoice not found');
    this.assertCanRead(actor, invoice.subscriberId);
    return this.documentStatus(invoice.documentStatus, invoice.documentKey);
  }

  async getCreditNoteDocument(actor: Principal, creditNoteId: string): Promise<DocumentStatusView> {
    const note = await this.creditNotes.findById(actor.tenantId, creditNoteId);
    if (!note) throw new GstNotFoundError('Credit note not found');
    // The buyer of the referenced invoice (or an admin) may read the credit note.
    const invoice = await this.invoices.findById(actor.tenantId, note.taxInvoiceId);
    this.assertCanRead(actor, invoice?.subscriberId ?? '');
    return this.documentStatus(note.documentStatus, note.documentKey);
  }

  private async documentStatus(
    status: GstTaxInvoiceSnapshot['documentStatus'] | GstCreditNoteSnapshot['documentStatus'],
    documentKey: string | null,
  ): Promise<DocumentStatusView> {
    if (status === 'ready' && documentKey) {
      const downloadUrl = await this.storage.signDownload(documentKey, DOWNLOAD_TTL_SECONDS);
      return { status: 'ready', downloadUrl };
    }
    if (status === 'failed') return { status: 'failed' };
    return { status: 'pending', retryAfterMs: 1500 };
  }

  private invoiceView(s: GstTaxInvoiceSnapshot) {
    const heading = s.docType === 'bill_of_supply' ? 'Bill of Supply' : 'Tax Invoice';
    return {
      heading,
      id: s.id,
      number: s.number,
      financialYear: s.financialYear,
      invoiceDate: s.invoiceDate.toISOString(),
      seller: {
        legalName: s.sellerLegalName,
        gstin: s.sellerGstin,
        stateCode: s.sellerStateCode,
      },
      buyer: { gstin: s.buyerGstin, placeOfSupplyStateCode: s.placeOfSupplyStateCode },
      supplyType: s.supplyType,
      lines: s.lines.map((l) => ({
        description: l.description,
        hsnSac: l.hsnSac,
        ratePpm: l.ratePpm,
        taxableCents: l.taxableCents,
        taxableFormatted: inr(l.taxableCents),
        cgstCents: l.cgstCents,
        sgstCents: l.sgstCents,
        igstCents: l.igstCents,
      })),
      taxableCents: s.taxableCents,
      taxableFormatted: inr(s.taxableCents),
      cgstCents: s.cgstCents,
      sgstCents: s.sgstCents,
      igstCents: s.igstCents,
      totalTaxCents: s.totalTaxCents,
      totalTaxFormatted: inr(s.totalTaxCents),
      grandTotalCents: s.grandTotalCents,
      grandTotalFormatted: inr(s.grandTotalCents),
      currency: s.currency,
      documentStatus: s.documentStatus,
    };
  }

  private assertCanRead(actor: Principal, subscriberId: string): void {
    const isOwner = subscriberId === actor.accountId;
    const isAdmin = this.policy.canManageMembers(actor, actor.tenantId);
    if (!isOwner && !isAdmin) throw new GstForbiddenError('Not allowed to read this document');
  }
}
