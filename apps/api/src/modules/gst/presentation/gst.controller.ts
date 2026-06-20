import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { GstBuyerDetailsService } from '../application/gst-buyer-details.service';
import { GstConfigService } from '../application/gst-config.service';
import { GstQueryService } from '../application/gst-query.service';
import { SetBuyerDetailsDto, SetProductTaxRuleDto, SetSellerProfileDto } from './dto';

/**
 * GST tax & compliant invoicing routes (038). All under `/v1/gst`, JWT-guarded; the principal supplies
 * `tenantId`/buyer. Admin config writes are gated in the service layer (`PolicyService`). Finalization /
 * credit-note are NOT HTTP-initiated — they ride 029 outbox events; the only writes here are config
 * upserts (idempotent) and the buyer's own GSTIN capture. Document routes return 200 ready / 202 preparing,
 * never an error while the worker renders (FR-011, SC-006).
 */
@ApiTags('gst')
@Controller({ path: 'gst', version: '1' })
@UseGuards(JwtAuthGuard)
export class GstController {
  constructor(
    private readonly config: GstConfigService,
    private readonly buyerDetails: GstBuyerDetailsService,
    private readonly query: GstQueryService,
  ) {}

  // ── Seller tax profile (admin) ───────────────────────────────────────────────────────────────---─
  @Put('seller-profile')
  setSellerProfile(@CurrentUser() user: Principal, @Body() dto: SetSellerProfileDto) {
    return this.config.setSellerProfile(user, dto);
  }

  @Get('seller-profile')
  getSellerProfile(@CurrentUser() user: Principal) {
    return this.config.getSellerProfile(user);
  }

  // ── Product tax rule (admin) ─────────────────────────────────────────────────────────────────---─
  @Put('products/:courseId/tax-rule')
  setProductTaxRule(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: SetProductTaxRuleDto,
  ) {
    return this.config.setProductTaxRule(user, courseId, dto);
  }

  @Get('products/:courseId/tax-rule')
  getProductTaxRule(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    return this.config.getProductTaxRule(user, courseId);
  }

  // ── Buyer GSTIN capture (buyer self / admin) ─────────────────────────────────────────────────---─
  @Put('invoices/:billingInvoiceId/buyer-details')
  setBuyerDetails(
    @CurrentUser() user: Principal,
    @Param('billingInvoiceId') billingInvoiceId: string,
    @Body() dto: SetBuyerDetailsDto,
  ) {
    return this.buyerDetails.setBuyerDetails(user, billingInvoiceId, dto);
  }

  // ── Tax invoice & credit note (read / download) ──────────────────────────────────────────────---─
  @Get('invoices')
  listInvoices(
    @CurrentUser() user: Principal,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.query.listInvoices(user, {
      ...(page ? { page: Number(page) } : {}),
      ...(pageSize ? { pageSize: Number(pageSize) } : {}),
    });
  }

  @Get('invoices/:invoiceId')
  getInvoice(@CurrentUser() user: Principal, @Param('invoiceId') invoiceId: string) {
    return this.query.getInvoice(user, invoiceId);
  }

  @Get('invoices/:invoiceId/document')
  async getInvoiceDocument(
    @CurrentUser() user: Principal,
    @Param('invoiceId') invoiceId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const view = await this.query.getInvoiceDocument(user, invoiceId);
    res.status(view.status === 'ready' ? HttpStatus.OK : HttpStatus.ACCEPTED);
    return view;
  }

  @Get('credit-notes/:creditNoteId/document')
  async getCreditNoteDocument(
    @CurrentUser() user: Principal,
    @Param('creditNoteId') creditNoteId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const view = await this.query.getCreditNoteDocument(user, creditNoteId);
    res.status(view.status === 'ready' ? HttpStatus.OK : HttpStatus.ACCEPTED);
    return view;
  }
}
