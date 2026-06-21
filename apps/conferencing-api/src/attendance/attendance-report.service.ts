import { Injectable } from '@nestjs/common';
import type { Prisma } from '@repo/database';

import { buildPage, pageLimit } from '../common/pagination.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { toAttendanceRecordItemDto } from './attendance.mappers.js';
import type {
  AttendanceRecordItemDto,
  AttendanceReportDto,
  AttendanceReportQueryDto,
} from './dto/attendance-report.dto.js';

/**
 * T036 — the composed attendance report read over AttendanceRecord (US4; FR-019). Runs
 * through the request-scoped TenantPrismaService (`@OrgScoped`) so the tenant filter is
 * applied at the data-access layer (Article VII). Per-session + date-range, filters
 * (meetingId / mediaSessionId / participantKey / from / to / verdict) intersect, keyset
 * pagination. A Host is constrained to OWN sessions via a Meeting.hostAccountId filter
 * (own-scope at the service layer). Reads are NOT audited (the 004/006/008 convention).
 */
@Injectable()
export class AttendanceReportService {
  constructor(private readonly tenantPrisma: TenantPrismaService) {}

  /**
   * `hostAccountId` (when provided) constrains the result to that host's own meetings
   * (the own-scope filter). Owner/Admin/Auditor pass null (org-wide).
   */
  async report(
    query: AttendanceReportQueryDto,
    hostAccountId: string | null,
  ): Promise<AttendanceReportDto> {
    const limit = pageLimit(query.limit);
    const where = await this.buildWhere(query, hostAccountId);

    const rows = await this.tenantPrisma.tenant.vmAttendanceRecord.findMany({
      where,
      include: { certificate: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const page = buildPage(rows, limit, (row) => toAttendanceRecordItemDto(row));
    return { items: page.items, nextCursor: page.nextCursor };
  }

  /** The full filtered set (no pagination) for the export path. */
  async reportAll(
    query: AttendanceReportQueryDto,
    hostAccountId: string | null,
  ): Promise<AttendanceRecordItemDto[]> {
    const where = await this.buildWhere(query, hostAccountId);
    const rows = await this.tenantPrisma.tenant.vmAttendanceRecord.findMany({
      where,
      include: { certificate: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((row) => toAttendanceRecordItemDto(row));
  }

  private async buildWhere(
    query: AttendanceReportQueryDto,
    hostAccountId: string | null,
  ): Promise<Prisma.VmAttendanceRecordWhereInput> {
    const and: Prisma.VmAttendanceRecordWhereInput[] = [];
    if (query.meetingId !== undefined) and.push({ meetingId: query.meetingId });
    if (query.mediaSessionId !== undefined) and.push({ mediaSessionId: query.mediaSessionId });
    if (query.participantKey !== undefined) {
      and.push({ resolvedIdentityKey: query.participantKey });
    }
    if (query.verdict !== undefined) {
      // The report filters on the DERIVED verdict column (the indexed, stored value).
      and.push({ derivedVerdict: query.verdict });
    }
    if (query.from !== undefined || query.to !== undefined) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (query.from !== undefined) createdAt.gte = new Date(query.from);
      if (query.to !== undefined) createdAt.lte = new Date(query.to);
      and.push({ createdAt });
    }

    // Host own-scope: constrain to the meetings the host owns (a separate tenant query
    // so the filter cannot be bypassed by a foreign meetingId in the query).
    if (hostAccountId !== null) {
      const ownMeetings = await this.tenantPrisma.tenant.meeting.findMany({
        where: { hostAccountId },
        select: { id: true },
      });
      and.push({ meetingId: { in: ownMeetings.map((m) => m.id) } });
    }

    return and.length > 0 ? { AND: and } : {};
  }
}
