import { Controller, Get, HttpCode, HttpStatus, Param } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { SessionRosterDto } from './dto/session-room.dto.js';
import { SessionAdminService } from './session-admin.service.js';

/**
 * T069 — the member observation surface (session-room.md, FR-013/FR-029).
 * `@OrgScoped` + `@RequirePermission('session:read')`; HOST own-meeting scope
 * enforced at the service layer (foreign org / not-own-meeting → 404). Read-only;
 * `session:read` is non-privileged so no MFA step-up applies.
 */
@ApiTags('session')
@Controller('orgs/:orgId/session')
export class SessionAdminController {
  constructor(private readonly admin: SessionAdminService) {}

  @OrgScoped()
  @RequirePermission('session:read')
  @Get(':meetingId/roster')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Staff read of the live roster + per-participant quality (read-only)' })
  @ApiOkResponse({ type: SessionRosterDto })
  async roster(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<SessionRosterDto> {
    return this.admin.readRoster(actor, meetingId);
  }
}
