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
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import {
  DecideHandRaiseDto,
  HandRaiseDto,
  HandRaiseQueueDto,
  LowerHandDto,
  RaiseHandDto,
} from './dto/moderation.dto.js';
import { HandRaiseService } from './hand-raise.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer for the queue GET (the room read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * Feature 027 — the PUBLIC hand-raise surface (US2). `@Public()`, the session token
 * verified in-handler. A participant raises/lowers; the host/assistant reads the
 * FIFO queue + acknowledges/dismisses. Default-deny on the queue read + decision.
 */
@ApiTags('session')
@Controller('session')
export class HandRaiseController {
  constructor(private readonly handRaise: HandRaiseService) {}

  @Public()
  @Get(':meetingId/hand-raises')
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read the FIFO hand-raise queue — host/assistant only (FR-004)' })
  @ApiOkResponse({ type: HandRaiseQueueDto })
  async getQueue(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<HandRaiseQueueDto> {
    return this.handRaise.getQueue(bearerOf(req), meetingId);
  }

  @Public()
  @Post(':meetingId/hand-raises')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Raise a hand — one live raise per identity, duplicate 409 (FR-004)' })
  @ApiCreatedResponse({ type: HandRaiseDto })
  async raise(
    @Param('meetingId') meetingId: string,
    @Body() dto: RaiseHandDto,
    @Req() req: Request,
  ): Promise<HandRaiseDto> {
    return this.handRaise.raise(dto.sessionToken, meetingId, correlationOf(req));
  }

  @Public()
  @Post(':meetingId/hand-raises/:handRaiseId/decision')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'handRaiseId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Acknowledge or dismiss one raise — host/assistant, per-row (FR-004)' })
  @ApiOkResponse({ type: HandRaiseDto })
  async decide(
    @Param('meetingId') meetingId: string,
    @Param('handRaiseId') handRaiseId: string,
    @Body() dto: DecideHandRaiseDto,
    @Req() req: Request,
  ): Promise<HandRaiseDto> {
    return this.handRaise.decide(
      dto.sessionToken,
      meetingId,
      handRaiseId,
      dto.decision,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/hand-raises/:handRaiseId/lower')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'handRaiseId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Lower your own hand — only the raiser (FR-004)' })
  @ApiOkResponse({ type: HandRaiseDto })
  async lower(
    @Param('meetingId') meetingId: string,
    @Param('handRaiseId') handRaiseId: string,
    @Body() dto: LowerHandDto,
    @Req() req: Request,
  ): Promise<HandRaiseDto> {
    return this.handRaise.lower(
      dto.sessionToken,
      meetingId,
      handRaiseId,
      correlationOf(req),
    );
  }
}
