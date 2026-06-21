import { HttpStatus, Injectable } from '@nestjs/common';
import { correlationId as newCorrelationId } from '@repo/conferencing-domain';

import { AttendanceEvents } from '../audit/attendance-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { toAttendanceRecordItemDto } from './attendance.mappers.js';
import type { OverrideAttendanceDto } from './dto/attendance-override.dto.js';
import type { AttendanceRecordItemDto } from './dto/attendance-report.dto.js';

/**
 * T048 — the host-verified override (US3; FR-014..FR-017). Sets the override columns on
 * one AttendanceRecord WITHOUT touching the derived segments/fields (the override changes
 * only the verdict, so the record stays reconciling and the override is transparent).
 * Tenant-scoped via TenantPrismaService; a Host is limited to OWN sessions via the
 * record's Meeting.hostAccountId (default-deny → 403 + attendance.action_denied). Emits
 * attendance.overridden (target MediaSession → 009 timeline). Overriding to the same
 * verdict is a safe no-op (returns the same body).
 */
@Injectable()
export class AttendanceOverrideService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
  ) {}

  async override(
    actor: RequestActor,
    recordId: string,
    dto: OverrideAttendanceDto,
  ): Promise<AttendanceRecordItemDto> {
    const corr = dto.correlationId ?? actor.correlationId ?? newCorrelationId();
    const organizationId = this.tenantPrisma.organizationId;

    const record = await this.tenantPrisma.tenant.vmAttendanceRecord.findFirst({
      where: { id: recordId },
      include: { certificate: true },
    });
    if (record === null) throw notFound();

    // Host own-scope: a HOST may only override their own meetings' attendance.
    await this.assertOwnScope(actor, record.meetingId, record.mediaSessionId, corr);

    // Idempotent no-op: overriding to the SAME verdict returns the same body, no event.
    if (record.overrideVerdict === dto.verdict) {
      return toAttendanceRecordItemDto(record);
    }

    const updated = await this.tenantPrisma.tenant.vmAttendanceRecord.update({
      where: { id: record.id },
      data: {
        overrideVerdict: dto.verdict,
        priorDerivedVerdict: record.derivedVerdict,
        overrideByAccountId: actor.accountId,
        overrideAt: new Date(),
        overrideReason: dto.reason ?? null,
      },
      include: { certificate: true },
    });

    await this.audit.record(
      AttendanceEvents.overridden({
        organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        mediaSessionId: record.mediaSessionId,
        recordId: record.id,
        priorVerdict: record.derivedVerdict,
        newVerdict: dto.verdict,
        reason: dto.reason ?? null,
        correlationId: corr,
      }),
    );

    return toAttendanceRecordItemDto(updated);
  }

  /**
   * A HOST actor may act only on meetings they own. Owner/Admin pass freely. A foreign
   * meeting → 403 + a recorded attendance.action_denied (default-deny, FR-016).
   */
  private async assertOwnScope(
    actor: RequestActor,
    meetingId: string,
    mediaSessionId: string,
    corr: string,
  ): Promise<void> {
    const role = actor.membership?.role;
    if (role === 'OWNER' || role === 'ADMIN') return;
    // HOST (and anyone else who passed the manage guard) is own-scoped.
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
        targetId: mediaSessionId,
        attemptedAction: 'attendance.override',
        reason: 'not_own_session',
        correlationId: corr,
      }),
    );
    throw new AppException(
      HttpStatus.FORBIDDEN,
      'PERMISSION_DENIED',
      'You may only override attendance for your own sessions',
    );
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Attendance record not found');
}
