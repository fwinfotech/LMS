import { Body, Controller, Header, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { ActorRequest } from '../common/request-actor.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { type AnalyticsScope, AnalyticsService, type ResolvedRange } from './analytics.service.js';
import { AnalyticsExportService } from './analytics-export.service.js';
import { actorOf, denyScope, hasBillingRead, isHost, isOrgWideRole } from './analytics-scope.js';
import { AnalyticsExportRequestDto, type ReportKind } from './dto/analytics-export.dto.js';
import type { AnalyticsReportDto } from './dto/analytics-report.dto.js';
import { OrgVerticalResolver } from './org-vertical.resolver.js';

/**
 * T042 — POST /orgs/:orgId/analytics/export (US4/US6). Runs the SAME scope-/tenant-scoped,
 * suppression-applied computation as the matching read, serializes to CSV/PDF, writes the trail
 * row + emits analytics.exported (no unaudited path). Per-reportKind scope rules: USAGE/VERTICAL/
 * COMPLIANCE org-wide (a HOST → own-scope only for PRACTITIONER); PRACTITIONER own-scope for a
 * HOST; REVENUE additionally requires billing:read. Cross-scope/billing-gated → 403
 * ANALYTICS_SCOPE_DENIED; foreign org → 404; bad range → 409.
 */
@ApiTags('analytics')
@Controller('orgs/:orgId/analytics')
export class ExportController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly analytics: AnalyticsService,
    private readonly exporter: AnalyticsExportService,
    private readonly verticalResolver: OrgVerticalResolver,
    private readonly audit: AuditRecorder,
  ) {}

  @OrgScoped()
  @RequirePermission('analytics:read')
  @Post('export')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Audited export of a report (CSV/PDF) — analytics:read, audited' })
  @ApiOkResponse({ description: 'CSV string or PDF bytes' })
  async exportReport(
    @Body() dto: AnalyticsExportRequestDto,
    @Req() req: ActorRequest,
    @Res() res: Response,
  ): Promise<void> {
    const actor = actorOf(req);
    const organizationId = this.tenantPrisma.organizationId;
    const timezone = await this.analytics.orgTimezone(organizationId);
    const range = this.analytics.resolveRange(dto, timezone);

    const scope = await this.resolveExportScope(actor, organizationId, dto);
    const report = await this.computeReport(organizationId, scope, dto, range, timezone);

    const org = await this.tenantPrisma.tenant.organization.findFirst({
      where: { id: organizationId },
      select: { name: true },
    });

    const artifact = await this.exporter.export({
      organizationId,
      actorAccountId: actor.accountId,
      reportKind: dto.reportKind,
      format: dto.format,
      scope,
      range,
      timezone,
      report,
      organizationName: org?.name ?? 'Organization',
      correlationId: actor.correlationId,
    });

    res.setHeader('content-type', artifact.contentType);
    res.setHeader('content-disposition', `attachment; filename="${artifact.filename}"`);
    if (typeof artifact.body === 'string') {
      res.send(artifact.body);
    } else {
      res.send(Buffer.from(artifact.body));
    }
  }

  /** Apply the per-reportKind scope rules (default-deny on a cross-scope/billing-gated attempt). */
  private async resolveExportScope(
    actor: RequestActor,
    organizationId: string,
    dto: AnalyticsExportRequestDto,
  ): Promise<AnalyticsScope> {
    if (dto.reportKind === 'PRACTITIONER') {
      if (isHost(actor)) {
        if (dto.hostAccountId !== undefined && dto.hostAccountId !== actor.accountId) {
          await denyScope(
            this.audit,
            organizationId,
            actor,
            'export',
            `host:${dto.hostAccountId}`,
            'host_cross_scope',
          );
        }
        return { kind: 'host', hostAccountId: actor.accountId };
      }
      if (isOrgWideRole(actor)) {
        if (dto.hostAccountId === undefined) {
          return denyScope(
            this.audit,
            organizationId,
            actor,
            'export',
            'unspecified',
            'host_account_required',
          );
        }
        return { kind: 'host', hostAccountId: dto.hostAccountId };
      }
      return denyScope(
        this.audit,
        organizationId,
        actor,
        'export',
        'unknown',
        'role_not_permitted',
      );
    }

    // USAGE / VERTICAL / COMPLIANCE / REVENUE are org-wide.
    if (isHost(actor)) {
      await denyScope(this.audit, organizationId, actor, 'export', 'org', 'host_own_scope_only');
    }
    if (dto.reportKind === 'REVENUE' && !hasBillingRead(actor)) {
      await denyScope(this.audit, organizationId, actor, 'export', 'org', 'billing_read_required');
    }
    return { kind: 'org' };
  }

  /** Build the report the export serializes — identical to the matching read surface. */
  private async computeReport(
    organizationId: string,
    scope: AnalyticsScope,
    dto: AnalyticsExportRequestDto,
    range: ResolvedRange,
    timezone: string,
  ): Promise<AnalyticsReportDto> {
    const kind: ReportKind = dto.reportKind;
    switch (kind) {
      case 'USAGE':
        return this.analytics.usage(organizationId, range, timezone);
      case 'PRACTITIONER':
        return this.analytics.practitioner(
          organizationId,
          scope.kind === 'host' ? scope.hostAccountId : '',
          range,
          timezone,
        );
      case 'REVENUE':
        return this.analytics.revenue(organizationId, range, timezone);
      case 'COMPLIANCE':
        return this.analytics.complianceSummary(organizationId, range, timezone);
      case 'VERTICAL': {
        const vertical = dto.vertical ?? (await this.verticalResolver.resolve(organizationId));
        return this.analytics.vertical(organizationId, scope, vertical, range, timezone);
      }
    }
  }
}
