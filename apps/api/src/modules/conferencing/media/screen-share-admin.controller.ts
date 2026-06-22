import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware';
import {
  GrantSharePermissionDto,
  RevokeSharePermissionDto,
  SetSharePolicyDto,
  SharePermissionGrantDto,
  SharePolicyDto,
} from './dto/screen-share.dto';
import { ScreenShareService } from './screen-share.service';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * T036 — the host permission-control surface (US2, MVP). `@Public()`, the host
 * token verified in-handler; the service requires the token resolve to a host
 * (default-deny + recorded screen_share.permission_denied otherwise). Set the
 * general policy, grant/revoke a specific participant. Host override always wins.
 */
@ApiTags('session')
@Controller('conferencing/session')
export class ScreenShareAdminController {
  constructor(private readonly share: ScreenShareService) {}

  @Public()
  @Post(':meetingId/share/permission/policy')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Set the general share policy — host-only, recorded (FR-007)' })
  @ApiOkResponse({ type: SharePolicyDto })
  async setPolicy(
    @Param('meetingId') meetingId: string,
    @Body() dto: SetSharePolicyDto,
    @Req() req: Request,
  ): Promise<SharePolicyDto> {
    return this.share.setPolicy(
      dto.sessionToken,
      meetingId,
      dto.permissionMode,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/share/permission/grant')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Grant a participant standing share permission — host-only (FR-007)' })
  @ApiOkResponse({ type: SharePermissionGrantDto })
  async grant(
    @Param('meetingId') meetingId: string,
    @Body() dto: GrantSharePermissionDto,
    @Req() req: Request,
  ): Promise<SharePermissionGrantDto> {
    return this.share.grantPermission(
      dto.sessionToken,
      meetingId,
      dto.participantId,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/share/permission/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Revoke a participant share permission + stop their in-progress share — host-only (FR-007)',
  })
  @ApiOkResponse({ type: SharePermissionGrantDto })
  async revoke(
    @Param('meetingId') meetingId: string,
    @Body() dto: RevokeSharePermissionDto,
    @Req() req: Request,
  ): Promise<SharePermissionGrantDto> {
    return this.share.revokePermission(
      dto.sessionToken,
      meetingId,
      dto.participantId,
      correlationOf(req),
    );
  }
}
