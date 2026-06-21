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
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { TranscriptionService } from './transcription.service.js';
import {
  GenerateSummaryDto,
  StartTranscriptionDto,
  StopTranscriptionDto,
  SummaryResultDto,
  TranscriptionStateDto,
  TranscriptionStopResultDto,
} from './dto/transcription.dto.js';

/** The session token is sent as a Bearer (or ?sessionToken=) for GET (the 004/008/012 pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * Feature 033 — the PUBLIC host AI-transcription surface (US1/US3). `@Public()`; the 002
 * meeting_host token is verified IN-HANDLER by the service (raw client, scoped by the token's
 * `org` claim — never `@OrgScoped`). start (AI-consent gate FIRST — BLOCKED ⇒ 403, nothing
 * produced), stop (finalize → encrypt-at-rest → contentHash), summary (re-checks AI consent),
 * and the GET state read (facts only, NEVER the transcript text).
 */
@ApiTags('transcription')
@Controller('session/:meetingId/transcription')
export class TranscriptionController {
  constructor(private readonly transcription: TranscriptionService) {}

  @Public()
  @Post('start')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Start AI transcription — AI-consent gate first (opt-in; BLOCKED ⇒ 403, nothing produced)',
  })
  @ApiOkResponse({ type: TranscriptionStateDto })
  async start(
    @Param('meetingId') meetingId: string,
    @Body() dto: StartTranscriptionDto,
  ): Promise<TranscriptionStateDto> {
    return this.transcription.start(meetingId, dto.sessionToken);
  }

  @Public()
  @Post('stop')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Stop AI transcription — finalize + encrypt the transcript at rest' })
  @ApiOkResponse({ type: TranscriptionStopResultDto })
  async stop(
    @Param('meetingId') meetingId: string,
    @Body() dto: StopTranscriptionDto,
  ): Promise<TranscriptionStopResultDto> {
    return this.transcription.stop(meetingId, dto.sessionToken);
  }

  @Public()
  @Post('summary')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Generate a summary / SOAP-note draft — re-checks AI consent (withdraw ⇒ 403)',
  })
  @ApiOkResponse({ type: SummaryResultDto })
  async summary(
    @Param('meetingId') meetingId: string,
    @Body() dto: GenerateSummaryDto,
  ): Promise<SummaryResultDto> {
    return this.transcription.generateSummary(
      meetingId,
      dto.sessionToken,
      dto.summaryType,
    );
  }

  @Public()
  @Get('state')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'sessionToken', required: false, type: 'string' })
  @ApiOperation({ summary: 'The AI-transcription state for me — facts only, not audited' })
  @ApiOkResponse({ type: TranscriptionStateDto })
  async state(
    @Param('meetingId') meetingId: string,
    @Query('sessionToken') sessionTokenQuery: string | undefined,
    @Req() req: Request,
  ): Promise<TranscriptionStateDto> {
    const sessionToken = sessionTokenQuery ?? bearerOf(req);
    return this.transcription.getState(meetingId, sessionToken);
  }
}
