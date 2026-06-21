import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import { pageLimit } from '../common/pagination.js';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { resolveRedactionProfile } from './audit-profile.js';
import { AuditTimelineService } from './audit-timeline.service.js';
import { SessionTimelineQueryDto, SessionTimelineResponseDto } from './dto/audit-events.dto.js';

/**
 * Feature 009 US5 — per-session chronological timeline (contracts/audit-timeline.md).
 * A composed read view over AuditEvent; redacted by viewer profile; tenant-scoped
 * (another org's session → 404).
 */
@ApiTags('audit')
@Controller('orgs/:orgId/audit')
export class AuditTimelineController {
  constructor(private readonly timeline: AuditTimelineService) {}

  @OrgScoped()
  @RequirePermission('audit:read')
  @Get('sessions/:sessionRef/timeline')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'sessionRef', type: 'string' })
  @ApiOperation({
    summary: 'A session timeline (chronological single narrative; redacted by role)',
  })
  @ApiOkResponse({ type: SessionTimelineResponseDto })
  async get(
    @Req() request: ActorRequest,
    @Param('sessionRef') sessionRef: string,
    @Query() query: SessionTimelineQueryDto,
  ): Promise<SessionTimelineResponseDto> {
    return this.timeline.forSession(
      sessionRef,
      { limit: pageLimit(query.limit), cursor: query.cursor },
      resolveRedactionProfile(request, query.view),
    );
  }
}
