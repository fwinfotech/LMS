import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { HttpStatus as Status } from '@nestjs/common';
import { AppException } from '../common/app.exception.js';
import type { ActorRequest, RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { AttendanceEvents } from '../audit/attendance-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AttendanceService } from './attendance.service.js';
import { AttendanceReportService } from './attendance-report.service.js';
import { AttendanceExportService } from './attendance-export.service.js';
import { AttendanceFinalizeService } from './attendance-finalize.service.js';
import { AttendanceOverrideService } from './attendance-override.service.js';
import { CertificateService } from './certificate.service.js';
import {
  AttendanceRecordItemDto,
  AttendanceReportDto,
  AttendanceReportQueryDto,
} from './dto/attendance-report.dto.js';
import { AttendanceExportQueryDto } from './dto/attendance-export.dto.js';
import {
  AttendanceFinalizeResultDto,
  FinalizeAttendanceDto,
} from './dto/attendance-finalize.dto.js';
import { OverrideAttendanceDto } from './dto/attendance-override.dto.js';
import {
  CertificateDto,
  CertificateIssuanceResultDto,
  CertificateListDto,
  IssueCertificatesDto,
  RevokeCertificateDto,
} from './dto/certificate.dto.js';

function actorOf(req: ActorRequest): RequestActor {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/** A HOST is own-scoped; Owner/Admin/Auditor are org-wide (null). */
function hostScopeOf(actor: RequestActor): string | null {
  return actor.membership?.role === 'HOST' ? actor.accountId : null;
}

/**
 * T041/T049/T056/T062/T069 — the admin attendance plane (`@OrgScoped` +
 * `TenantPrismaService` + `@RequirePermission`). Read = attendance:read
 * (Owner/Admin/Auditor + Host own-scope); manage = attendance:manage (Owner/Admin + Host
 * own-scope; Auditor denied). A foreign :orgId/:id → 404 (tenant isolation,
 * indistinguishable from nonexistent).
 */
@ApiTags('attendance')
@Controller('orgs/:orgId')
export class AttendanceAdminController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly attendance: AttendanceService,
    private readonly report: AttendanceReportService,
    private readonly exporter: AttendanceExportService,
    private readonly finalizer: AttendanceFinalizeService,
    private readonly override: AttendanceOverrideService,
    private readonly certificates: CertificateService,
    private readonly audit: AuditRecorder,
  ) {}

  // --- report (US4, read) ----------------------------------------------------

  @OrgScoped()
  @RequirePermission('attendance:read')
  @Get('attendance')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Attendance report (per-session + date-range) — attendance:read' })
  @ApiOkResponse({ type: AttendanceReportDto })
  async getReport(
    @Query() query: AttendanceReportQueryDto,
    @Req() req: ActorRequest,
  ): Promise<AttendanceReportDto> {
    return this.report.report(query, hostScopeOf(actorOf(req)));
  }

  // --- export (US4, audited read) --------------------------------------------

  @OrgScoped()
  @RequirePermission('attendance:read')
  @Get('attendance/export')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Export attendance (CSV/PDF) — attendance:read, audited' })
  @ApiOkResponse({ description: 'CSV string or PDF bytes' })
  async exportReport(
    @Query() query: AttendanceExportQueryDto,
    @Req() req: ActorRequest,
    @Res() res: Response,
  ): Promise<void> {
    this.requireExportScope(query);
    const artifact = await this.exporter.export(
      actorOf(req),
      query,
      hostScopeOf(actorOf(req)),
    );
    res.setHeader('content-type', artifact.contentType);
    if (typeof artifact.body === 'string') {
      res.send(artifact.body);
    } else {
      res.send(Buffer.from(artifact.body));
    }
  }

  // --- override (US3, manage) ------------------------------------------------

  @OrgScoped()
  @RequirePermission('attendance:manage')
  @Post('attendance/:recordId/override')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'recordId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Host-verified verdict override — attendance:manage' })
  @ApiOkResponse({ type: AttendanceRecordItemDto })
  async overrideVerdict(
    @Param('recordId') recordId: string,
    @Body() dto: OverrideAttendanceDto,
    @Req() req: ActorRequest,
  ): Promise<AttendanceRecordItemDto> {
    return this.override.override(actorOf(req), recordId, dto);
  }

  // --- finalize (US8, manage) ------------------------------------------------

  @OrgScoped()
  @RequirePermission('attendance:manage')
  @Post('sessions/:mediaSessionId/attendance:finalize')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'mediaSessionId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Finalize a session attendance (derive + evaluate) — attendance:manage' })
  @ApiOkResponse({ type: AttendanceFinalizeResultDto })
  async finalize(
    @Param('mediaSessionId') mediaSessionId: string,
    @Body() dto: FinalizeAttendanceDto,
    @Req() req: ActorRequest,
  ): Promise<AttendanceFinalizeResultDto> {
    const actor = actorOf(req);
    const session = await this.resolveOwnedSession(actor, mediaSessionId, 'attendance.finalize');
    return this.finalizer.finalize({
      session,
      actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
      actorAccountId: actor.accountId,
      issueCertificates: dto.issueCertificates ?? false,
      ...(dto.correlationId !== undefined ? { correlationId: dto.correlationId } : {}),
    });
  }

  // --- certificates (US5/US6) ------------------------------------------------

  @OrgScoped()
  @RequirePermission('attendance:manage')
  @Post('sessions/:mediaSessionId/certificates:issue')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'mediaSessionId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Issue certificates for present subjects (idempotent) — attendance:manage' })
  @ApiOkResponse({ type: CertificateIssuanceResultDto })
  async issueCertificates(
    @Param('mediaSessionId') mediaSessionId: string,
    @Body() dto: IssueCertificatesDto,
    @Req() req: ActorRequest,
  ): Promise<CertificateIssuanceResultDto> {
    const actor = actorOf(req);
    const session = await this.resolveOwnedSession(actor, mediaSessionId, 'certificate.issue');
    return this.certificates.issueForSession(
      session,
      actor.accountId,
      dto.correlationId,
    );
  }

  @OrgScoped()
  @RequirePermission('attendance:read')
  @Get('certificates')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List certificates — attendance:read' })
  @ApiOkResponse({ type: CertificateListDto })
  async listCertificates(
    @Query() query: AttendanceReportQueryDto,
    @Req() req: ActorRequest,
  ): Promise<CertificateListDto> {
    const actor = actorOf(req);
    const hostMeetingIds = await this.hostMeetingIds(actor);
    return this.certificates.list({
      organizationId: this.tenantPrisma.organizationId,
      ...(query.meetingId !== undefined ? { meetingId: query.meetingId } : {}),
      ...(query.mediaSessionId !== undefined ? { mediaSessionId: query.mediaSessionId } : {}),
      hostMeetingIds,
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
    });
  }

  @OrgScoped()
  @RequirePermission('attendance:manage')
  @Post('certificates/:certificateId/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'certificateId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke a certificate (idempotent) — attendance:manage' })
  @ApiOkResponse({ type: CertificateDto })
  async revokeCertificate(
    @Param('certificateId') certificateId: string,
    @Body() dto: RevokeCertificateDto,
    @Req() req: ActorRequest,
  ): Promise<CertificateDto> {
    const actor = actorOf(req);
    const organizationId = this.tenantPrisma.organizationId;
    const meeting = await this.certificates.meetingOf(organizationId, certificateId);
    if (meeting === null) throw notFound();
    await this.assertOwnedMeeting(actor, meeting.meetingId, certificateId, 'certificate.revoke');
    return this.certificates.revoke({
      organizationId,
      certificateId,
      actorAccountId: actor.accountId,
      ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
      ...(dto.correlationId !== undefined ? { correlationId: dto.correlationId } : {}),
    });
  }

  // --- helpers ---------------------------------------------------------------

  private requireExportScope(query: AttendanceExportQueryDto): void {
    const hasScope =
      query.meetingId !== undefined ||
      query.mediaSessionId !== undefined ||
      (query.from !== undefined && query.to !== undefined);
    if (!hasScope) {
      throw new AppException(
        Status.BAD_REQUEST,
        'VALIDATION_FAILED',
        'An export requires a scope: meetingId, mediaSessionId, or from+to',
      );
    }
  }

  /** Resolve a tenant-scoped session; a HOST must own its meeting (default-deny → 403). */
  private async resolveOwnedSession(
    actor: RequestActor,
    mediaSessionId: string,
    attemptedAction: string,
  ): Promise<import('@repo/database').MediaSession> {
    const session = await this.attendance.findSession(
      mediaSessionId,
      this.tenantPrisma.organizationId,
    );
    if (session === null) throw notFound();
    await this.assertOwnedMeeting(actor, session.meetingId, mediaSessionId, attemptedAction);
    return session;
  }

  private async assertOwnedMeeting(
    actor: RequestActor,
    meetingId: string,
    targetId: string,
    attemptedAction: string,
  ): Promise<void> {
    const role = actor.membership?.role;
    if (role === 'OWNER' || role === 'ADMIN') return;
    const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
      where: { id: meetingId },
      select: { hostAccountId: true },
    });
    if (meeting !== null && meeting.hostAccountId === actor.accountId) return;

    await this.audit.record(
      AttendanceEvents.actionDenied({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        targetType: 'MediaSession',
        targetId,
        attemptedAction,
        reason: 'not_own_session',
        correlationId: actor.correlationId,
      }),
    );
    throw new AppException(
      Status.FORBIDDEN,
      'PERMISSION_DENIED',
      'You may only act on your own sessions',
    );
  }

  private async hostMeetingIds(actor: RequestActor): Promise<string[] | null> {
    if (actor.membership?.role !== 'HOST') return null;
    const rows = await this.tenantPrisma.tenant.meeting.findMany({
      where: { hostAccountId: actor.accountId },
      select: { id: true },
    });
    return rows.map((m) => m.id);
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
