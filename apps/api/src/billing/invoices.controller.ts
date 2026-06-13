import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CursorPaginationQueryDto } from '../common/pagination.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  InvoiceDocumentDto,
  InvoiceListDto,
} from './dto/billing-views.dto.js';
import { InvoicesService } from './invoices.service.js';

/**
 * T049 — the invoices read surface (US4; contracts/invoices.md). GET lists newest-first
 * (cursor-paged); GET :invoiceId returns the full document (the download). Both
 * read-gated (Owner/Admin/Auditor); foreign org / unknown invoice → 404. Invoices are
 * immutable — there is NO mutate/delete route.
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing/invoices')
export class InvoicesController {
  constructor(private readonly service: InvoicesService) {}

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List invoices (newest first, GST fields, cursor-paged)' })
  @ApiOkResponse({ type: InvoiceListDto })
  async list(@Query() query: CursorPaginationQueryDto): Promise<InvoiceListDto> {
    const page = await this.service.listInvoices({
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    });
    return { items: page.items, nextCursor: page.nextCursor };
  }

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get(':invoiceId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'invoiceId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the full invoice document (line items + GST + totals)' })
  @ApiOkResponse({ type: InvoiceDocumentDto })
  async get(@Param('invoiceId') invoiceId: string): Promise<InvoiceDocumentDto> {
    return this.service.getInvoice(invoiceId);
  }
}
