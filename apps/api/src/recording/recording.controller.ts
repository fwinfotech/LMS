import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { RecordingService } from './recording.service.js';
import {
  RecordingDto,
  RecordingStateDto,
  StartRecordingDto,
  StopRecordingDto,
} from './dto/recording.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer for GET (the 004 room-read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * T029 — the PUBLIC recording control surface (US1/US2/US7). `@Public()`, the 002
 * `meeting_host`/`guest_session` token verified in-handler by the service; never
 * `@OrgScoped` (the 004/005/006/007 pattern). Host start/stop (host-only,
 * consent-gated, default-deny re-checked server-side) and the participant
 * recording-state read (any admitted participant — the not-secret indicator).
 */
@ApiTags('session')
@Controller('session')
export class RecordingController {
  constructor(private readonly recording: RecordingService) {}

  @Public()
  @Post(':meetingId/recording/start')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Start recording — host-only, consent-gated, default-deny re-checked server-side (FR-001/FR-006/US7)',
  })
  @ApiOkResponse({ type: RecordingDto })
  async start(
    @Param('meetingId') meetingId: string,
    @Body() dto: StartRecordingDto,
    @Req() req: Request,
  ): Promise<RecordingDto> {
    return this.recording.start({
      sessionToken: dto.sessionToken,
      meetingId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/recording/stop')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Stop recording — host-only; finalize + contentHash; clear the indicator (FR-005/US1)',
  })
  @ApiOkResponse({ type: RecordingDto })
  async stop(
    @Param('meetingId') meetingId: string,
    @Body() dto: StopRecordingDto,
    @Req() req: Request,
  ): Promise<RecordingDto> {
    return this.recording.stop({
      sessionToken: dto.sessionToken,
      meetingId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get(':meetingId/recording')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Read the room recording state — drives the indicator on join (FR-002/FR-003)',
  })
  @ApiOkResponse({ type: RecordingStateDto })
  async getState(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<RecordingStateDto> {
    return this.recording.getState({
      sessionToken: bearerOf(req),
      meetingId,
    });
  }
}
