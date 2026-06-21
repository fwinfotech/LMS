import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import type { ActorRequest, RequestActor } from '../common/request-actor.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AbuseReportService } from './abuse-report.service.js';
import {
  AbuseReportItemDto,
  AbuseReportListDto,
  AbuseReportListQueryDto,
  ReviewAbuseReportDto,
} from './dto/moderation.dto.js';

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

function correlationOf(req: ActorRequest): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * Feature 027 — the STAFF abuse-review plane (US3). `@OrgScoped` +
 * `TenantPrismaService` + `@RequirePermission('session:moderate')` (Owner/Admin
 * org-wide + Host own-scope). List + review-state transitions. A foreign
 * :orgId/:reportId → 404 by construction (tenant isolation). The report row stays
 * immutable evidence; each review transition is an append-only event.
 */
@ApiTags('session')
@Controller('orgs/:orgId')
export class AbuseReportAdminController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly reports: AbuseReportService,
  ) {}

  @OrgScoped()
  @RequirePermission('session:moderate')
  @Get('abuse-reports')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'List abuse reports — session:moderate (Owner/Admin org-wide, Host own-scope)',
  })
  @ApiOkResponse({ type: AbuseReportListDto })
  async list(
    @Query() query: AbuseReportListQueryDto,
    @Req() req: ActorRequest,
  ): Promise<AbuseReportListDto> {
    return this.reports.list(this.tenantPrisma.tenant, {
      ...(query.meetingId !== undefined ? { meetingId: query.meetingId } : {}),
      hostScopeAccountId: hostScopeOf(actorOf(req)),
    });
  }

  @OrgScoped()
  @RequirePermission('session:moderate')
  @Post('abuse-reports/:reportId/review')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'reportId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Review a report (start review / resolve / dismiss) — session:moderate, append-only (FR-005)',
  })
  @ApiOkResponse({ type: AbuseReportItemDto })
  async review(
    @Param('reportId') reportId: string,
    @Body() dto: ReviewAbuseReportDto,
    @Req() req: ActorRequest,
  ): Promise<AbuseReportItemDto> {
    const actor = actorOf(req);
    return this.reports.review(
      this.tenantPrisma.tenant,
      actor,
      reportId,
      dto.decision,
      hostScopeOf(actor),
      correlationOf(req),
    );
  }
}
