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
import { PrivilegeService } from './privilege.service.js';
import { SealedSessionService } from './sealed-session.service.js';
import {
  MarkPrivilegeStartDto,
  MarkPrivilegeStopDto,
  PrivilegeIntervalDto,
  PrivilegeStateDto,
  SealSessionDto,
  SealedSessionDto,
} from './dto/privilege.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer for GET (the 004/008 room-read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * Feature 030 — the PUBLIC privilege/seal control surface (US1/US3). `@Public()`, the
 * 002 `meeting_host`/`guest_session` token verified in-handler by the service; never
 * `@OrgScoped` (the 004/008 pattern). Host mark-start/mark-stop (host-only, default-deny
 * re-checked server-side), seal/unseal (host-only), and the participant privilege/seal
 * state read (drives the indicator on join).
 */
@ApiTags('session')
@Controller('session')
export class PrivilegeController {
  constructor(
    private readonly privilege: PrivilegeService,
    private readonly sealedSessions: SealedSessionService,
  ) {}

  @Public()
  @Post(':meetingId/privilege/mark/start')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Open a privilege interval — host-only, default-deny re-checked server-side (FR-001/FR-002)',
  })
  @ApiOkResponse({ type: PrivilegeIntervalDto })
  async markStart(
    @Param('meetingId') meetingId: string,
    @Body() dto: MarkPrivilegeStartDto,
    @Req() req: Request,
  ): Promise<PrivilegeIntervalDto> {
    return this.privilege.markStart({
      sessionToken: dto.sessionToken,
      meetingId,
      ...(dto.label !== undefined ? { label: dto.label } : {}),
      ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/privilege/mark/stop')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Close the open privilege interval — host-only (FR-002)' })
  @ApiOkResponse({ type: PrivilegeIntervalDto })
  async markStop(
    @Param('meetingId') meetingId: string,
    @Body() dto: MarkPrivilegeStopDto,
    @Req() req: Request,
  ): Promise<PrivilegeIntervalDto> {
    return this.privilege.markStop({
      sessionToken: dto.sessionToken,
      meetingId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/seal')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Seal the session (in-camera) — host-only, default-deny + audited (FR-005)' })
  @ApiOkResponse({ type: SealedSessionDto })
  async seal(
    @Param('meetingId') meetingId: string,
    @Body() dto: SealSessionDto,
    @Req() req: Request,
  ): Promise<SealedSessionDto> {
    return this.sealedSessions.seal({
      sessionToken: dto.sessionToken,
      meetingId,
      ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/unseal')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Unseal the session — host-only; restores access (FR-005)' })
  @ApiOkResponse({ type: SealedSessionDto })
  async unseal(
    @Param('meetingId') meetingId: string,
    @Body() dto: SealSessionDto,
    @Req() req: Request,
  ): Promise<SealedSessionDto> {
    return this.sealedSessions.unseal({
      sessionToken: dto.sessionToken,
      meetingId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get(':meetingId/privilege')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read the room privilege/seal indicator — drives the indicator on join (US1)' })
  @ApiOkResponse({ type: PrivilegeStateDto })
  async getState(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<PrivilegeStateDto> {
    return this.privilege.getState({ sessionToken: bearerOf(req), meetingId });
  }
}
