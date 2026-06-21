import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { ConsentSessionService } from './consent-session.service.js';
import {
  AcceptConsentDto,
  ConsentDecisionResultDto,
  DeclineConsentDto,
  RequiredConsentDto,
} from './dto/consent-decision.dto.js';
import { WithdrawConsentDto } from './dto/consent-withdrawal.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer (or ?sessionToken=) for GET (the 004/011 pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * T021/T058 — the PUBLIC participant consent surface (US1/US4). `@Public()`; the 002
 * meeting_host/guest_session token is verified IN-HANDLER by the service (raw client,
 * scoped by the token's `org` claim — never `@OrgScoped`). The subject acts for THEMSELVES.
 * GET /required (the join prompt; a self-read, not audited); POST /accept, /decline,
 * /withdraw (each an immutable ConsentRecord through the 009 hash-chained recorder).
 */
@ApiTags('consent')
@Controller('session/:meetingId/consent')
export class ConsentSessionController {
  constructor(private readonly consent: ConsentSessionService) {}

  @Public()
  @Get('required')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'sessionToken', required: false, type: 'string' })
  @ApiOperation({ summary: "The meeting's required consent notices for me — not audited" })
  @ApiOkResponse({ type: RequiredConsentDto })
  async required(
    @Param('meetingId') meetingId: string,
    @Query('sessionToken') sessionTokenQuery: string | undefined,
    @Req() req: Request,
  ): Promise<RequiredConsentDto> {
    const sessionToken = sessionTokenQuery ?? bearerOf(req);
    return this.consent.getRequired(meetingId, sessionToken);
  }

  @Public()
  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Accept a required notice (immutable ACCEPT) — consent.accepted' })
  @ApiOkResponse({ type: ConsentDecisionResultDto })
  async accept(
    @Param('meetingId') meetingId: string,
    @Body() dto: AcceptConsentDto,
    @Req() req: Request,
  ): Promise<ConsentDecisionResultDto> {
    const correlationId = dto.correlationId ?? correlationOf(req);
    return this.consent.accept(meetingId, {
      sessionToken: dto.sessionToken,
      policyVersionId: dto.policyVersionId,
      ...(dto.presentedLocale !== undefined ? { presentedLocale: dto.presentedLocale } : {}),
      ...(dto.acknowledgmentText !== undefined
        ? { acknowledgmentText: dto.acknowledgmentText }
        : {}),
      ...(dto.acknowledgmentMethod !== undefined
        ? { acknowledgmentMethod: dto.acknowledgmentMethod }
        : {}),
      ...(correlationId !== '' ? { correlationId } : {}),
    });
  }

  @Public()
  @Post('decline')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Decline a required notice (held in lobby) — consent.declined' })
  @ApiOkResponse({ type: ConsentDecisionResultDto })
  async decline(
    @Param('meetingId') meetingId: string,
    @Body() dto: DeclineConsentDto,
    @Req() req: Request,
  ): Promise<ConsentDecisionResultDto> {
    const correlationId = dto.correlationId ?? correlationOf(req);
    return this.consent.decline(meetingId, {
      sessionToken: dto.sessionToken,
      policyVersionId: dto.policyVersionId,
      ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
      ...(correlationId !== '' ? { correlationId } : {}),
    });
  }

  @Public()
  @Post('withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Withdraw own consent (immutable WITHDRAW) — consent.withdrawn' })
  @ApiOkResponse({ type: ConsentDecisionResultDto })
  async withdraw(
    @Param('meetingId') meetingId: string,
    @Body() dto: WithdrawConsentDto,
    @Req() req: Request,
  ): Promise<ConsentDecisionResultDto> {
    const correlationId = dto.correlationId ?? correlationOf(req);
    return this.consent.withdraw(meetingId, {
      sessionToken: dto.sessionToken,
      policyId: dto.policyId,
      ...(correlationId !== '' ? { correlationId } : {}),
    });
  }
}
