import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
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
import { API_ENV, type ApiEnv } from '../config/env.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { BreakoutService } from './breakout.service.js';
import { BreakoutAutoAssignService } from './breakout-auto-assign.service.js';
import { BreakoutReturnService } from './breakout-return.service.js';
import {
  AutoAssignRequest,
  AutoAssignResultDto,
  BreakoutRoomDto,
  BreakoutStateDto,
  CloseBreakoutsRequest,
  CreateRoomRequest,
  OpenBreakoutsRequest,
  ReturnAllResultDto,
} from './dto/breakout.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * T030/T042/T054 — the PUBLIC breakout lifecycle surface (US1/US3/US5). `@Public()`,
 * the session token verified in-handler; never `@OrgScoped` (the 004/005/006
 * pattern). open (create + name), read state, create room, auto-assign, close
 * (return-all). All write endpoints are host-authorized (default-deny in the service).
 */
@ApiTags('session')
@Controller('session')
export class BreakoutController {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly breakout: BreakoutService,
    private readonly autoAssign: BreakoutAutoAssignService,
    private readonly returns: BreakoutReturnService,
  ) {}

  @Public()
  @Post(':meetingId/breakouts')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Open breakouts (create + name >=2 rooms) — host-only (FR-001)' })
  @ApiCreatedResponse({ type: BreakoutStateDto })
  async open(
    @Param('meetingId') meetingId: string,
    @Body() dto: OpenBreakoutsRequest,
    @Req() req: Request,
  ): Promise<BreakoutStateDto> {
    return this.breakout.openBreakouts({
      sessionToken: dto.sessionToken,
      meetingId,
      rooms: dto.rooms.map((r) => ({ name: r.name })),
      ...(dto.timer !== undefined ? { timer: { durationSec: dto.timer.durationSec } } : {}),
      closingWarningSec: this.env.breakoutClosingWarningSec,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get(':meetingId/breakouts')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read the authoritative breakout state (FR-024)' })
  @ApiOkResponse({ type: BreakoutStateDto })
  async getState(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<BreakoutStateDto> {
    return this.breakout.getState({ sessionToken: bearerOf(req), meetingId });
  }

  @Public()
  @Post(':meetingId/breakouts/rooms')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create an additional breakout room — host-only (FR-001)' })
  @ApiCreatedResponse({ type: BreakoutRoomDto })
  async createRoom(
    @Param('meetingId') meetingId: string,
    @Body() dto: CreateRoomRequest,
    @Req() req: Request,
  ): Promise<BreakoutRoomDto> {
    return this.breakout.createRoom({
      sessionToken: dto.sessionToken,
      meetingId,
      name: dto.name,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/breakouts/auto-assign')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Auto-assign participants across rooms — host-only (FR-010)' })
  @ApiOkResponse({ type: AutoAssignResultDto })
  async autoAssignParticipants(
    @Param('meetingId') meetingId: string,
    @Body() dto: AutoAssignRequest,
    @Req() req: Request,
  ): Promise<AutoAssignResultDto> {
    return this.autoAssign.autoAssign({
      sessionToken: dto.sessionToken,
      meetingId,
      ...(dto.strategy !== undefined ? { strategy: dto.strategy } : {}),
      ...(dto.groups !== undefined
        ? {
            groups: dto.groups.map((g) => ({ roomId: g.roomId, participantIds: g.participantIds })),
          }
        : {}),
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Delete(':meetingId/breakouts')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Close breakouts (return all) — host-only, idempotent (FR-006)' })
  @ApiOkResponse({ type: ReturnAllResultDto })
  async close(
    @Param('meetingId') meetingId: string,
    @Body() dto: CloseBreakoutsRequest,
    @Req() req: Request,
  ): Promise<ReturnAllResultDto> {
    return this.returns.closeForManualReturn({
      sessionToken: dto.sessionToken,
      meetingId,
      correlationId: correlationOf(req),
    });
  }
}
