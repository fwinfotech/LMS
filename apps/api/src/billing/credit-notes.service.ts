import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  CreditNoteDocumentDto,
  CreditNoteLineItemDto,
  CreditNoteSummaryDto,
  IssueCreditNoteDto,
} from './dto/gst-invoicing.dto.js';
import { GstInvoicingService } from './gst-invoicing.service.js';

/**
 * Feature 024 (T011) — the credit-note read/issue service. REQUEST-scoped: it RESOLVES the
 * source invoice + reads credit notes through the tenant client (a foreign org → NOT_FOUND by
 * construction), then DELEGATES the gap-free CRN write to the non-request-scoped
 * GstInvoicingService inside a raw transaction (the issuer precedent). The source invoice is
 * NEVER mutated — a credit note credits it without touching it. All money is minor units.
 */
@Injectable()
export class CreditNotesService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly gst: GstInvoicingService,
  ) {}

  /**
   * POST — issue a credit note against an immutable invoice. The invoice is resolved through
   * the tenant client (foreign/unknown → 404); the CRN write + audit run in one transaction.
   */
  async issue(
    invoiceId: string,
    dto: IssueCreditNoteDto,
    actorAccountId: string,
  ): Promise<CreditNoteDocumentDto> {
    const orgId = this.tenantPrisma.organizationId;
    const invoice = await this.tenantPrisma.tenant.invoice.findFirst({
      where: { id: invoiceId, organizationId: orgId },
    });
    if (invoice === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found');
    }

    const cid = newCorrelationId();
    const creditNoteId = await this.prisma.$transaction((tx) =>
      this.gst.issueCreditNote(tx, {
        organizationId: orgId,
        actorAccountId,
        correlationId: cid,
        invoice: {
          id: invoice.id,
          currency: invoice.currency,
          isInterState: invoice.isInterState,
          taxRatePercent: invoice.taxRatePercent,
          supplierGstin: invoice.supplierGstin,
          supplierStateCode: invoice.supplierStateCode,
          placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
        },
        lines: dto.lines,
        ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
      }),
    );

    return this.getOne(creditNoteId);
  }

  /** GET — credit notes newest-first, cursor-paged (org-scoped via the tenant client). */
  async list(query: {
    limit?: number;
    cursor?: string;
  }): Promise<Page<CreditNoteSummaryDto>> {
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.creditNote.findMany({
      where: { organizationId: this.tenantPrisma.organizationId },
      orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return buildPage(rows, limit, (row) => this.toSummary(row));
  }

  /** GET :creditNoteId — the full document (line items). Foreign/unknown → 404. */
  async getOne(creditNoteId: string): Promise<CreditNoteDocumentDto> {
    const row = await this.tenantPrisma.tenant.creditNote.findFirst({
      where: {
        id: creditNoteId,
        organizationId: this.tenantPrisma.organizationId,
      },
      include: { lineItems: true },
    });
    if (row === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Credit note not found',
      );
    }
    return {
      ...this.toSummary(row),
      lineItems: row.lineItems.map(
        (li): CreditNoteLineItemDto => ({
          description: li.description,
          quantity: li.quantity,
          unitPriceMinor: li.unitPriceMinor,
          amountMinor: li.amountMinor,
          taxRatePercent: li.taxRatePercent,
          cgstMinor: li.cgstMinor,
          sgstMinor: li.sgstMinor,
          igstMinor: li.igstMinor,
        }),
      ),
    };
  }

  private toSummary(row: {
    id: string;
    creditNoteNumber: string;
    invoiceId: string;
    reason: string | null;
    currency: string;
    subtotalMinor: number;
    taxAmountMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    totalMinor: number;
    isInterState: boolean;
    financialYear: string | null;
    issuedAt: Date;
  }): CreditNoteSummaryDto {
    return {
      id: row.id,
      creditNoteNumber: row.creditNoteNumber,
      invoiceId: row.invoiceId,
      reason: row.reason,
      currency: row.currency,
      subtotalMinor: row.subtotalMinor,
      taxAmountMinor: row.taxAmountMinor,
      cgstMinor: row.cgstMinor,
      sgstMinor: row.sgstMinor,
      igstMinor: row.igstMinor,
      totalMinor: row.totalMinor,
      isInterState: row.isInterState,
      financialYear: row.financialYear,
      issuedAt: row.issuedAt.toISOString(),
    };
  }
}
