import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { InvoiceEvents } from './invoice-events.js';
import {
  InvoiceTaxCalculator,
  toFinancialYear,
  type TaxLineInput,
} from './invoice-tax-calculator.js';

/**
 * Feature 024 (T006) — the NON-request-scoped GST invoicing service. It holds the gap-free
 * sequence logic + credit-note issuance and is called from inside an already-open transaction
 * (the issuer, or the credit-note controller's tx). It must NOT inject the REQUEST-scoped
 * TenantPrismaService (it runs outside any HTTP request in the sweeper/webhook path); it scopes
 * by an explicit organizationId via the caller's tx (the billing sweeper/webhook precedent).
 * All money is integer minor units.
 */
@Injectable()
export class GstInvoicingService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly taxCalculator: InvoiceTaxCalculator,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * The gap-free, contiguous number for an (org, series, financialYear). Advances the
   * InvoiceSequence counter under FOR UPDATE inside the caller's tx so concurrent issues
   * serialize on the row (no gap, no duplicate). The sequence row is created on first use
   * (P2002 ⇒ another tx created it first; retry the SELECT). Returns e.g. 'INV/FY2026-27/000001'.
   */
  async nextSeriesNumber(
    tx: Prisma.TransactionClient,
    organizationId: string,
    series: 'INV' | 'CRN',
    financialYear: string,
  ): Promise<string> {
    const next = await this.advanceSequence(tx, organizationId, series, financialYear);
    const padded = String(next).padStart(6, '0');
    return `${series}/${financialYear}/${padded}`;
  }

  /** Advance the counter for this (org, series, FY), creating the row on first use. */
  private async advanceSequence(
    tx: Prisma.TransactionClient,
    organizationId: string,
    series: string,
    financialYear: string,
  ): Promise<number> {
    // Lock the existing row (FOR UPDATE) so concurrent issues serialize on it.
    const locked = await tx.$queryRaw<{ id: string; lastNumber: number }[]>(
      Prisma.sql`SELECT "id", "lastNumber" FROM "invoice_sequence"
        WHERE "organizationId" = ${organizationId}
          AND "series" = ${series}
          AND "financialYear" = ${financialYear}
        FOR UPDATE`,
    );

    if (locked.length > 0) {
      const row = locked[0];
      if (row === undefined) {
        throw new Error('invoice_sequence FOR UPDATE returned an empty row');
      }
      const nextNumber = row.lastNumber + 1;
      await tx.invoiceSequence.update({
        where: { id: row.id },
        data: { lastNumber: nextNumber },
      });
      return nextNumber;
    }

    // No row yet — create it at 1. A concurrent creator wins the @@unique (P2002): retry the
    // locked SELECT, which now finds + locks the committed row.
    try {
      await tx.invoiceSequence.create({
        data: { organizationId, series, financialYear, lastNumber: 1 },
      });
      return 1;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.advanceSequence(tx, organizationId, series, financialYear);
      }
      throw error;
    }
  }

  /**
   * Issue a credit note against an IMMUTABLE invoice (the invoice is NEVER mutated). Its own
   * gap-free CRN series, mirroring the source invoice's CGST/SGST/IGST split (round-then-sum).
   * A foreign/unknown invoice is the caller's concern (it passes a tenant-resolved invoice);
   * here we trust the caller has authorized + scoped it. Emits creditnote.issued in-tx.
   */
  async issueCreditNote(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      actorAccountId: string;
      correlationId: string;
      invoice: {
        id: string;
        currency: string;
        isInterState: boolean;
        taxRatePercent: number;
        supplierGstin: string | null;
        supplierStateCode: string | null;
        placeOfSupplyStateCode: string | null;
      };
      lines: ReadonlyArray<{
        description: string;
        quantity: number;
        unitPriceMinor: number;
      }>;
      reason?: string | undefined;
      issuedAt?: Date;
    },
  ): Promise<string> {
    const { organizationId, invoice, lines } = params;
    if (lines.length === 0) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CREDIT_NOTE_NO_LINES',
        'A credit note must have at least one line',
      );
    }
    const issuedAt = params.issuedAt ?? new Date();
    const financialYear = toFinancialYear(issuedAt);

    const lineInputs: TaxLineInput[] = lines.map((l) => ({
      amountMinor: l.quantity * l.unitPriceMinor,
    }));
    const split = this.taxCalculator.split(
      lineInputs,
      invoice.isInterState,
      invoice.taxRatePercent,
    );
    const subtotalMinor = lineInputs.reduce((sum, l) => sum + l.amountMinor, 0);
    const totalMinor = subtotalMinor + split.taxAmountMinor;

    const creditNoteNumber = await this.nextSeriesNumber(
      tx,
      organizationId,
      'CRN',
      financialYear,
    );

    const creditNote = await tx.creditNote.create({
      data: {
        organizationId,
        invoiceId: invoice.id,
        creditNoteNumber,
        ...(params.reason !== undefined ? { reason: params.reason } : {}),
        currency: invoice.currency,
        subtotalMinor,
        taxRatePercent: invoice.taxRatePercent,
        taxAmountMinor: split.taxAmountMinor,
        cgstMinor: split.cgstMinor,
        sgstMinor: split.sgstMinor,
        igstMinor: split.igstMinor,
        totalMinor,
        supplierGstin: invoice.supplierGstin,
        supplierStateCode: invoice.supplierStateCode,
        placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
        isInterState: invoice.isInterState,
        financialYear,
        issuedAt,
        lineItems: {
          create: lines.map((l, i) => {
            const lineTax = split.lines[i];
            return {
              description: l.description,
              quantity: l.quantity,
              unitPriceMinor: l.unitPriceMinor,
              amountMinor: l.quantity * l.unitPriceMinor,
              taxRatePercent: invoice.taxRatePercent,
              cgstMinor: lineTax?.cgstMinor ?? 0,
              sgstMinor: lineTax?.sgstMinor ?? 0,
              igstMinor: lineTax?.igstMinor ?? 0,
            };
          }),
        },
      },
    });

    await this.audit.record(
      InvoiceEvents.creditNoteIssued({
        organizationId,
        actorAccountId: params.actorAccountId,
        correlationId: params.correlationId,
        creditNoteId: creditNote.id,
        newValue: {
          creditNoteNumber,
          invoiceId: invoice.id,
          subtotalMinor,
          taxAmountMinor: split.taxAmountMinor,
          cgstMinor: split.cgstMinor,
          sgstMinor: split.sgstMinor,
          igstMinor: split.igstMinor,
          totalMinor,
          isInterState: invoice.isInterState,
          financialYear,
        },
      }),
      tx,
    );

    return creditNote.id;
  }
}
