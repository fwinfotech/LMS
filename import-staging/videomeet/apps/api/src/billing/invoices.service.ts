import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit, type Page } from '../common/pagination.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  InvoiceDocumentDto,
  InvoiceLineItemDto,
  InvoiceSummaryDto,
} from './dto/billing-views.dto.js';

/**
 * T048/T049 — the InvoicesService: the immutable READ surface (US4). The write
 * half (the issuer) lives in the non-request-scoped {@link InvoiceIssuer} so the
 * sweeper + webhook can call it outside a request. The reads use the
 * request-scoped TenantPrismaService (org-scoped by construction). Amounts are
 * integer minor units (paise).
 */
@Injectable()
export class InvoicesService {
  constructor(private readonly tenantPrisma: TenantPrismaService) {}

  /** GET — invoices newest-first, cursor-paged (org-scoped via the tenant client). */
  async listInvoices(query: {
    limit?: number;
    cursor?: string;
  }): Promise<Page<InvoiceSummaryDto>> {
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.invoice.findMany({
      where: { organizationId: this.tenantPrisma.organizationId },
      orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return buildPage(rows, limit, (row) => this.toSummary(row));
  }

  /** GET :invoiceId — the full document (line items). Foreign/unknown → 404. */
  async getInvoice(invoiceId: string): Promise<InvoiceDocumentDto> {
    const invoice = await this.tenantPrisma.tenant.invoice.findFirst({
      where: { id: invoiceId, organizationId: this.tenantPrisma.organizationId },
      include: { lineItems: true },
    });
    if (invoice === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found');
    }
    return {
      ...this.toSummary(invoice),
      lineItems: invoice.lineItems.map(
        (li): InvoiceLineItemDto => ({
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
    invoiceNumber: string;
    status: string;
    periodStart: Date;
    periodEnd: Date;
    currency: string;
    subtotalMinor: number;
    taxRatePercent: number;
    taxAmountMinor: number;
    totalMinor: number;
    gstin: string | null;
    placeOfSupply: string | null;
    isInterState: boolean;
    cgstMinor: number;
    sgstMinor: number;
    igstMinor: number;
    supplierGstin: string | null;
    supplierStateCode: string | null;
    placeOfSupplyStateCode: string | null;
    financialYear: string | null;
    issuedAt: Date;
  }): InvoiceSummaryDto {
    return {
      id: row.id,
      invoiceNumber: row.invoiceNumber,
      status: row.status,
      periodStart: row.periodStart.toISOString(),
      periodEnd: row.periodEnd.toISOString(),
      currency: row.currency,
      subtotalMinor: row.subtotalMinor,
      taxRatePercent: row.taxRatePercent,
      taxAmountMinor: row.taxAmountMinor,
      totalMinor: row.totalMinor,
      gstin: row.gstin,
      placeOfSupply: row.placeOfSupply,
      isInterState: row.isInterState,
      cgstMinor: row.cgstMinor,
      sgstMinor: row.sgstMinor,
      igstMinor: row.igstMinor,
      supplierGstin: row.supplierGstin,
      supplierStateCode: row.supplierStateCode,
      placeOfSupplyStateCode: row.placeOfSupplyStateCode,
      financialYear: row.financialYear,
      issuedAt: row.issuedAt.toISOString(),
    };
  }
}
