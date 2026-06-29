import { Controller, Headers, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator';
import { WebhookAckDto } from './dto/billing-views.dto';
import { WebhooksService } from './webhooks.service';

/**
 * T045 — the inbound processor webhook (US5; contracts/webhooks.md). PUBLIC (no
 * session — the processor calls it), authenticated by an HMAC signature header +
 * Zod payload validation BEFORE any billing logic runs (Article XVII), mapped to
 * its org via the stored processorSubscriptionRef, handled exactly-once.
 *
 * The HMAC is verified over the EXACT received bytes (`req.rawBody`, captured by the json verify hook in
 * main.ts), NOT a re-serialization of the parsed body. A real processor (Razorpay/Stripe) signs the raw
 * payload, and `JSON.stringify(parsedBody)` would never reproduce it byte-for-byte (key order / spacing),
 * so the prior re-serialization only worked against the mock that signed the same canonical form (review).
 */
@ApiTags('billing')
@Controller('conferencing/billing/webhooks')
export class WebhooksController {
  constructor(private readonly service: WebhooksService) {}

  @Public()
  @Post(':processor')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'processor', type: 'string', example: 'razorpay' })
  @ApiOperation({ summary: 'Inbound payment-processor webhook (signed, idempotent)' })
  @ApiOkResponse({ type: WebhookAckDto })
  async receive(
    @Param('processor') processor: string,
    @Headers('x-webhook-signature') signature: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
  ): Promise<WebhookAckDto> {
    const rawBody = req.rawBody?.toString('utf8') ?? '';
    return this.service.handle(processor, rawBody, signature ?? '');
  }
}
