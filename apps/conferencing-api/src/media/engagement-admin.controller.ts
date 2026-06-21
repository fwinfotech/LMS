import { Controller, Get, HttpCode, HttpStatus, Param, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import type { ActorRequest, RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { EngagementSummaryDto } from './dto/engagement.dto.js';
import { EngagementAdminService } from './engagement-admin.service.js';

function actorOf(req: ActorRequest): RequestActor {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/** A HOST is own-scoped (filters to own meetings); Owner/Admin are org-wide (null). */
function hostScopeOf(actor: RequestActor): string | null {
  return actor.membership?.role === 'HOST' ? actor.accountId : null;
}

/**
 * Feature 038 — the STAFF post-session engagement read plane (US1/US2/US3).
 * `@OrgScoped` + `TenantPrismaService` + `@RequirePermission('engagement:manage')`
 * (Owner/Admin org-wide + Host own-scope). A meeting's polls (CLOSED with results),
 * Q&A, and reaction aggregates. A foreign :orgId/:meetingId → 404 by construction
 * (tenant isolation, FR-007).
 */
@ApiTags('session')
@Controller('orgs/:orgId')
export class EngagementAdminController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly engagement: EngagementAdminService,
  ) {}

  @OrgScoped()
  @RequirePermission('engagement:manage')
  @Get('meetings/:meetingId/engagement')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Read a meeting engagement summary — engagement:manage (Owner/Admin org-wide, Host own-scope)',
  })
  @ApiOkResponse({ type: EngagementSummaryDto })
  async summary(
    @Param('meetingId') meetingId: string,
    @Req() req: ActorRequest,
  ): Promise<EngagementSummaryDto> {
    const actor = actorOf(req);
    return this.engagement.summary(this.tenantPrisma.tenant, meetingId, hostScopeOf(actor));
  }
}
