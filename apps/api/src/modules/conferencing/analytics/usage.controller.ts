import { Controller, Get, HttpCode, HttpStatus, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import { AuditRecorder } from '../audit/audit-recorder.service';
import type { ActorRequest } from '../common/request-actor';
import { OrgScoped } from '../rbac/org-scoped.decorator';
import { RequirePermission } from '../rbac/require-permission.decorator';
import { TenantPrismaService } from '../rbac/tenant-prisma.service';
import { AnalyticsService } from './analytics.service';
import { actorOf, denyScope, isHost } from './analytics-scope';
import { UsageQueryDto } from './dto/analytics-query.dto';
import { AnalyticsReportDto } from './dto/analytics-report.dto';

/**
 * T029 — GET /orgs/:orgId/analytics/usage (US1). Org-wide core usage metrics; Owner/Admin/
 * Auditor. A HOST holds analytics:read but is OWN-SCOPED — the org-wide usage surface denies it
 * (→ 403 ANALYTICS_SCOPE_DENIED, recorded analytics.action_denied; directed to /practitioner).
 * Foreign :orgId → 404; bad range → 409 INVALID_DATE_RANGE.
 */
@ApiTags('analytics')
@Controller('conferencing/orgs/:orgId/analytics')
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
