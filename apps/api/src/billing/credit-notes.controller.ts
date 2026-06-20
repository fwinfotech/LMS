import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CursorPaginationQueryDto } from '../common/pagination.js';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { CreditNotesService } from './credit-notes.service.js';
import {
  CreditNoteDocumentDto,
  CreditNoteListDto,
  IssueCreditNoteDto,
} from './dto/gst-invoicing.dto.js';

/**
 * Feature 024 (T011) — the credit-note surface. POST issues a credit note against an IMMUTABLE
 * invoice (its own gap-free CRN series + mirrored tax; billing:manage, MFA-gated, audited
 * creditnote.issued); GET list/:id are read-gated (billing:read). A foreign org's invoice or a
 * foreign credit note → 404 by the tenant scope. Credit notes are append-only — there is NO
 * mutate/delete route. Reuses billing:read / billing:manage — NO new permission.
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing')
export class CreditNotesController {
  constructor(private readonly service: CreditNotesService) {}

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Post('invoices/:invoiceId/credit-notes')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'invoiceId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Issue a credit note against an immutable invoice (audited, MFA-gated)' })
  @ApiCreatedResponse({ type: CreditNoteDocumentDto })
  async issue(
    @Req() request: ActorRequest,
    @Param('invoiceId') invoiceId: string,
    @Body() dto: IssueCreditNoteDto,
  ): Promise<CreditNoteDocumentDto> {
    return this.service.issue(invoiceId, dto, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get('credit-notes')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List credit notes (newest first, cursor-paged)' })
  @ApiOkResponse({ type: CreditNoteListDto })
  async list(@Query() query: CursorPaginationQueryDto): Promise<CreditNoteListDto> {
    const page = await this.service.list({
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    });
    return { items: page.items, nextCursor: page.nextCursor };
  }

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get('credit-notes/:creditNoteId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'creditNoteId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the full credit-note document (line items + GST split)' })
  @ApiOkResponse({ type: CreditNoteDocumentDto })
  async get(
    @Param('creditNoteId') creditNoteId: string,
  ): Promise<CreditNoteDocumentDto> {
    return this.service.getOne(creditNoteId);
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('credit-note POST reached without an authenticated account');
  }
  return accountId;
}
