import { Controller, Get, Param, Post, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { InvoiceIrnDto } from './dto/gst-invoicing.dto.js';
import { EInvoiceService } from './einvoice.service.js';

/**
 * Feature 024 (T012) — the e-invoice / IRN surface. POST generates the IRN via the deterministic
 * MockEInvoiceAdapter and is IDEMPOTENT (a re-POST returns the same single InvoiceIrn row;
 * billing:manage, MFA-gated, audited invoice.einvoice_generated). GET reads the stamped IRN
 * (billing:read). A foreign org's invoice → 404 by the tenant scope. Reuses billing:read /
 * billing:manage — NO new permission.
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing/invoices/:invoiceId/einvoice')
export class EInvoiceController {
  constructor(private readonly service: EInvoiceService) {}

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'invoiceId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Generate the e-invoice IRN (idempotent, audited, MFA-gated)' })
  @ApiCreatedResponse({ type: InvoiceIrnDto })
  async generate(
    @Req() request: ActorRequest,
    @Param('invoiceId') invoiceId: string,
  ): Promise<InvoiceIrnDto> {
    return this.service.generate(invoiceId, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'invoiceId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the e-invoice IRN stamped on this invoice' })
  @ApiOkResponse({ type: InvoiceIrnDto })
  async get(@Param('invoiceId') invoiceId: string): Promise<InvoiceIrnDto> {
    return this.service.get(invoiceId);
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('e-invoice POST reached without an authenticated account');
  }
  return accountId;
}
