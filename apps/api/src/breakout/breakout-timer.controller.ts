import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Put,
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
import { BreakoutTimerService } from './breakout-timer.service.js';
import {
  BreakoutTimerResponseDto,
  ClearTimerRequest,
  ExtendTimerRequest,
  SetTimerRequest,
} from './dto/breakout.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * T060 — the PUBLIC breakout-timer surface (US6). `@Public()`, the session token
 * verified in-handler; host-only (default-deny in the service). set / extend /
 * clear the server-authoritative timer. NOTE: end-early is NOT a timer endpoint —
 * it is DELETE /session/:meetingId/breakouts (the US3 return-all).
 */
@ApiTags('session')
@Controller('session')
export class BreakoutTimerController {
  constructor(private readonly timer: BreakoutTimerService) {}

  @Public()
  @Put(':meetingId/breakouts/timer')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Set a breakout time limit — host-only (FR-012)' })
  @ApiOkResponse({ type: BreakoutTimerResponseDto })
  async setTimer(
    @Param('meetingId') meetingId: string,
    @Body() dto: SetTimerRequest,
    @Req() req: Request,
  ): Promise<BreakoutTimerResponseDto> {
    const timer = await this.timer.setTimer({
      sessionToken: dto.sessionToken,
      meetingId,
      durationSec: dto.durationSec,
      correlationId: correlationOf(req),
    });
    return { timer };
  }

  @Public()
  @Patch(':meetingId/breakouts/timer')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Extend the breakout timer — host-only (FR-013)' })
  @ApiOkResponse({ type: BreakoutTimerResponseDto })
  async extendTimer(
    @Param('meetingId') meetingId: string,
    @Body() dto: ExtendTimerRequest,
    @Req() req: Request,
  ): Promise<BreakoutTimerResponseDto> {
    const timer = await this.timer.extendTimer({
      sessionToken: dto.sessionToken,
      meetingId,
      extendBySec: dto.extendBySec,
      correlationId: correlationOf(req),
    });
    return { timer };
  }

  @Public()
  @Delete(':meetingId/breakouts/timer')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Clear the breakout timer — host-only (breakouts stay open)' })
  @ApiOkResponse({ type: BreakoutTimerResponseDto })
  async clearTimer(
    @Param('meetingId') meetingId: string,
    @Body() dto: ClearTimerRequest,
    @Req() req: Request,
  ): Promise<BreakoutTimerResponseDto> {
    const timer = await this.timer.clearTimer({
      sessionToken: dto.sessionToken,
      meetingId,
      correlationId: correlationOf(req),
    });
    return { timer };
  }
}
