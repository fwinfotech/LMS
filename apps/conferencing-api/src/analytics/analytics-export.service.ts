import { Injectable } from '@nestjs/common';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { type AnalyticsScope, AnalyticsService, type ResolvedRange } from './analytics.service.js';
import { analyticsReportToCsv } from './analytics-csv.js';
import { AnalyticsEvents } from './analytics-events.js';
import { renderAnalyticsPdf } from './analytics-pdf.js';
import type { ExportFormat, ReportKind } from './dto/analytics-export.dto.js';
import type { AnalyticsReportDto } from './dto/analytics-report.dto.js';
import { dayKeyToDate } from './org-day.js';

/** The export artifact returned inline (never persisted — data minimization). */
export interface ExportArtifact {
  contentType: string;
  filename: string;
  body: string | Uint8Array;
  rowCount: number;
}

/**
 * T041 — the audited export service (feature 018, R6, FR-015..FR-017). Runs the SAME scope-/
 * tenant-scoped, suppression-applied computation as the matching read (via AnalyticsService), so
 * the artifact carries identical content-free, suppression-applied aggregates. Serializes to CSV
 * or PDF, writes an AnalyticsExport trail row AND emits analytics.exported through the live 009
 * AuditRecorder in the same flow — no unaudited export path. An empty range → a valid empty
 * artifact (header-only CSV / empty-state PDF), still audited (rowCount 0).
 */
@Injectable()
export class AnalyticsExportService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditRecorder,
  ) {}

  async export(params: {
    organizationId: string;
    actorAccountId: string;
    reportKind: ReportKind;
    format: ExportFormat;
    scope: AnalyticsScope;
    range: ResolvedRange;
    timezone: string;
    report: AnalyticsReportDto;
    organizationName: string;
    correlationId?: string;
  }): Promise<ExportArtifact> {
    const cid = params.correlationId ?? correlationId();
    const scopeKey = params.scope.kind === 'org' ? 'org' : `host:${params.scope.hostAccountId}`;
    const generatedAt = new Date();

    let artifact: ExportArtifact;
    let suppressedCellCount = 0;
    let rowCount: number;

    if (params.format === 'csv') {
      const result = analyticsReportToCsv(params.report);
      suppressedCellCount = result.suppressedCellCount;
      rowCount = result.rowCount;
      artifact = {
        contentType: 'text/csv; charset=utf-8',
        filename: this.filename(params.reportKind, params.range, 'csv'),
        body: result.csv,
        rowCount,
      };
    } else {
      const bytes = renderAnalyticsPdf({
        organizationName: params.organizationName,
        reportKind: params.reportKind,
        scopeLabel: `${scopeKey} (${params.range.from} -> ${params.range.to})`,
        generatedAt,
        report: params.report,
      });
      rowCount = params.report.series.reduce((acc, s) => acc + s.points.length, 0);
      suppressedCellCount = params.report.series.reduce(
        (acc, s) => acc + s.points.filter((p) => p.suppressed === true).length,
        0,
      );
      artifact = {
        contentType: 'application/pdf',
        filename: this.filename(params.reportKind, params.range, 'pdf'),
        body: bytes,
        rowCount,
      };
    }

    // Persist the audit-of-export trail row (the AttendanceExport analog) AND emit the 009 event
    // in the same flow — no unaudited path (FR-016/SC-008).
    await this.tenantPrisma.tenant.analyticsExport.create({
      data: {
        organizationId: params.organizationId,
        reportKind: params.reportKind,
        scopeKey,
        ...(params.report.vertical !== undefined ? { vertical: params.report.vertical } : {}),
        rangeFrom: dayKeyToDate(params.range.from),
        rangeTo: dayKeyToDate(params.range.to),
        format: params.format.toUpperCase(),
        rowCount,
        suppressedCellCount,
        exportedByAccountId: params.actorAccountId,
        correlationId: cid,
      },
    });

    const target =
      params.scope.kind === 'org'
        ? { targetType: 'Organization', targetId: params.organizationId }
        : { targetType: 'Account', targetId: params.scope.hostAccountId };

    await this.audit.record(
      AnalyticsEvents.exported({
        organizationId: params.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: params.actorAccountId },
        reportKind: params.reportKind,
        scopeKey,
        format: params.format.toUpperCase(),
        rowCount,
        vertical: params.report.vertical ?? null,
        range: { from: params.range.from, to: params.range.to },
        ...target,
        correlationId: cid,
      }),
    );

    return artifact;
  }

  private filename(reportKind: string, range: ResolvedRange, ext: string): string {
    return `analytics-${reportKind.toLowerCase()}-${range.from}_${range.to}.${ext}`;
  }
}
