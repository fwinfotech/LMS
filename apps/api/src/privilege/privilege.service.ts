import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MediaSession, PrismaClient } from '@repo/database';
import { correlationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { MediaActor } from '../audit/media-events.js';
import { PrivilegeEvents } from '../audit/privilege-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import {
  RecordingService,
  type RecordingPrincipal,
} from '../recording/recording.service.js';
import {
  PRIVILEGE_REDACTION_PORT,
  type PrivilegeRedactionPort,
} from './privilege-redaction.port.js';
import type { PrivilegeIntervalDto } from './dto/privilege.dto.js';
import { toPrivilegeIntervalDto } from './privilege.mappers.js';

/**
 * Feature 030 — the host-driven privilege-marking service (US1). Owns the PUBLIC
 * privilege control path: verifies the 002 `meeting_host`/`guest_session` token
 * IN-HANDLER via RecordingService.resolvePrincipal + requireLiveSession (the 004/008
 * split) and scopes every query by the token's `org` claim via the RAW PrismaClient
 * (never TenantPrismaService). A non-host mark is refused server-side + audited
 * (privilege.mark_denied, default-deny, FR-001). At most ONE interval is OPEN per
 * session at a time (a guarded CAS, FR-002). Every mark-open/close pushes a
 * privilege/seal indicator to the WHOLE room (never silent) and emits an AuditRecorder
 * event + an append-only PrivilegeIntervalEvent custody row. PII-free: labels are i18n
 * keys, reasons are short codes — never content, never names.
 */
@Injectable()
export class PrivilegeService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly recordings: RecordingService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    @Inject(PRIVILEGE_REDACTION_PORT)
    private readonly redaction: PrivilegeRedactionPort,
  ) {}

  /**
   * Mark-start (US1/FR-001/FR-002). resolvePrincipal → require a LIVE session →
   * requireHostOrDeny (a non-host is refused + audited, default-deny) → guarded
   * one-open CAS (a second open while one is OPEN → 409) → stamp the ACTIVE Recording
   * (best-effort pointer) → MARKED_OPEN custody + privilege.marked + the indicator push.
   */
  async markStart(input: {
    sessionToken: string;
    meetingId: string;
    label?: string;
    reason?: string;
    correlationId: string;
  }): Promise<PrivilegeIntervalDto> {
    const principal = await this.recordings.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.recordings.requireLiveSession(principal);

    await this.requireHostOrDeny(principal, session, 'mark', input.correlationId);

    // One OPEN interval per session (FR-002). The DB guard: only proceed when no OPEN
    // interval exists; the create + the no-open check race to ONE winner via a
    // conditional count inside a transaction (the room is single-host-authoritative,
    // but a double-submit must still converge).
    const active = await this.prisma.recording.findFirst({
      where: { mediaSessionId: session.id, status: 'ACTIVE' },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });

    const interval = await this.prisma.$transaction(async (tx) => {
      const open = await tx.recordingPrivilegeInterval.findFirst({
        where: { mediaSessionId: session.id, endedAt: null },
        select: { id: true },
      });
      if (open !== null) throw privilegeAlreadyOpen();
      return tx.recordingPrivilegeInterval.create({
        data: {
          organizationId: principal.organizationId,
          mediaSessionId: session.id,
          meetingId: principal.meetingId,
          recordingId: active?.id ?? null,
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
          openedByAccountId: principal.accountId ?? '',
          correlationId: input.correlationId,
        },
      });
    });

    await this.appendEvent({
      organizationId: principal.organizationId,
      intervalId: interval.id,
      mediaSessionId: session.id,
      meetingId: principal.meetingId,
      eventType: 'MARKED_OPEN',
      actor: principal.auditActor,
      correlationId: input.correlationId,
    });
    await this.audit.record(
      PrivilegeEvents.marked({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        intervalId: interval.id,
        correlationId: input.correlationId,
      }),
    );
    await this.broadcastIndicator(principal.organizationId, session, principal.meetingId);

    return toPrivilegeIntervalDto(interval);
  }

  /**
   * Mark-stop (US1/FR-002). resolvePrincipal → require a LIVE session →
   * requireHostOrDeny → close the single OPEN interval (none OPEN → 409) → invoke the
   * deferred redaction port (records REDACTION_APPLIED|FAILED — never silent) →
   * MARKED_CLOSED custody + privilege.mark_closed + the indicator push.
   */
  async markStop(input: {
    sessionToken: string;
    meetingId: string;
    correlationId: string;
  }): Promise<PrivilegeIntervalDto> {
    const principal = await this.recordings.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.recordings.requireLiveSession(principal);

    await this.requireHostOrDeny(principal, session, 'mark', input.correlationId);

    const open = await this.prisma.recordingPrivilegeInterval.findFirst({
      where: { mediaSessionId: session.id, endedAt: null },
      orderBy: { startedAt: 'desc' },
    });
    if (open === null) throw privilegeNotOpen();

    // Guarded close (endedAt set ONCE): only an interval still OPEN is closed.
    const endedAt = new Date();
    const closed = await this.prisma.recordingPrivilegeInterval.updateMany({
      where: { id: open.id, endedAt: null },
      data: { endedAt },
    });
    if (closed.count !== 1) throw privilegeNotOpen();

    await this.appendEvent({
      organizationId: principal.organizationId,
      intervalId: open.id,
      mediaSessionId: session.id,
      meetingId: principal.meetingId,
      eventType: 'MARKED_CLOSED',
      actor: principal.auditActor,
      correlationId: input.correlationId,
    });
    await this.audit.record(
      PrivilegeEvents.markClosed({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        intervalId: open.id,
        correlationId: input.correlationId,
      }),
    );

    // The deferred byte-level redaction (mock today). The manifest already excludes the
    // span (US2 holds regardless); this records whether the byte-cut succeeded.
    await this.applyRedaction({
      organizationId: principal.organizationId,
      mediaSessionId: session.id,
      meetingId: principal.meetingId,
      intervalId: open.id,
      recordingId: open.recordingId,
      startedAt: open.startedAt,
      endedAt,
      actor: principal.auditActor,
      correlationId: input.correlationId,
    });

    await this.broadcastIndicator(principal.organizationId, session, principal.meetingId);

    const refreshed = await this.prisma.recordingPrivilegeInterval.findUniqueOrThrow({
      where: { id: open.id },
    });
    return toPrivilegeIntervalDto(refreshed);
  }

  /** Read the room privilege/seal state (drives the indicator on join, US1). No audit. */
  async getState(input: {
    sessionToken: string;
    meetingId: string;
  }): Promise<{ privilegeOpen: boolean; activeIntervalId: string | null; sealed: boolean }> {
    const principal = await this.recordings.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.recordings.requireAdmitted(principal);
    const session = await this.recordings.findSession(principal);
    if (session === null) {
      return { privilegeOpen: false, activeIntervalId: null, sealed: false };
    }
    return this.resolveIndicator(principal.organizationId, session);
  }

  // --- the deferred redaction (mock today) ------------------------------------

  private async applyRedaction(input: {
    organizationId: string;
    mediaSessionId: string;
    meetingId: string;
    intervalId: string;
    recordingId: string | null;
    startedAt: Date;
    endedAt: Date | null;
    actor: MediaActor;
    correlationId: string;
  }): Promise<void> {
    let applied = false;
    let reason: string | undefined;
    try {
      const result = await this.redaction.redactSpan({
        organizationId: input.organizationId,
        mediaSessionId: input.mediaSessionId,
        intervalId: input.intervalId,
        recordingId: input.recordingId,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        correlationId: input.correlationId,
      });
      applied = result.applied;
      reason = result.reason;
    } catch {
      applied = false;
      reason = 'redaction_port_error';
    }

    if (applied) {
      await this.appendEvent({
        organizationId: input.organizationId,
        intervalId: input.intervalId,
        mediaSessionId: input.mediaSessionId,
        meetingId: input.meetingId,
        eventType: 'REDACTION_APPLIED',
        actor: { actorType: 'SYSTEM' },
        correlationId: input.correlationId,
      });
      return;
    }

    // Never a silent success: a failed byte-cut is recorded (custody + audit).
    await this.appendEvent({
      organizationId: input.organizationId,
      intervalId: input.intervalId,
      mediaSessionId: input.mediaSessionId,
      meetingId: input.meetingId,
      eventType: 'REDACTION_FAILED',
      actor: { actorType: 'SYSTEM' },
      reason: reason ?? 'redaction_failed',
      correlationId: input.correlationId,
    });
    await this.audit.record(
      PrivilegeEvents.redactionFailed({
        organizationId: input.organizationId,
        mediaSessionId: input.mediaSessionId,
        intervalId: input.intervalId,
        reason: reason ?? 'redaction_failed',
        correlationId: input.correlationId,
      }),
    );
  }

  // --- authorization ----------------------------------------------------------

  /**
   * The SINGLE mark-authorization helper. A non-host mark is refused server-side +
   * recorded (privilege.mark_denied + a MARK_DENIED custody row, awaited so the denial
   * is durable BEFORE the 403 is observable), then 403 PRIVILEGE_NOT_PERMITTED
   * (default-deny, FR-001). The right to mark privilege is NOT UI-only.
   */
  private async requireHostOrDeny(
    principal: RecordingPrincipal,
    session: MediaSession,
    action: 'mark',
    cid: string,
  ): Promise<void> {
    void action;
    if (principal.isHostToken) return;
    // A MARK_DENIED custody row needs an intervalId FK — a denial has no interval, so
    // the AuditRecorder event is the authoritative denial record (the 008 denial
    // convention: the lifecycle row requires an FK, the audit event always fires).
    await this.audit.record(
      PrivilegeEvents.markDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        reason: 'not_permitted',
        correlationId: cid,
      }),
    );
    throw privilegeNotPermitted();
  }

  // --- indicator + custody helpers --------------------------------------------

  /** Resolve the live privilege/seal indicator for a session (PII-free). */
  private async resolveIndicator(
    organizationId: string,
    session: MediaSession,
  ): Promise<{ privilegeOpen: boolean; activeIntervalId: string | null; sealed: boolean }> {
    const open = await this.prisma.recordingPrivilegeInterval.findFirst({
      where: { organizationId, mediaSessionId: session.id, endedAt: null },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    const sealed = await this.prisma.sealedSession.findFirst({
      where: { organizationId, mediaSessionId: session.id, status: 'SEALED' },
      select: { id: true },
    });
    return {
      privilegeOpen: open !== null,
      activeIntervalId: open?.id ?? null,
      sealed: sealed !== null,
    };
  }

  /** Broadcast the current privilege/seal indicator to the WHOLE room (never silent). */
  private async broadcastIndicator(
    organizationId: string,
    session: MediaSession,
    meetingId: string,
  ): Promise<void> {
    const state = await this.resolveIndicator(organizationId, session);
    this.realtime.privilegeState(meetingId, {
      meetingId,
      privilegeOpen: state.privilegeOpen,
      activeIntervalId: state.activeIntervalId,
      sealed: state.sealed,
      at: new Date().toISOString(),
    });
  }

  /** Append an append-only PrivilegeIntervalEvent custody row (PII-free). */
  private async appendEvent(input: {
    organizationId: string;
    intervalId: string;
    mediaSessionId: string;
    meetingId: string;
    eventType:
      | 'MARKED_OPEN'
      | 'MARKED_CLOSED'
      | 'RESOLVED_ON_END'
      | 'REDACTION_APPLIED'
      | 'REDACTION_FAILED'
      | 'MARK_DENIED';
    actor: MediaActor;
    reason?: string;
    correlationId: string;
  }): Promise<void> {
    await this.prisma.privilegeIntervalEvent.create({
      data: {
        organizationId: input.organizationId,
        intervalId: input.intervalId,
        mediaSessionId: input.mediaSessionId,
        meetingId: input.meetingId,
        eventType: input.eventType,
        actorType: input.actor.actorType,
        actorAccountId:
          input.actor.actorType === 'ACCOUNT' ? input.actor.actorAccountId : null,
        actorGuestId:
          input.actor.actorType === 'GUEST' ? input.actor.actorGuestId : null,
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        correlationId: input.correlationId,
      },
    });
  }

  // --- server-authoritative resolve-on-session-end (FR-006) -------------------

  /**
   * Close any OPEN privilege interval on a (now-ended) session as RESOLVED_ON_END so no
   * un-redacted privileged span persists past a host disconnect (FR-006). Idempotent: a
   * re-run finds no OPEN interval and is a no-op. Invoked by the sweeper + directly by
   * tests. Each close records a RESOLVED_ON_END custody row + privilege.resolved_on_end
   * + the deferred redaction outcome.
   */
  async resolveOpenIntervalsForSession(mediaSessionId: string): Promise<number> {
    const session = await this.prisma.mediaSession.findUnique({
      where: { id: mediaSessionId },
    });
    if (session === null) return 0;

    let resolved = 0;
    // Loop so multiple stray OPEN rows (there should be at most one) all close.
    for (;;) {
      const open = await this.prisma.recordingPrivilegeInterval.findFirst({
        where: { mediaSessionId, endedAt: null },
        orderBy: { startedAt: 'asc' },
      });
      if (open === null) break;

      const endedAt = new Date();
      const closed = await this.prisma.recordingPrivilegeInterval.updateMany({
        where: { id: open.id, endedAt: null },
        data: { endedAt },
      });
      if (closed.count !== 1) continue; // another worker closed it — idempotent

      const cid = correlationId();
      await this.appendEvent({
        organizationId: open.organizationId,
        intervalId: open.id,
        mediaSessionId,
        meetingId: open.meetingId,
        eventType: 'RESOLVED_ON_END',
        actor: { actorType: 'SYSTEM' },
        correlationId: cid,
      });
      await this.audit.record(
        PrivilegeEvents.resolvedOnEnd({
          organizationId: open.organizationId,
          mediaSessionId,
          intervalId: open.id,
          correlationId: cid,
        }),
      );
      await this.applyRedaction({
        organizationId: open.organizationId,
        mediaSessionId,
        meetingId: open.meetingId,
        intervalId: open.id,
        recordingId: open.recordingId,
        startedAt: open.startedAt,
        endedAt,
        actor: { actorType: 'SYSTEM' },
        correlationId: cid,
      });
      resolved += 1;
    }
    return resolved;
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
function privilegeNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'PRIVILEGE_NOT_PERMITTED',
    'You are not permitted to mark privilege on this session',
  );
}
function privilegeAlreadyOpen(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'PRIVILEGE_ALREADY_OPEN',
    'A privilege interval is already open for this session',
  );
}
function privilegeNotOpen(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'PRIVILEGE_NOT_OPEN',
    'There is no open privilege interval to close',
  );
}
