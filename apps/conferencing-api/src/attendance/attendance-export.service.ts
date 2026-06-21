import { Injectable } from '@nestjs/common';
import { correlationId as newCorrelationId } from '@repo/conferencing-domain';

import { AttendanceEvents } from '../audit/attendance-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { RequestActor } from '../common/request-actor.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { attendanceToCsv } from './attendance-csv.js';
import { renderAttendancePdf } from './attendance-pdf.js';
import { AttendanceReportService } from './attendance-report.service.js';
import type { AttendanceExportQueryDto } from './dto/attendance-export.dto.js';

export interface AttendanceExportArtifact {
  contentType: string;
  /** CSV string or PDF bytes. */
  body: string | Uint8Array;
  rowCount: number;
}

/**
 * T040 — the audited CSV/PDF export (US4; FR-020/FR-021). Runs the SAME role-/tenant-scoped
 * report query (Host own-scope), serializes to CSV (pure) or renders to PDF (dependency-free),
 * writes an AttendanceExport row AND emits attendance.exported through the 009 recorder (a
 * SESSION-scoped export targets MediaSession → timeline; a DATE_RANGE export targets the
 * org/meeting). An empty range yields a valid empty artifact (header-only CSV / header +
 * empty-state PDF), still audited (rowCount 0).
 */
@Injectable()
export class AttendanceExportService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly report: AttendanceReportService,
    private readonly audit: AuditRecorder,
  ) {}

  async export(
    actor: RequestActor,
    query: AttendanceExportQueryDto,
    hostAccountId: string | null,
  ): Promise<AttendanceExportArtifact> {
    const corr = actor.correlationId ?? newCorrelationId();
    const organizationId = this.tenantPrisma.organizationId;
    const items = await this.report.reportAll(query, hostAccountId);

    const scope: 'SESSION' | 'DATE_RANGE' =
      query.mediaSessionId !== undefined ? 'SESSION' : 'DATE_RANGE';

    // Persist the audit-of-export trail row.
    await this.tenantPrisma.tenant.attendanceExport.create({
      data: {
        organizationId,
        scope,
        meetingId: query.meetingId ?? null,
        mediaSessionId: query.mediaSessionId ?? null,
        rangeFrom: query.from !== undefined ? new Date(query.from) : null,
        rangeTo: query.to !== undefined ? new Date(query.to) : null,
        filterParticipantKey: query.participantKey ?? null,
        format: query.format.toUpperCase(),
        rowCount: items.length,
        exportedByAccountId: actor.accountId,
        correlationId: corr,
      },
    });

    // Emit the audit event (target MediaSession for a SESSION export → timeline).
    const target =
      scope === 'SESSION' && query.mediaSessionId !== undefined
        ? { targetType: 'MediaSession', targetId: query.mediaSessionId }
        : query.meetingId !== undefined
          ? { targetType: 'Meeting', targetId: query.meetingId }
          : { targetType: 'Organization', targetId: organizationId };

    await this.audit.record(
      AttendanceEvents.exported({
        organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        scope,
        targetType: target.targetType,
        targetId: target.targetId,
        format: query.format.toUpperCase(),
        rowCount: items.length,
        range: { from: query.from ?? null, to: query.to ?? null },
        correlationId: corr,
      }),
    );

    if (query.format === 'csv') {
      return {
        contentType: 'text/csv; charset=utf-8',
        body: attendanceToCsv(items),
        rowCount: items.length,
      };
    }

    const org = await this.tenantPrisma.tenant.organization.findFirst({
      where: { id: organizationId },
      select: { name: true },
    });
    const scopeLabel = this.scopeLabel(query, scope);
    const pdf = renderAttendancePdf({
      organizationName: org?.name ?? 'Organization',
      scopeLabel,
      generatedAt: new Date(),
      items,
    });
    return { contentType: 'application/pdf', body: pdf, rowCount: items.length };
  }

  private scopeLabel(query: AttendanceExportQueryDto, scope: 'SESSION' | 'DATE_RANGE'): string {
    if (scope === 'SESSION') return `Session ${query.mediaSessionId ?? ''}`;
    const from = query.from ?? '(open)';
    const to = query.to ?? '(open)';
    const meeting = query.meetingId !== undefined ? ` meeting ${query.meetingId}` : '';
    return `${from} -> ${to}${meeting}`;
  }
}
