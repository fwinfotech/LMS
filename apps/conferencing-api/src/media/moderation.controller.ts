import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import {
  EjectParticipantDto,
  ForceMuteDto,
  ModerationActionResultDto,
} from './dto/moderation.dto.js';
import { ModerationService } from './moderation.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * Feature 027 — the PUBLIC moderation surface (US1). `@Public()`, the host/assistant
 * session token verified in-handler by the service; never `@OrgScoped` (the 004/005
 * pattern). Force-mute / unmute / eject. Default-deny + recorded
 * moderation.action_denied for a non-host/non-assistant caller (FR-001).
 */
@ApiTags('session')
@Controller('session')
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Public()
  @Post(':meetingId/moderation/force-mute')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Force-mute a participant — host/assistant only, sticky (FR-002)' })
  @ApiOkResponse({ type: ModerationActionResultDto })
  async forceMute(
    @Param('meetingId') meetingId: string,
    @Body() dto: ForceMuteDto,
    @Req() req: Request,
  ): Promise<ModerationActionResultDto> {
    return this.moderation.forceMute(
      dto.sessionToken,
      meetingId,
      dto.participantId,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/moderation/unmute')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Lift a force-mute — host/assistant only, restores self-control (FR-002)',
  })
  @ApiOkResponse({ type: ModerationActionResultDto })
  async unmute(
    @Param('meetingId') meetingId: string,
    @Body() dto: ForceMuteDto,
    @Req() req: Request,
  ): Promise<ModerationActionResultDto> {
    return this.moderation.unmute(
      dto.sessionToken,
      meetingId,
      dto.participantId,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/moderation/eject')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Eject a participant — host/assistant only; cannot rejoin a locked room (FR-003)',
  })
  @ApiOkResponse({ type: ModerationActionResultDto })
  async eject(
    @Param('meetingId') meetingId: string,
    @Body() dto: EjectParticipantDto,
    @Req() req: Request,
  ): Promise<ModerationActionResultDto> {
    return this.moderation.eject(
      dto.sessionToken,
      meetingId,
      dto.participantId,
      correlationOf(req),
    );
  }
}
