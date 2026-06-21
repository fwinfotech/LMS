import { Controller, Get, HttpCode, HttpStatus, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AnalyticsService } from './analytics.service.js';
import { actorOf, denyScope, isHost } from './analytics-scope.js';
import { UsageQueryDto } from './dto/analytics-query.dto.js';
import { AnalyticsReportDto } from './dto/analytics-report.dto.js';

/**
 * T029 — GET /orgs/:orgId/analytics/usage (US1). Org-wide core usage metrics; Owner/Admin/
 * Auditor. A HOST holds analytics:read but is OWN-SCOPED — the org-wide usage surface denies it
 * (→ 403 ANALYTICS_SCOPE_DENIED, recorded analytics.action_denied; directed to /practitioner).
 * Foreign :orgId → 404; bad range → 409 INVALID_DATE_RANGE.
 */
@ApiTags('analytics')
@Controller('orgs/:orgId/analytics')
export class UsageController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditRecorder,
  ) {}

  @OrgScoped()
  @RequirePermission('analytics:read')
  @Get('usage')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Org-wide core usage metrics — analytics:read (org-wide)' })
  @ApiOkResponse({ type: AnalyticsReportDto })
  async getUsage(
    @Query() query: UsageQueryDto,
    @Req() req: ActorRequest,
  ): Promise<AnalyticsReportDto> {
    const actor = actorOf(req);
    const organizationId = this.tenantPrisma.organizationId;
    if (isHost(actor)) {
      await denyScope(this.audit, organizationId, actor, 'usage', 'org', 'host_own_scope_only');
    }
    const timezone = await this.analytics.orgTimezone(organizationId);
    const range = this.analytics.resolveRange(query, timezone);
    return this.analytics.usage(organizationId, range, timezone);
  }
}
