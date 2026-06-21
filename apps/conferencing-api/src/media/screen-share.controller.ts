import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import {
  CancelShareRequestDto,
  DecideShareRequestDto,
  RequestShareDto,
  SetSpotlightDto,
  ShareRequestDto,
  ShareStateDto,
  SpotlightDto,
  StartShareDto,
  StartShareResponseDto,
  StopShareDto,
} from './dto/screen-share.dto.js';
import { ScreenShareService } from './screen-share.service.js';
import { ScreenShareRequestService } from './screen-share-request.service.js';
import { ScreenShareSpotlightService } from './screen-share-spotlight.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * T024/T044/T049 — the PUBLIC screen-share surface (US1/US3/US4). `@Public()`,
 * the session token verified in-handler by each service; never `@OrgScoped` (the
 * 004 pattern). Start/stop/state read + spotlight + request-to-share. The host
 * permission-control surface lives on a sibling controller (US2).
 */
@ApiTags('session')
@Controller('session')
export class ScreenShareController {
  constructor(
    private readonly share: ScreenShareService,
    private readonly requests: ScreenShareRequestService,
    private readonly spotlight: ScreenShareSpotlightService,
  ) {}

  @Public()
  @Get(':meetingId/share')
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read the authoritative share state (FR-024)' })
  @ApiOkResponse({ type: ShareStateDto })
  async getShareState(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<ShareStateDto> {
    const token = bearerOf(req);
    return this.share.getShareState(token, meetingId);
  }

  @Public()
  @Post(':meetingId/share/start')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Start a screen/window/tab share — default-deny, one-active-share (FR-001/FR-005/FR-014)',
  })
  @ApiOkResponse({ type: StartShareResponseDto })
  async startShare(
    @Param('meetingId') meetingId: string,
    @Body() dto: StartShareDto,
    @Req() req: Request,
  ): Promise<StartShareResponseDto> {
    return this.share.startShare(dto.sessionToken, meetingId, dto.contentType, correlationOf(req));
  }

  @Public()
  @Post(':meetingId/share/stop')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Stop a share — presenter (own) or host (any), idempotent (FR-003/FR-008)',
  })
  @ApiNoContentResponse()
  async stopShare(
    @Param('meetingId') meetingId: string,
    @Body() dto: StopShareDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.share.stopShare(dto.sessionToken, meetingId, dto.shareEventId, correlationOf(req));
  }

  @Public()
  @Post(':meetingId/share/spotlight')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Set the presenter spotlight — host-only, LWW, recorded (FR-017/FR-019)',
  })
  @ApiOkResponse({ type: SpotlightDto })
  async setSpotlight(
    @Param('meetingId') meetingId: string,
    @Body() dto: SetSpotlightDto,
    @Req() req: Request,
  ): Promise<SpotlightDto> {
    return this.spotlight.setSpotlight(
      dto.sessionToken,
      meetingId,
      dto.spotlightParticipantId,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/share/request')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Request to share — notifies the host (FR-010/FR-013)' })
  @ApiOkResponse({ type: ShareRequestDto })
  async request(
    @Param('meetingId') meetingId: string,
    @Body() dto: RequestShareDto,
    @Req() req: Request,
  ): Promise<ShareRequestDto> {
    return this.requests.request(dto.sessionToken, meetingId, correlationOf(req));
  }

  @Public()
  @Post(':meetingId/share/request/:shareEventId/decision')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'shareEventId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Host grants or denies a pending request (FR-011)' })
  @ApiOkResponse({ type: ShareRequestDto })
  async decide(
    @Param('meetingId') meetingId: string,
    @Param('shareEventId') shareEventId: string,
    @Body() dto: DecideShareRequestDto,
    @Req() req: Request,
  ): Promise<ShareRequestDto> {
    return this.requests.decide(
      dto.sessionToken,
      meetingId,
      shareEventId,
      dto.decision,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/share/request/:shareEventId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'shareEventId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Requester cancels a pending request (FR-012)' })
  @ApiOkResponse({ type: ShareRequestDto })
  async cancel(
    @Param('meetingId') meetingId: string,
    @Param('shareEventId') shareEventId: string,
    @Body() dto: CancelShareRequestDto,
    @Req() req: Request,
  ): Promise<ShareRequestDto> {
    return this.requests.cancel(dto.sessionToken, meetingId, shareEventId, correlationOf(req));
  }
}

/** The session token is sent as a Bearer for GET (the room read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}
