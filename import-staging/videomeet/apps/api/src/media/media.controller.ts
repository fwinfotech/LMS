import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AppException } from '../common/app.exception.js';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import {
  MediaTokenRequestDto,
  MediaTokenResponseDto,
} from './dto/media-access.dto.js';
import {
  ConnectSessionDto,
  LeaveSessionDto,
  RosterEntryDto,
  SessionRoomDto,
  UpdateSelfStateDto,
} from './dto/session-room.dto.js';
import { MediaService } from './media.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * T029/T038/T048 — the PUBLIC media surface (media-access.md, session-room.md).
 * `@Public()`: the feature-002 `guest_session`/`meeting_host` session token is
 * verified IN-HANDLER via the service (R6), never `@OrgScoped`. The token is
 * minted ONLY after admission (003) succeeds — this controller consumes 003's
 * handoff and mints no new join token (plan "Owned capability").
 */
@ApiTags('session')
@Controller('session')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Public()
  @Post('media-token')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Mint a short-lived role-scoped media credential for an ADMITTED arrival (US6, default-deny)',
  })
  @ApiCreatedResponse({ type: MediaTokenResponseDto })
  async mint(
    @Body() dto: MediaTokenRequestDto,
    @Req() req: Request,
  ): Promise<MediaTokenResponseDto> {
    return this.media.mintToken(dto.sessionToken, dto.deviceLabel, correlationOf(req));
  }

  @Public()
  @Post('media-token/renew')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Transparent media-credential renewal for an entitled, connected participant (FR-025)' })
  @ApiOkResponse({ type: MediaTokenResponseDto })
  async renew(
    @Body() dto: MediaTokenRequestDto,
    @Req() req: Request,
  ): Promise<MediaTokenResponseDto> {
    return this.media.renewToken(dto.sessionToken, correlationOf(req));
  }

  @Public()
  @Get(':meetingId/room')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "The participant's authoritative room view: mode, self role, roster (FR-027)" })
  @ApiOkResponse({ type: SessionRoomDto })
  async room(
    @Param('meetingId') meetingId: string,
    @Headers('authorization') authorization: string | undefined,
  ): Promise<SessionRoomDto> {
    const token = bearer(authorization);
    return this.media.getRoom(token, meetingId);
  }

  @Public()
  @Post(':meetingId/connect')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Connect-confirmation / reconnect liveness (CONNECTING→CONNECTED, FR-001/FR-017)' })
  @ApiOkResponse({ type: RosterEntryDto })
  async connect(
    @Param('meetingId') meetingId: string,
    @Body() dto: ConnectSessionDto,
  ): Promise<RosterEntryDto> {
    return this.media.confirmConnected(dto.sessionToken, meetingId, {
      ...(dto.connectionState !== undefined ? { connectionState: dto.connectionState } : {}),
      ...(dto.hasMicCapability !== undefined ? { hasMicCapability: dto.hasMicCapability } : {}),
    });
  }

  @Public()
  @Patch(':meetingId/self')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Update OWN media state — mute/camera/audio-first/quality (FR-004, self-only)' })
  @ApiOkResponse({ type: RosterEntryDto })
  async self(
    @Param('meetingId') meetingId: string,
    @Body() dto: UpdateSelfStateDto,
  ): Promise<RosterEntryDto> {
    return this.media.updateSelf(dto.sessionToken, meetingId, {
      ...(dto.micMuted !== undefined ? { micMuted: dto.micMuted } : {}),
      ...(dto.cameraOn !== undefined ? { cameraOn: dto.cameraOn } : {}),
      ...(dto.audioFirst !== undefined ? { audioFirst: dto.audioFirst } : {}),
      ...(dto.qualityLevel !== undefined ? { qualityLevel: dto.qualityLevel } : {}),
      ...(dto.noiseSuppression !== undefined ? { noiseSuppression: dto.noiseSuppression } : {}),
    });
  }

  @Public()
  @Post(':meetingId/leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Clean leave (idempotent, 204); sets droppedAt for 003 re-admission (R9)' })
  async leave(
    @Param('meetingId') meetingId: string,
    @Body() dto: LeaveSessionDto,
  ): Promise<void> {
    await this.media.leave(dto.sessionToken, meetingId);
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
