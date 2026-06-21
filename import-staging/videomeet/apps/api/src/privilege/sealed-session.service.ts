import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MediaSession, PrismaClient, SealedSession } from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { MediaActor } from '../audit/media-events.js';
import { PrivilegeEvents } from '../audit/privilege-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import { RecordingService } from '../recording/recording.service.js';
import type { SealedSessionDto } from './dto/privilege.dto.js';
import { toSealedSessionDto } from './privilege.mappers.js';

/** The resolved caller for a sealed-session access decision. */
export interface SealAccessCaller {
  organizationId: string;
  auditActor: MediaActor;
  role: string;
  /** True for a meeting-host session token; admins resolve via the OrgScoped role. */
  isHost: boolean;
  /** True for an org ADMIN/OWNER member. */
  isAdmin: boolean;
}

/**
 * Feature 030 — the sealed / in-camera session service (US3). Owns the host-driven
 * seal/unseal (idempotent upsert, P2002-safe) and the DEFAULT-DENY access gate: a
 * non-host non-admin manifest/state read of a SEALED session is refused
 * (privilege.seal_access_denied + an ACCESS_DENIED custody row, FR-005). Sealing is
 * DISTINCT from the 003 lobby room-lock (admission) — it gates EVIDENCE/recording
 * disclosure. Org-scoped via the RAW PrismaClient on the public surface (the 004/008
 * split). PII-free custody.
 */
@Injectable()
export class SealedSessionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly recordings: RecordingService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
  ) {}

  /**
   * Seal a session (US3/FR-005). Host-only (default-deny). Idempotent upsert keyed by
   * the unique mediaSessionId (a re-seal flips status back to SEALED + records the
   * event). Records SEALED custody + privilege.sealed + the indicator push.
   */
  async seal(input: {
    sessionToken: string;
    meetingId: string;
    reason?: string;
    correlationId: string;
  }): Promise<SealedSessionDto> {
    const principal = await this.recordings.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.recordings.requireLiveSession(principal);
    if (!principal.isHostToken) throw sealNotPermitted();

    const sealed = await this.upsertSeal(
      principal.organizationId,
      session,
      principal.meetingId,
      principal.accountId ?? '',
      'SEALED',
      input.correlationId,
    );

    await this.appendEvent({
      organizationId: principal.organizationId,
      sealedSessionId: sealed.id,
      meetingId: principal.meetingId,
      eventType: 'SEALED',
      actor: principal.auditActor,
      role: 'HOST',
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      correlationId: input.correlationId,
    });
    await this.audit.record(
      PrivilegeEvents.sealed({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        sealedSessionId: sealed.id,
        mediaSessionId: session.id,
        correlationId: input.correlationId,
      }),
    );
    this.broadcastIndicator(session.id, principal.meetingId, true);

    return toSealedSessionDto(sealed);
  }

  /** Unseal a session (US3). Host-only. Restores access. Records UNSEALED + the indicator. */
  async unseal(input: {
    sessionToken: string;
    meetingId: string;
    correlationId: string;
  }): Promise<SealedSessionDto> {
    const principal = await this.recordings.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.recordings.requireLiveSession(principal);
    if (!principal.isHostToken) throw sealNotPermitted();

    const existing = await this.prisma.sealedSession.findUnique({
      where: { mediaSessionId: session.id },
    });
    if (existing === null || existing.organizationId !== principal.organizationId) {
      throw notSealed();
    }

    const unsealed = await this.prisma.sealedSession.update({
      where: { id: existing.id },
      data: { status: 'UNSEALED', unsealedAt: new Date() },
    });

    await this.appendEvent({
      organizationId: principal.organizationId,
      sealedSessionId: unsealed.id,
      meetingId: principal.meetingId,
      eventType: 'UNSEALED',
      actor: principal.auditActor,
      role: 'HOST',
      correlationId: input.correlationId,
    });
    await this.audit.record(
      PrivilegeEvents.unsealed({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        sealedSessionId: unsealed.id,
        mediaSessionId: session.id,
        correlationId: input.correlationId,
      }),
    );
    this.broadcastIndicator(session.id, principal.meetingId, false);

    return toSealedSessionDto(unsealed);
  }

  /** True when the session is currently SEALED (drives the manifest gate). */
  async isSealed(organizationId: string, mediaSessionId: string): Promise<boolean> {
    const row = await this.prisma.sealedSession.findFirst({
      where: { organizationId, mediaSessionId, status: 'SEALED' },
      select: { id: true },
    });
    return row !== null;
  }

  /**
   * The DEFAULT-DENY access gate (US3/FR-005). For a SEALED session, only a host or an
   * org admin may read its recording manifest/state; everyone else is refused +
   * recorded (privilege.seal_access_denied + an ACCESS_DENIED custody row), then 403
   * SEALED_SESSION_ACCESS_DENIED. A permitted read records ACCESS_GRANTED. An UNSEALED
   * (or never-sealed) session imposes no gate.
   */
  async requireSealedAccess(input: {
    organizationId: string;
    mediaSessionId: string;
    meetingId: string;
    caller: SealAccessCaller;
    correlationId: string;
  }): Promise<void> {
    const sealed = await this.prisma.sealedSession.findFirst({
      where: {
        organizationId: input.organizationId,
        mediaSessionId: input.mediaSessionId,
        status: 'SEALED',
      },
    });
    if (sealed === null) return; // not sealed → no gate

    const permitted = input.caller.isHost || input.caller.isAdmin;
    if (permitted) {
      await this.appendEvent({
        organizationId: input.organizationId,
        sealedSessionId: sealed.id,
        meetingId: input.meetingId,
        eventType: 'ACCESS_GRANTED',
        actor: input.caller.auditActor,
        role: input.caller.role,
        correlationId: input.correlationId,
      });
      return;
    }

    await this.appendEvent({
      organizationId: input.organizationId,
      sealedSessionId: sealed.id,
      meetingId: input.meetingId,
      eventType: 'ACCESS_DENIED',
      actor: input.caller.auditActor,
      role: input.caller.role,
      reason: 'sealed_not_permitted',
      correlationId: input.correlationId,
    });
    await this.audit.record(
      PrivilegeEvents.sealAccessDenied({
        organizationId: input.organizationId,
        actor: input.caller.auditActor,
        sealedSessionId: sealed.id,
        reason: 'sealed_not_permitted',
        correlationId: input.correlationId,
      }),
    );
    throw sealedAccessDenied();
  }

  // --- helpers ----------------------------------------------------------------

  /** Idempotent upsert of the 1:1 SealedSession (P2002-safe on the unique mediaSessionId). */
  private async upsertSeal(
    organizationId: string,
    session: MediaSession,
    meetingId: string,
    sealedByAccountId: string,
    status: 'SEALED',
    cid: string,
  ): Promise<SealedSession> {
    try {
      return await this.prisma.sealedSession.upsert({
        where: { mediaSessionId: session.id },
        create: {
          organizationId,
          mediaSessionId: session.id,
          meetingId,
          status,
          sealedByAccountId,
          correlationId: cid,
        },
        update: { status, unsealedAt: null },
      });
    } catch (err) {
      // A concurrent create raced us — read the now-existing row (idempotent).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.sealedSession.findUnique({
          where: { mediaSessionId: session.id },
        });
        if (existing !== null) return existing;
      }
      throw err;
    }
  }

  private broadcastIndicator(
    mediaSessionId: string,
    meetingId: string,
    sealed: boolean,
  ): void {
    void mediaSessionId;
    this.realtime.privilegeState(meetingId, {
      meetingId,
      privilegeOpen: false,
      activeIntervalId: null,
      sealed,
      at: new Date().toISOString(),
    });
  }

  private async appendEvent(input: {
    organizationId: string;
    sealedSessionId: string;
    meetingId: string;
    eventType: 'SEALED' | 'UNSEALED' | 'ACCESS_GRANTED' | 'ACCESS_DENIED';
    actor: MediaActor;
    role: string | null;
    reason?: string;
    correlationId: string;
  }): Promise<void> {
    await this.prisma.sealedSessionAccessEvent.create({
      data: {
        organizationId: input.organizationId,
        sealedSessionId: input.sealedSessionId,
        meetingId: input.meetingId,
        eventType: input.eventType,
        actorType: input.actor.actorType,
        actorAccountId:
          input.actor.actorType === 'ACCOUNT' ? input.actor.actorAccountId : null,
        actorGuestId:
          input.actor.actorType === 'GUEST' ? input.actor.actorGuestId : null,
        actorRole: input.role,
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        correlationId: input.correlationId,
      },
    });
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
function sealNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'SEAL_NOT_PERMITTED',
    'You are not permitted to seal or unseal this session',
  );
}
function notSealed(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'SESSION_NOT_SEALED',
    'This session is not sealed',
  );
}
function sealedAccessDenied(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'SEALED_SESSION_ACCESS_DENIED',
    'This session is sealed — you are not permitted to access its evidence',
  );
}
