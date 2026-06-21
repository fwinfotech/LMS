import { Controller, Get, HttpCode, HttpStatus, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AnalyticsService } from './analytics.service.js';
import { actorOf, denyScope, hasBillingRead } from './analytics-scope.js';
import { RevenueQueryDto } from './dto/analytics-query.dto.js';
import { AnalyticsReportDto } from './dto/analytics-report.dto.js';

/**
 * T035 — GET /orgs/:orgId/analytics/revenue (US3, billing-gated). Requires analytics:read AND
 * billing:read (the billing gate reuses the existing 015 read permission — no new permission,
 * R4). Owner/Admin/Auditor hold billing:read; a HOST (or any non-billing role) → 403 and recorded
 * analytics.action_denied. Foreign :orgId → 404; bad range → 409.
 */
@ApiTags('analytics')
@Controller('orgs/:orgId/analytics')
export class RevenueController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditRecorder,
  ) {}

  @OrgScoped()
  @RequirePermission('analytics:read')
  @Get('revenue')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Revenue per active seat — analytics:read + billing:read (billing-gated)',
  })
  @ApiOkResponse({ type: AnalyticsReportDto })
  async getRevenue(
    @Query() query: RevenueQueryDto,
    @Req() req: ActorRequest,
  ): Promise<AnalyticsReportDto> {
    const actor = actorOf(req);
    const organizationId = this.tenantPrisma.organizationId;
    if (!hasBillingRead(actor)) {
      await denyScope(this.audit, organizationId, actor, 'revenue', 'org', 'billing_read_required');
    }
    const timezone = await this.analytics.orgTimezone(organizationId);
    const range = this.analytics.resolveRange(query, timezone);
    return this.analytics.revenue(organizationId, range, timezone);
  }
}
