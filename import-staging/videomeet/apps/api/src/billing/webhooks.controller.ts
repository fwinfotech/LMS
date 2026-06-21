import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { WebhookAckDto } from './dto/billing-views.dto.js';
import { WebhooksService } from './webhooks.service.js';

/**
 * T045 — the inbound processor webhook (US5; contracts/webhooks.md). PUBLIC (no
 * session — the processor calls it), authenticated by an HMAC signature header +
 * Zod payload validation BEFORE any billing logic runs (Article XVII), mapped to
 * its org via the stored processorSubscriptionRef, handled exactly-once.
 *
 * The signature is computed over a canonical re-serialization of the parsed body
 * (the mock adapter signs the same canonical form, and the test helper does too),
 * so it is robust without a custom raw-body parser while still rejecting any
 * payload mutation (a changed field changes the canonical bytes → signature fails).
 */
@ApiTags('billing')
@Controller('billing/webhooks')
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
    @Body() body: unknown,
  ): Promise<WebhookAckDto> {
    const rawBody = JSON.stringify(body ?? {});
    return this.service.handle(processor, rawBody, signature ?? '');
  }
}
