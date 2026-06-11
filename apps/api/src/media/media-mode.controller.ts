import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { RoomModeDto, SetRoomModeDto } from './dto/session-room.dto.js';
import { MediaModeService } from './media-mode.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * T065 — host-authoritative room-mode change (US4, session-room.md). `@Public()`,
 * token verified in-handler; the service requires the token resolve to a host
 * (default-deny + recorded media.mode_change_denied otherwise — R5).
 */
@ApiTags('session')
@Controller('session')
export class MediaModeController {
  constructor(private readonly modes: MediaModeService) {}

  @Public()
  @Post(':meetingId/mode')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Set the room mode — host-only, audited, last-write-wins (FR-021/FR-022/FR-023)',
  })
  @ApiOkResponse({ type: RoomModeDto })
  async setMode(
    @Param('meetingId') meetingId: string,
    @Body() dto: SetRoomModeDto,
    @Req() req: Request,
  ): Promise<RoomModeDto> {
    return this.modes.setMode(dto.sessionToken, meetingId, dto.mode, correlationOf(req));
  }
}
