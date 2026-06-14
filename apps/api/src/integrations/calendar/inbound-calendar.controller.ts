import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { InboundCalendarService } from './inbound-calendar.service.js';
import { InboundAckDto } from '../dto/inbound.dto.js';

/**
 * T050 — the inbound calendar callback (feature 019, US5; contracts/inbound.md).
 * PUBLIC (a third-party calendar calls it — no session). Authenticated by a
 * verifiable per-connection HMAC signature header (the SENDER, never self-asserted
 * identity), Zod-validated before any logic, org-mapped via the stored connection
 * ref, applied exactly-once. 200 for applied/noop/ignored (benign duplicates never
 * provoke a retry-storm — the notification-webhook precedent); 401/400 for
 * bad-signature / malformed. The same boundary + a ProcessedInboundEvent(CONNECTOR,
 * …) ledger serves future connector inbound (V2, FR-022).
 */
@ApiTags('integrations')
@Controller('integrations/inbound/calendar')
export class InboundCalendarController {
  constructor(private readonly service: InboundCalendarService) {}

  @Public()
  @Post(':connectionId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'connectionId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Inbound calendar callback (signed, Zod-validated, exactly-once)' })
  @ApiOkResponse({ type: InboundAckDto })
  async receive(
    @Param('connectionId') connectionId: string,
    @Headers('x-calendar-signature') signature: string | undefined,
    @Body() body: unknown,
  ): Promise<InboundAckDto> {
    const status = await this.service.apply(connectionId, body, signature ?? '');
    return { status };
  }
}
