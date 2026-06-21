import { Controller, Get, HttpCode, HttpStatus, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { type AnalyticsScope, AnalyticsService } from './analytics.service.js';
import { actorOf, isHost } from './analytics-scope.js';
import { AnalyticsReportDto } from './dto/analytics-report.dto.js';
import { VerticalQueryDto } from './dto/vertical-query.dto.js';
import { OrgVerticalResolver } from './org-vertical.resolver.js';

/**
 * T048 — GET /orgs/:orgId/analytics/vertical (US5). The vertical-appropriate report set over the
 * shared facts. Org-wide for Owner/Admin/Auditor; a HOST sees its own-scope slice (the
 * practitioner own-scope rule). An optional ?vertical= override previews another set; default =
 * the org's active vertical (R8). Foreign :orgId → 404; bad range → 409.
 */
@ApiTags('analytics')
@Controller('orgs/:orgId/analytics')
export class VerticalController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly analytics: AnalyticsService,
    private readonly verticalResolver: OrgVerticalResolver,
  ) {}

  @OrgScoped()
  @RequirePermission('analytics:read')
  @Get('vertical')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Vertical-specific report set — analytics:read' })
  @ApiOkResponse({ type: AnalyticsReportDto })
  async getVertical(
    @Query() query: VerticalQueryDto,
    @Req() req: ActorRequest,
  ): Promise<AnalyticsReportDto> {
    const actor = actorOf(req);
    const organizationId = this.tenantPrisma.organizationId;
    const vertical = query.vertical ?? (await this.verticalResolver.resolve(organizationId));
    const scope: AnalyticsScope = isHost(actor)
      ? { kind: 'host', hostAccountId: actor.accountId }
      : { kind: 'org' };
    const timezone = await this.analytics.orgTimezone(organizationId);
    const range = this.analytics.resolveRange(query, timezone);
    return this.analytics.vertical(organizationId, scope, vertical, range, timezone);
  }
}
