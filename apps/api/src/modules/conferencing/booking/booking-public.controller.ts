import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';
import { BookingPublicService } from './booking-public.service';
import { BookingWebhooksService } from './booking-webhooks.service';
import {
  PublicBookablePageDto,
  ReserveBookingRequestDto,
  ReserveBookingResponseDto,
  WaitlistRequestDto,
  WaitlistResponseDto,
  WebhookAckDto,
} from './dto/booking.dto';

/**
 * Feature 034 — the @Public booking surface (US2/US3/US5). NO auth. The org is resolved FROM
 * the path `:slug` server-side (BookablePage.organizationId), NEVER from a client-supplied org
 * id (FR-003/FR-005). The webhook route is the SEPARATE collection callback verified with the
 * booking secret — DISJOINT from the SaaS /billing/webhooks route.
 */
@ApiTags('booking')
@Controller('conferencing/booking')
export class BookingPublicController {
  constructor(
    private readonly publicService: BookingPublicService,
    private readonly webhooks: BookingWebhooksService,
  ) {}

  @Public()
  @Get(':slug')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'slug', type: 'string' })
  @ApiOperation({ summary: 'Resolve a published bookable page + its open slots (org from slug)' })
  @ApiOkResponse({ type: PublicBookablePageDto })
  async getPage(@Param('slug') slug: string): Promise<PublicBookablePageDto> {
    return this.publicService.getPublicPage(slug);
  }

  @Public()
  @Post(':slug/reserve')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'slug', type: 'string' })
  @ApiOperation({
    summary:
      'Reserve an open slot — exactly-once; returns a processor order when payment is required',
  })
  @ApiCreatedResponse({ type: ReserveBookingResponseDto })
  async reserve(
    @Param('slug') slug: string,
    @Body() dto: ReserveBookingRequestDto,
  ): Promise<ReserveBookingResponseDto> {
    return this.publicService.reserve(slug, dto);
  }

  @Public()
  @Post(':slug/waitlist')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'slug', type: 'string' })
  @ApiOperation({ summary: 'Join the FIFO waitlist for a taken slot' })
  @ApiCreatedResponse({ type: WaitlistResponseDto })
  async waitlist(
    @Param('slug') slug: string,
    @Body() dto: WaitlistRequestDto,
  ): Promise<WaitlistResponseDto> {
    return this.publicService.waitlist(slug, dto);
  }

  @Public()
  @Post('webhooks/:processor')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'processor', type: 'string', example: 'razorpay' })
  @ApiOperation({
    summary: 'Inbound client payment-collection webhook (signed, idempotent, SEPARATE pipeline)',
  })
  @ApiOkResponse({ type: WebhookAckDto })
  async receiveWebhook(
    @Param('processor') processor: string,
    @Headers('x-booking-webhook-signature') signature: string | undefined,
    @Body() body: unknown,
  ): Promise<WebhookAckDto> {
    const rawBody = JSON.stringify(body ?? {});
    return this.webhooks.handle(processor, rawBody, signature ?? '');
  }
}
