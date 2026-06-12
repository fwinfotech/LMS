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
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { AttendanceSessionService } from './attendance-session.service.js';
import {
  AttendanceFinalizeResultDto,
  FinalizeAttendanceWithTokenDto,
} from './dto/attendance-finalize.dto.js';
import { AttendanceRecordItemDto } from './dto/attendance-report.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token sent as a Bearer for GET (the 004 room-read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * T056/T090 — the PUBLIC session/self attendance surface. `@Public()`, the 002
 * meeting_host/guest_session token verified IN-HANDLER by the service (never `@OrgScoped` —
 * the recording-surface pattern). Host-token finalize (the in-session close flow) and the
 * participant self-view (own attendance record + own certificates only — FR-033).
 */
@ApiTags('session')
@Controller()
export class AttendanceController {
  constructor(private readonly session: AttendanceSessionService) {}

  @Public()
  @Post('sessions/:mediaSessionId/attendance:finalize')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'mediaSessionId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Finalize a session attendance — host token in-handler' })
  @ApiOkResponse({ type: AttendanceFinalizeResultDto })
  async finalize(
    @Param('mediaSessionId') mediaSessionId: string,
    @Body() dto: FinalizeAttendanceWithTokenDto,
    @Req() req: Request,
  ): Promise<AttendanceFinalizeResultDto> {
    return this.session.finalizeWithToken({
      sessionToken: dto.sessionToken,
      mediaSessionId,
      issueCertificates: dto.issueCertificates ?? false,
      correlationId: dto.correlationId ?? correlationOf(req),
    });
  }

  @Public()
  @Get('sessions/:mediaSessionId/attendance/me')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'mediaSessionId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'My own attendance for a session — token in-handler, own only' })
  @ApiOkResponse({ type: AttendanceRecordItemDto })
  async myAttendance(
    @Param('mediaSessionId') mediaSessionId: string,
    @Query('token') tokenQuery: string | undefined,
    @Req() req: Request,
  ): Promise<AttendanceRecordItemDto> {
    const token = tokenQuery ?? bearerOf(req);
    return this.session.myAttendance({ sessionToken: token, mediaSessionId });
  }
}
