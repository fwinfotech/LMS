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
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { IdentityVerificationService } from './identity-verification.service.js';
import {
  IdentityVerificationDto,
  VerifyIdentityDto,
} from './dto/identity-verification.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer (or ?sessionToken=) for GET (the 004/011/012 pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * Feature 029 — the PUBLIC participant identity-proofing surface (US1). `@Public()`; the 002
 * meeting_host/guest_session token is verified IN-HANDLER by the service (raw client, scoped by
 * the token's `org` claim — never `@OrgScoped`). The subject acts for THEMSELVES.
 * POST /verify runs the proofing ceremony (idempotent; → VERIFIED | REJECTED); GET /status is
 * the subject's own current status (a self-read, not audited).
 */
@ApiTags('verified-identity')
@Controller('session/:meetingId/identity')
export class IdentityVerificationController {
  constructor(private readonly identity: IdentityVerificationService) {}

  @Public()
  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Run my identity-proofing ceremony — identity_verification.verified|rejected',
  })
  @ApiOkResponse({ type: IdentityVerificationDto })
  async verify(
    @Param('meetingId') meetingId: string,
    @Body() dto: VerifyIdentityDto,
    @Req() req: Request,
  ): Promise<IdentityVerificationDto> {
    const correlationId = dto.correlationId ?? correlationOf(req);
    return this.identity.verify(meetingId, {
      sessionToken: dto.sessionToken,
      ...(dto.challenge !== undefined ? { challenge: dto.challenge } : {}),
      ...(correlationId !== '' ? { correlationId } : {}),
    });
  }

  @Public()
  @Get('status')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'sessionToken', required: false, type: 'string' })
  @ApiOperation({ summary: 'My current identity-verification status — not audited' })
  @ApiOkResponse({ type: IdentityVerificationDto })
  async status(
    @Param('meetingId') meetingId: string,
    @Query('sessionToken') sessionTokenQuery: string | undefined,
    @Req() req: Request,
  ): Promise<IdentityVerificationDto | null> {
    const sessionToken = sessionTokenQuery ?? bearerOf(req);
    return this.identity.getStatus(meetingId, sessionToken);
  }
}
