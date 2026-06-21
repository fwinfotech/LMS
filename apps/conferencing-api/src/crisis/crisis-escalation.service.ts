import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { CrisisEvent, PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId as newCorrelationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { type CrisisActor, CrisisEvents } from '../audit/crisis-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { toCrisisRegisterEntry } from './crisis.mappers.js';
import { CRISIS_NOTIFY_PORT, type CrisisNotifyPort } from './crisis-notify.port.js';
import { CrisisSafetyService } from './crisis-safety.service.js';
import type {
  CrisisEscalationKindDto,
  CrisisEventResultDto,
  CrisisSeverityDto,
} from './dto/crisis.dto.js';

/**
 * Feature 031 — the crisis-escalation service (US3). One-tap escalation writes the APPEND-ONLY
 * CrisisEvent (the duty-to-warn responder evidence) and invokes the CRISIS_NOTIFY_PORT (mock in
 * dev). DEFAULT-DENY (FR-005): only a HOST session token (the @Public host plane) or an @OrgScoped
 * consent:manage actor (the admin plane) may escalate — a participant/guest token is refused 403.
 * Idempotent on (meeting, idempotencyKey) via @@unique + P2002 (the escalation double-tap guard).
 * The responder `note` is retained on the immutable row but NEVER copied into an audit payload
 * (FR-007). Raw PRISMA org-claim scoped throughout (the @Public host plane has no membership).
 */
@Injectable()
export class CrisisEscalationService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly safety: CrisisSafetyService,
    @Inject(CRISIS_NOTIFY_PORT) private readonly notify: CrisisNotifyPort,
  ) {}

  /**
   * Escalate from the @Public host session plane (US3): the token MUST be a HOST token (default-
   * deny — a participant/guest is refused 403). Resolves the host principal in-handler, then writes
   * the append-only event.
   */
  async escalateFromSession(
    meetingId: string,
    input: {
      sessionToken: string;
      escalationKind: CrisisEscalationKindDto;
      severity: CrisisSeverityDto;
      subjectKey?: string;
      note?: string;
      idempotencyKey?: string;
      correlationId?: string;
    },
  ): Promise<CrisisEventResultDto> {
    const principal = await this.safety.resolvePrincipal(input.sessionToken, meetingId);
    // Default-deny: only a host-scoped session token may escalate (the clinician/staff plane).
    if (!principal.isHostToken) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PERMISSION_DENIED',
        'Only the host may record a crisis escalation',
      );
    }
    return this.write({
      organizationId: principal.organizationId,
      meetingId: principal.meetingId,
      occurrenceId: principal.occurrenceId,
      escalatedByAccountId: principal.subjectAccountId ?? '',
      actor: principal.actor,
      escalationKind: input.escalationKind,
      severity: input.severity,
      ...(input.subjectKey !== undefined ? { subjectKey: input.subjectKey } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
      ...(input.correlationId !== undefined ? { correlationId: input.correlationId } : {}),
    });
  }

  /**
   * Escalate from the @OrgScoped admin plane (consent:manage). The org membership + permission were
   * already proved by the guard chain; the meeting must belong to the path org (a foreign meeting →
   * 404). Writes the append-only event attributed to the acting account.
   */
  async escalateFromAdmin(input: {
    organizationId: string;
    meetingId: string;
    actorAccountId: string;
    escalationKind: CrisisEscalationKindDto;
    severity: CrisisSeverityDto;
    subjectKey?: string;
    note?: string;
    idempotencyKey?: string;
    correlationId?: string;
  }): Promise<CrisisEventResultDto> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: input.meetingId, organizationId: input.organizationId },
      select: { id: true },
    });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Meeting not found');
    }
    return this.write({
      organizationId: input.organizationId,
      meetingId: input.meetingId,
      occurrenceId: null,
      escalatedByAccountId: input.actorAccountId,
      actor: { actorType: 'ACCOUNT', actorAccountId: input.actorAccountId },
      escalationKind: input.escalationKind,
      severity: input.severity,
      ...(input.subjectKey !== undefined ? { subjectKey: input.subjectKey } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
      ...(input.correlationId !== undefined ? { correlationId: input.correlationId } : {}),
    });
  }

  // --- internals -------------------------------------------------------------

  private async write(p: {
    organizationId: string;
    meetingId: string;
    occurrenceId: string | null;
    escalatedByAccountId: string;
    actor: CrisisActor;
    escalationKind: CrisisEscalationKindDto;
    severity: CrisisSeverityDto;
    subjectKey?: string;
    note?: string;
    idempotencyKey?: string;
    correlationId?: string;
  }): Promise<CrisisEventResultDto> {
    const corr = p.correlationId ?? newCorrelationId();
    const subjectKey = p.subjectKey ?? null;

    // Snapshot the captured safety context (responder evidence references it) when targeted.
    const safetyContextId =
      subjectKey !== null
        ? ((await this.safety.findContext(p.organizationId, p.meetingId, subjectKey))?.id ?? null)
        : null;

    let row: CrisisEvent;
    let created = true;
    try {
      row = await this.prisma.crisisEvent.create({
        data: {
          organizationId: p.organizationId,
          meetingId: p.meetingId,
          occurrenceId: p.occurrenceId,
          subjectKey,
          safetyContextId,
          escalationKind: p.escalationKind,
          severity: p.severity,
          note: p.note ?? null,
          escalatedByAccountId: p.escalatedByAccountId,
          idempotencyKey: p.idempotencyKey ?? null,
          correlationId: corr,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002' &&
        p.idempotencyKey !== undefined
      ) {
        // Idempotent double-tap: the same (meeting, idempotencyKey) already escalated — return it
        // unchanged (no second row, no second audit/notify).
        const existing = await this.prisma.crisisEvent.findFirst({
          where: {
            organizationId: p.organizationId,
            meetingId: p.meetingId,
            idempotencyKey: p.idempotencyKey,
          },
        });
        if (existing === null) throw err;
        row = existing;
        created = false;
      } else {
        throw err;
      }
    }

    if (!created) {
      return this.toResult(row, false);
    }

    // The append-only CrisisEvent is the evidence; audit the FACTS only (NEVER the note).
    await this.audit.record(
      CrisisEvents.escalated({
        organizationId: p.organizationId,
        actor: p.actor,
        crisisEventId: row.id,
        meetingId: p.meetingId,
        subjectKey,
        escalationKind: p.escalationKind,
        severity: p.severity,
        emergencyServicesContacted: p.escalationKind === 'EMERGENCY_SERVICES_CONTACTED',
        correlationId: corr,
      }),
    );

    // Invoke the (mock) notify port — records the attempt only (the live paging is deferred to 025).
    const notified = await this.notify.notifyDutyOfficer({
      organizationId: p.organizationId,
      meetingId: p.meetingId,
      crisisEventId: row.id,
      subjectKey,
      escalationKind: p.escalationKind,
      severity: p.severity,
      correlationId: corr,
    });

    return this.toResult(row, notified.attempted);
  }

  private toResult(row: CrisisEvent, notifyAttempted: boolean): CrisisEventResultDto {
    const entry = toCrisisRegisterEntry(row);
    return {
      crisisEventId: entry.crisisEventId,
      meetingId: entry.meetingId,
      subjectKey: entry.subjectKey,
      escalationKind: entry.escalationKind,
      severity: entry.severity,
      notifyAttempted,
      createdAt: entry.createdAt,
    };
  }
}
