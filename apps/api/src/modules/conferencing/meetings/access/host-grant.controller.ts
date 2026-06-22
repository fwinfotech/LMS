import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../../common/decorators/public.decorator';
import { CORRELATION_ID_HEADER } from '../../correlation-id.middleware';
import { HostGrantDto, HostGrantResultDto } from './dto/access.dto';
import { HostGrantService } from './host-grant.service';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * Feature 028 (T12) — the @Public in-call HOST-GRANT surface (US4). The connected
 * primary host promotes a participant to co-host or transfers primary host. `@Public()`:
 * the 002 `meeting_host`/`guest_session` session token is verified IN-HANDLER via the
 * service (R6); the service scopes by the token's `org` claim on the RAW PrismaClient
 * (a guest/host token carries no @OrgScoped member request — the 004/005/027 media
 * split). Default-deny: a non-primary-host attempt is refused 403 HOST_ROLE_DENIED
 * (recorded). The grant ledger is APPEND-ONLY.
 */
@ApiTags('meeting-access')
@Controller('conferencing/session/:meetingId/host')
export class HostGrantController {
  constructor(private readonly hostGrants: HostGrantService) {}

  @Public()
  @Post('promote')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Promote a participant to co-host — primary host only (append-only CO_HOST grant, US4)',
  })
  @ApiOkResponse({ type: HostGrantResultDto })
  async promote(
    @Param('meetingId') meetingId: string,
    @Body() dto: HostGrantDto,
    @Req() req: Request,
  ): Promise<HostGrantResultDto> {
    const correlationId = correlationOf(req);
    const principal = await this.hostGrants.resolvePrincipal(dto.sessionToken, meetingId);
    const grantee = await this.hostGrants.resolveGrantee(
      principal.organizationId,
      principal.meetingId,
      dto.granteeResolvedIdentityKey,
    );
    const grant = await this.hostGrants.promoteCoHost(principal, grantee, correlationId);
    return {
      grantId: grant.id,
      grantType: 'CO_HOST',
      granteeResolvedIdentityKey: grant.granteeResolvedIdentityKey,
    };
  }

  @Public()
  @Post('transfer')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Transfer primary host — primary host only (PRIMARY_TRANSFER supersedes the prior host, US4)',
  })
  @ApiOkResponse({ type: HostGrantResultDto })
  async transfer(
    @Param('meetingId') meetingId: string,
    @Body() dto: HostGrantDto,
    @Req() req: Request,
  ): Promise<HostGrantResultDto> {
    const correlationId = correlationOf(req);
    const principal = await this.hostGrants.resolvePrincipal(dto.sessionToken, meetingId);
    const grantee = await this.hostGrants.resolveGrantee(
      principal.organizationId,
      principal.meetingId,
      dto.granteeResolvedIdentityKey,
    );
    const grant = await this.hostGrants.transferPrimary(principal, grantee, correlationId);
    return {
      grantId: grant.id,
      grantType: 'PRIMARY_TRANSFER',
      granteeResolvedIdentityKey: grant.granteeResolvedIdentityKey,
    };
  }
}
