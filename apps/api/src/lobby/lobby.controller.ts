import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AppException } from '../common/app.exception.js';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import {
  ArrivalSelfResponseDto,
  BeginArrivalDto,
  LeaveArrivalDto,
} from './dto/arrivals.dto.js';
import { LobbyService } from './lobby.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * T032 — the PUBLIC arrival surface (arrivals.md). `@Public()`: the feature-002
 * `guest_session`/`meeting_host` session token is verified IN-HANDLER via the
 * service (R6), never `@OrgScoped`. T016 verification: the lobby CONSUMES the
 * 002 join tokens — it mints no new join token (plan "Capability this feature
 * OWNS"); `meeting_host`/`guest_session` purposes already exist in
 * token.service.ts, verified here exactly as join.controller.ts does.
 */
@ApiTags('lobby')
@Controller('lobby')
export class LobbyController {
  constructor(private readonly lobby: LobbyService) {}

  @Public()
  @Post('arrivals')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Begin (or resume) waiting — the admission engine decides the outcome (FR-001..FR-003)',
  })
  @ApiCreatedResponse({ type: ArrivalSelfResponseDto })
  async begin(
    @Body() dto: BeginArrivalDto,
    @Req() req: Request,
  ): Promise<ArrivalSelfResponseDto> {
    const arrival = await this.lobby.beginWaiting(
      dto.sessionToken,
      dto.reasonForVisit,
      correlationOf(req),
      dto.reproof,
    );
    return { arrival };
  }

  @Public()
  @Get('arrivals/me')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Poll own waiting status (refreshes lastSeenAt — R12)' })
  @ApiOkResponse({ type: ArrivalSelfResponseDto })
  async me(
    @Headers('authorization') authorization: string | undefined,
  ): Promise<ArrivalSelfResponseDto> {
    const token = bearer(authorization);
    const arrival = await this.lobby.getOwnStatus(token);
    return { arrival };
  }

  @Public()
  @Post('arrivals/leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Voluntarily abandon the waiting room (idempotent, 204)' })
  async leave(
    @Body() dto: LeaveArrivalDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.lobby.leave(dto.sessionToken, correlationOf(req));
  }
}

function bearer(authorization: string | undefined): string {
  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
    throw new AppException(
      HttpStatus.FORBIDDEN,
      'INVALID_TOKEN',
      'A session token is required',
    );
  }
  return authorization.slice(7);
}
