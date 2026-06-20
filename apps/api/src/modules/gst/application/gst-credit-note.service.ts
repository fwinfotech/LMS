import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { indianFinancialYear } from '../domain/financial-year';
import { formatInvoiceNumber } from '../domain/format-invoice-number';
import type {
  GstCreditNoteRepository,
  GstTaxInvoiceRepository,
  InvoiceNumberAllocatorPort,
  SellerTaxProfileRepository,
  TxClient,
} from '../domain/ports';
import type { GstCreditNoteSnapshot } from '../domain/types';
import { GST_DEFAULTS } from '../gst.defaults';
import {
  GST_CREDIT_NOTE_REPOSITORY,
  GST_TAX_INVOICE_REPOSITORY,
  INVOICE_NUMBER_ALLOCATOR,
  SELLER_TAX_PROFILE_REPOSITORY,
} from '../gst.tokens';

/**
 * Issue a credit note when a settled purchase is refunded (038, P3). Single subscriber of
 * `BillingPaymentRefunded`. Loads the original tax invoice by (tenant, billingInvoiceId), reverses the
 * same tax components and split (INV-8), allocates a CRN number in its own gap-free FY-bounded series
 * (INV-4/5), audits, and appends `CreditNoteIssued` for the renderer. Idempotent: a re-delivered refund
 * finds the existing credit note and is a no-op.
 */
@Injectable()
export class GstCreditNoteService {
  constructor(
    @Inject(GST_TAX_INVOICE_REPOSITORY)
    private readonly invoices: GstTaxInvoiceRepository,
    @Inject(GST_CREDIT_NOTE_REPOSITORY)
    private readonly creditNotes: GstCreditNoteRepository,
    @Inject(INVOICE_NUMBER_ALLOCATOR)
    private readonly allocator: InvoiceNumberAllocatorPort,
    @Inject(SELLER_TAX_PROFILE_REPOSITORY)
    private readonly profiles: SellerTaxProfileRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async issueFromRefund(input: {
    tenantId: string;
    billingInvoiceId: string;
  }): Promise<GstCreditNoteSnapshot | null> {
    const { tenantId, billingInvoiceId } = input;

    const existing = await this.creditNotes.findByBillingInvoice(tenantId, billingInvoiceId);
    if (existing) return existing; // idempotent

    const original = await this.invoices.findByBillingInvoice(tenantId, billingInvoiceId);
    if (!original) return null; // nothing to reverse (e.g. never finalized)

    const profile = await this.profiles.findByTenant(tenantId);
    const prefix = profile?.creditNotePrefix ?? GST_DEFAULTS.CREDIT_NOTE_PREFIX;
    const template = profile?.numberTemplate ?? GST_DEFAULTS.NUMBER_TEMPLATE;

    const now = this.clock.now();
    const fy = indianFinancialYear(now);
    const creditNoteId = this.ids.uuid();

    const allocate = (tx: TxClient): Promise<{ seriesId: string; seqValue: number }> =>
      this.allocator.allocate(tx, tenantId, 'credit_note', fy);

    const persisted = await this.creditNotes.create({
      allocate,
      build: ({ seriesId, seqValue }) => ({
        id: creditNoteId,
        tenantId,
        taxInvoiceId: original.id,
        billingInvoiceId,
        seriesId,
        seqValue,
        number: formatInvoiceNumber(template, { prefix, fy, seq: seqValue }),
        financialYear: fy,
        issueDate: now,
        // reverse the same split (INV-8)
        taxableCents: original.taxableCents,
        cgstCents: original.cgstCents,
        sgstCents: original.sgstCents,
        igstCents: original.igstCents,
        totalTaxCents: original.totalTaxCents,
        grandTotalCents: original.grandTotalCents,
        currency: original.currency,
      }),
    });

    if (!persisted) return this.creditNotes.findByBillingInvoice(tenantId, billingInvoiceId);

    await this.audit.record({
      action: 'gst.credit_note.issued',
      tenantId,
      resource: 'gst_credit_note',
      resourceId: persisted.id,
      metadata: {
        number: persisted.number,
        taxInvoiceId: original.id,
        taxableCents: persisted.taxableCents,
        totalTaxCents: persisted.totalTaxCents,
      },
      occurredAt: now,
    });

    return persisted;
  }
}
