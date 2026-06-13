import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import {
  NotificationWebhookAckDto,
  notificationWebhookSchema,
} from './dto/notification-webhook.dto.js';
import { NotificationWebhookService } from './notification-webhook.service.js';

/**
 * T055 — the PUBLIC provider delivery/bounce webhook (US6; contracts/webhook.md).
 * Mirrors billing/webhooks.controller.ts: `@Public()` + HMAC signature over a
 * canonical re-serialization of the parsed body + Zod validation BEFORE any business
 * logic. A bad signature / malformed payload → 400 WEBHOOK_VALIDATION_FAILED. The
 * service reconciles by providerMessageId, idempotently, and never creates a row.
 */
@ApiTags('notifications')
@Controller('notifications/webhooks')
export class NotificationWebhookController {
  constructor(
    private readonly service: NotificationWebhookService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Public()
  @Post(':provider')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'provider', type: 'string', example: 'ses' })
  @ApiOperation({ summary: 'Inbound provider delivery/bounce webhook (signed, idempotent)' })
  @ApiOkResponse({ type: NotificationWebhookAckDto })
  async receive(
    @Param('provider') _provider: string,
    @Headers('x-webhook-signature') signature: string | undefined,
    @Body() body: unknown,
  ): Promise<NotificationWebhookAckDto> {
    // Canonical re-serialization (the signer uses the same canonical form).
    const rawBody = JSON.stringify(body ?? {});
    if (!this.verifySignature(rawBody, signature ?? '')) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_VALIDATION_FAILED',
        'Invalid webhook signature',
      );
    }

    const parsed = notificationWebhookSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_VALIDATION_FAILED',
        'Webhook payload failed validation',
      );
    }

    return this.service.handle(parsed.data);
  }

  private verifySignature(rawBody: string, signatureHeader: string): boolean {
    if (typeof signatureHeader !== 'string' || signatureHeader.length === 0) {
      return false;
    }
    const expected = createHmac('sha256', this.env.notificationWebhookSecret)
      .update(rawBody, 'utf8')
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureHeader, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
}
