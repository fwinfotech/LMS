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
import { BreakoutMembershipService } from './breakout-membership.service.js';
import { BreakoutObserverService } from './breakout-observer.service.js';
import {
  AssignRequest,
  MoveRequest,
  MovePlacementDto,
  MyBreakoutPlacementDto,
  ObserveRequest,
} from './dto/breakout.dto.js';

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
 * T029/T036/T048 — the PUBLIC breakout-membership surface (US1/US2/US4). `@Public()`,
 * the session token verified in-handler by each service; never `@OrgScoped` (the
 * 004/005/006 pattern). assign, move (incl. back to main), observe (visible), and
 * the caller's own placement + target-room credential.
 */
@ApiTags('session')
@Controller('session')
export class BreakoutMembershipController {
  constructor(
    private readonly membership: BreakoutMembershipService,
    private readonly observer: BreakoutObserverService,
  ) {}

  @Public()
  @Post(':meetingId/breakouts/assign')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Assign a participant to a breakout — host-only (FR-005)' })
  @ApiOkResponse({ type: MovePlacementDto })
  async assign(
    @Param('meetingId') meetingId: string,
    @Body() dto: AssignRequest,
    @Req() req: Request,
  ): Promise<MovePlacementDto> {
    return this.membership.assign({
      sessionToken: dto.sessionToken,
      meetingId,
      participantId: dto.participantId,
      roomId: dto.roomId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/breakouts/move')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Move a participant between rooms or back to main — host-only (FR-005)' })
  @ApiOkResponse({ type: MovePlacementDto })
  async move(
    @Param('meetingId') meetingId: string,
    @Body() dto: MoveRequest,
    @Req() req: Request,
  ): Promise<MovePlacementDto> {
    return this.membership.move({
      sessionToken: dto.sessionToken,
      meetingId,
      participantId: dto.participantId,
      roomId: dto.roomId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/breakouts/observe')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Host/assistant join a breakout to observe — VISIBLE (FR-016)' })
  @ApiOkResponse({ type: MyBreakoutPlacementDto })
  async observe(
    @Param('meetingId') meetingId: string,
    @Body() dto: ObserveRequest,
    @Req() req: Request,
  ): Promise<MyBreakoutPlacementDto> {
    return this.observer.observe({
      sessionToken: dto.sessionToken,
      meetingId,
      roomId: dto.roomId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get(':meetingId/breakouts/me')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'My placement + target-room credential — self-read, NOT audited' })
  @ApiOkResponse({ type: MyBreakoutPlacementDto })
  async myPlacement(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<MyBreakoutPlacementDto> {
    return this.membership.myPlacement({
      sessionToken: bearerOf(req),
      meetingId,
    });
  }
}
