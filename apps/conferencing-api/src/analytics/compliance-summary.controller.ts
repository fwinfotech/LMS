import { Controller, Get, HttpCode, HttpStatus, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AnalyticsService } from './analytics.service.js';
import { actorOf, denyScope, isHost } from './analytics-scope.js';
import { ComplianceSummaryQueryDto } from './dto/analytics-query.dto.js';
import { AnalyticsReportDto } from './dto/analytics-report.dto.js';

/**
 * T051 — GET /orgs/:orgId/analytics/compliance-summary (FR-009). A read-only roll-up of existing
 * compliance signals (012/013/009/014) over a range — composes, never recomputes posture (C5).
 * Org-wide; Owner/Admin/Auditor. A HOST (own-scope only) is denied this org-wide surface.
 * Foreign :orgId → 404; bad range → 409.
 */
@ApiTags('analytics')
@Controller('orgs/:orgId/analytics')
export class ComplianceSummaryController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditRecorder,
  ) {}

  @OrgScoped()
  @RequirePermission('analytics:read')
  @Get('compliance-summary')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read-only org compliance roll-up — analytics:read (org-wide)' })
  @ApiOkResponse({ type: AnalyticsReportDto })
  async getComplianceSummary(
    @Query() query: ComplianceSummaryQueryDto,
    @Req() req: ActorRequest,
  ): Promise<AnalyticsReportDto> {
    const actor = actorOf(req);
    const organizationId = this.tenantPrisma.organizationId;
    if (isHost(actor)) {
      await denyScope(
        this.audit,
        organizationId,
        actor,
        'compliance-summary',
        'org',
        'host_own_scope_only',
      );
    }
    const timezone = await this.analytics.orgTimezone(organizationId);
    const range = this.analytics.resolveRange(query, timezone);
    return this.analytics.complianceSummary(organizationId, range, timezone);
  }
}
