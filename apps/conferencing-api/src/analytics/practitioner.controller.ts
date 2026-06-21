import { Controller, Get, HttpCode, HttpStatus, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AnalyticsService } from './analytics.service.js';
import { actorOf, denyScope, isHost, isOrgWideRole } from './analytics-scope.js';
import { PractitionerQueryDto } from './dto/analytics-query.dto.js';
import { AnalyticsReportDto } from './dto/analytics-report.dto.js';

/**
 * T032 — GET /orgs/:orgId/analytics/practitioner (US2). Own-scope productivity, enforced at the
 * data-access layer (the scopeKey filter). A HOST sees only host:<self>; Owner/Admin/Auditor MAY
 * pass ?hostAccountId. A HOST naming another host (or omitting it for org-wide) → 403
 * ANALYTICS_SCOPE_DENIED recorded analytics.action_denied (denied, not hidden).
 */
@ApiTags('analytics')
@Controller('orgs/:orgId/analytics')
export class PractitionerController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditRecorder,
  ) {}

  @OrgScoped()
  @RequirePermission('analytics:read')
  @Get('practitioner')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Practitioner own-scope productivity — analytics:read (own-scope)' })
  @ApiOkResponse({ type: AnalyticsReportDto })
  async getPractitioner(
    @Query() query: PractitionerQueryDto,
    @Req() req: ActorRequest,
  ): Promise<AnalyticsReportDto> {
    const actor = actorOf(req);
    const organizationId = this.tenantPrisma.organizationId;
    const hostAccountId = await this.resolveHostScope(actor, organizationId, query.hostAccountId);

    const timezone = await this.analytics.orgTimezone(organizationId);
    const range = this.analytics.resolveRange(query, timezone);
    return this.analytics.practitioner(organizationId, hostAccountId, range, timezone);
  }

  /** Resolve the own-scope host id (default-deny on any cross-scope / ambiguous request). */
  private async resolveHostScope(
    actor: ReturnType<typeof actorOf>,
    organizationId: string,
    requestedHostAccountId: string | undefined,
  ): Promise<string> {
    if (isHost(actor)) {
      // A HOST is locked to its own scope. Naming another host → denied (not hidden).
      if (requestedHostAccountId !== undefined && requestedHostAccountId !== actor.accountId) {
        await denyScope(
          this.audit,
          organizationId,
          actor,
          'practitioner',
          `host:${requestedHostAccountId}`,
          'host_cross_scope',
        );
      }
      return actor.accountId;
    }
    if (isOrgWideRole(actor)) {
      // Owner/Admin/Auditor MUST name a host (the practitioner surface is per-host) — an omitted
      // host is ambiguous → default-deny.
      if (requestedHostAccountId === undefined) {
        return denyScope(
          this.audit,
          organizationId,
          actor,
          'practitioner',
          'unspecified',
          'host_account_required',
        );
      }
      return requestedHostAccountId;
    }
    return denyScope(
      this.audit,
      organizationId,
      actor,
      'practitioner',
      'unknown',
      'role_not_permitted',
    );
  }
}
