import { Injectable } from '@nestjs/common';
import type { AuditEvent } from '@repo/database';
import { AuditEnricher } from '../audit/audit-enricher.service.js';
import type { AuditEventViewDto } from '../audit/dto/audit-events.dto.js';
import {
  redactEventForViewer,
  type RedactionProfile,
} from '../audit/audit-redaction.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { ComplianceService } from './compliance.service.js';
import type { DashboardCountsDto, DashboardDto } from './dto/dashboard.dto.js';

/** The bounded recent-activity slice rendered on the dashboard. */
const RECENT_ACTIVITY_LIMIT = 20;

/**
 * T041 — the dashboard composition service (US2; FR-020). Composes EXISTING reads (adds
 * NO table): `counts` via the tenant client over existing tables (members, upcoming/
 * active meetings, recordings) + the checklist's attention count; `recentActivity` = a
 * bounded newest slice of the 009 audit explorer (the SAME AuditEvent table — not a
 * copy), enriched + REDACTED for the viewer; `health`/`checklistSummary` from the US6
 * ComplianceService. READS ONLY — no write occurs (SC-008). Tenant-scoped throughout.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly enricher: AuditEnricher,
    private readonly compliance: ComplianceService,
  ) {}

  async dashboard(profile: RedactionProfile): Promise<DashboardDto> {
    const compliance = await this.compliance.compute();
    const counts = await this.counts(compliance.checklist.summary.attention);
    const recentActivity = await this.recentActivity(profile);

    return {
      counts,
      recentActivity,
      health: { score: compliance.health.score, band: compliance.health.band },
      checklistSummary: {
        pass: compliance.checklist.summary.pass,
        attention: compliance.checklist.summary.attention,
      },
    };
  }

  private async counts(openComplianceItems: number): Promise<DashboardCountsDto> {
    const tenant = this.tenantPrisma.tenant;
    // upcoming = SCHEDULED (not yet started/ended/cancelled); active = STARTED. Meetings
    // schedule via occurrences, so the lifecycle status is the org-wide upcoming/active
    // signal here (a per-occurrence horizon view is the 002 surface, not the dashboard).
    const [members, upcomingMeetings, activeMeetings, recordings] = await Promise.all([
      tenant.membership.count({ where: { status: 'ACTIVE' } }),
      tenant.meeting.count({ where: { status: 'SCHEDULED' } }),
      tenant.meeting.count({ where: { status: 'STARTED' } }),
      tenant.recording.count({ where: { status: 'FINALIZED' } }),
    ]);
    return { members, upcomingMeetings, activeMeetings, recordings, openComplianceItems };
  }

  /** A bounded newest slice of the 009 explorer, enriched + redacted for the viewer. */
  private async recentActivity(profile: RedactionProfile): Promise<AuditEventViewDto[]> {
    const rows: AuditEvent[] = await this.tenantPrisma.tenant.auditEvent.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECENT_ACTIVITY_LIMIT,
    });
    return (await this.enricher.enrich(rows)).map((item) =>
      redactEventForViewer(item, profile),
    );
  }
}
