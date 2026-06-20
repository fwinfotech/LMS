import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  HandRaiseRequest,
  HandRaiseState,
  MediaSession,
  ParticipantMediaState,
  PrismaClient,
} from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ModerationEvents } from '../audit/moderation-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import type { HandRaiseDto, HandRaiseQueueDto } from './dto/moderation.dto.js';
import {
  ModerationService,
  type ModerationPrincipal,
} from './moderation.service.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';

/**
 * Feature 027 — the hand-raise / request-to-speak queue (US2). A near-clone of the
 * feature-005 ScreenShareRequestService: a connected participant RAISES a hand
 * (one live raise per identity — a duplicate is refused 409 HAND_ALREADY_RAISED);
 * the host/assistant sees the FIFO queue and ACKNOWLEDGEs or DISMISSes any single
 * request via a per-row CAS (acting on one never touches another); the raiser may
 * LOWER their own hand. Reuses ModerationService.resolvePrincipal +
 * default-deny seam (no duplication). Raw PrismaClient org-claim scoping (the
 * 004/005 split). The append-only HandRaiseEvent rows carry the history; the
 * mutable HandRaiseRequest carries the live lifecycle.
 */
@Injectable()
export class HandRaiseService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly moderation: ModerationService,
    @Inject(SESSION_REALTIME_PORT)
    private readonly realtime: SessionRealtimePort,
  ) {}

  /** The host/assistant FIFO queue of live (RAISED) hands (oldest first, FR-004). */
  async getQueue(
    sessionToken: string,
    meetingId: string,
  ): Promise<HandRaiseQueueDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    // The queue is HOST/ASSISTANT-only on the wire (default-deny): a participant
    // sees an empty queue (they never see others' raises).
    const isModerator =
      principal.isHostToken || (await this.moderation.callerIsAssistant(principal));
    if (!isModerator) {
      return { meetingId, queue: [] };
    }

    const rows = await this.prisma.handRaiseRequest.findMany({
      where: {
        mediaSessionId: session.id,
        organizationId: principal.organizationId,
        state: 'RAISED',
      },
      orderBy: { raisedAt: 'asc' },
    });
    return { meetingId, queue: rows.map(toDto) };
  }

  /** A connected participant raises a hand (FR-004). One live raise per identity. */
  async raise(
    sessionToken: string,
    meetingId: string,
    correlationId: string,
  ): Promise<HandRaiseDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    // The raiser must be a connected participant of this room.
    const self = await this.findRow(session.id, principal.resolvedIdentityKey);
    if (self === null || self.connectionState === 'DISCONNECTED') {
      throw notConnected();
    }

    const now = new Date();
    let request: HandRaiseRequest;
    try {
      request = await this.prisma.$transaction(async (tx) => {
        const created = await tx.handRaiseRequest.create({
          data: {
            organizationId: principal.organizationId,
            meetingId: principal.meetingId,
            mediaSessionId: session.id,
            raiserResolvedIdentityKey: principal.resolvedIdentityKey,
            raiserAccountId: principal.accountId,
            raiserGuestIdentityId: principal.guestIdentityId,
            raiserParticipantId: self.id,
            state: 'RAISED',
            raisedAt: now,
            correlationId,
          },
        });
        await tx.handRaiseEvent.create({
          data: {
            organizationId: principal.organizationId,
            handRaiseRequestId: created.id,
            actorAccountId: principal.accountId,
            previousState: null,
            newState: 'RAISED',
            correlationId,
          },
        });
        return created;
      });
    } catch (err) {
      // The partial unique index (mediaSessionId, identity, state=RAISED) caught a
      // concurrent / duplicate raise → 409 (idempotency-by-uniqueness, P2002).
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw alreadyRaised();
      }
      throw err;
    }

    await this.audit.record(
      ModerationEvents.handRaised({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        handRaiseId: request.id,
        correlationId,
      }),
    );

    // Notify the host via the STAFF room only (default-deny on the wire, FR-004).
    this.realtime.handRaised(meetingId, this.payload(request));
    return toDto(request);
  }

  /** The host/assistant acknowledges or dismisses one raise (FR-004). Per-row CAS. */
  async decide(
    sessionToken: string,
    meetingId: string,
    handRaiseId: string,
    decision: 'ACKNOWLEDGE' | 'DISMISS',
    correlationId: string,
  ): Promise<HandRaiseDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    const permitted =
      principal.isHostToken || (await this.moderation.callerIsAssistant(principal));
    if (!permitted) {
      await this.audit.record(
        ModerationEvents.actionDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId: principal.meetingId,
          attemptedAction: decision === 'ACKNOWLEDGE' ? 'hand_acknowledge' : 'hand_dismiss',
          correlationId,
        }),
      );
      throw notPermitted();
    }

    const request = await this.prisma.handRaiseRequest.findFirst({
      where: {
        id: handRaiseId,
        mediaSessionId: session.id,
        organizationId: principal.organizationId,
      },
    });
    if (request === null) throw notFound();

    const newState: HandRaiseState = decision === 'ACKNOWLEDGE' ? 'ACKNOWLEDGED' : 'DISMISSED';
    const now = new Date();
    const updated = await this.transition(
      request,
      newState,
      principal.accountId,
      now,
      correlationId,
      { decided: true },
    );

    await this.audit.record(
      (decision === 'ACKNOWLEDGE'
        ? ModerationEvents.handAcknowledged
        : ModerationEvents.handDismissed)({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        handRaiseId: request.id,
        correlationId,
      }),
    );

    // The whole room learns the queue changed (carries no PII).
    this.realtime.handLowered(meetingId, this.payload(updated));
    return toDto(updated);
  }

  /** The raiser lowers their own hand (FR-004). Only the token identity may lower. */
  async lower(
    sessionToken: string,
    meetingId: string,
    handRaiseId: string,
    correlationId: string,
  ): Promise<HandRaiseDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    const request = await this.prisma.handRaiseRequest.findFirst({
      where: {
        id: handRaiseId,
        mediaSessionId: session.id,
        organizationId: principal.organizationId,
      },
    });
    if (request === null) throw notFound();
    if (request.raiserResolvedIdentityKey !== principal.resolvedIdentityKey) {
      throw notPermitted();
    }

    const now = new Date();
    const updated = await this.transition(
      request,
      'LOWERED',
      null,
      now,
      correlationId,
      { decided: false },
    );

    await this.audit.record(
      ModerationEvents.handLowered({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        handRaiseId: request.id,
        correlationId,
      }),
    );

    this.realtime.handLowered(meetingId, this.payload(updated));
    return toDto(updated);
  }

  // --- internals ------------------------------------------------------------

  /** Per-row CAS RAISED → terminal; appends the HandRaiseEvent in the same tx. */
  private async transition(
    request: HandRaiseRequest,
    newState: HandRaiseState,
    decidedByAccountId: string | null,
    now: Date,
    correlationId: string,
    opts: { decided: boolean },
  ): Promise<HandRaiseRequest> {
    return this.prisma.$transaction(async (tx) => {
      // Guarded transition from RAISED ONLY (per-row; never touches another raise).
      const result = await tx.handRaiseRequest.updateMany({
        where: { id: request.id, state: 'RAISED' },
        data: {
          state: newState,
          loweredAt: now,
          ...(opts.decided
            ? { decidedByAccountId, decidedAt: now }
            : {}),
        },
      });
      if (result.count !== 1) throw notRaised();
      await tx.handRaiseEvent.create({
        data: {
          organizationId: request.organizationId,
          handRaiseRequestId: request.id,
          actorAccountId: decidedByAccountId,
          previousState: 'RAISED',
          newState,
          correlationId,
        },
      });
      return tx.handRaiseRequest.findUniqueOrThrow({ where: { id: request.id } });
    });
  }

  private payload(request: HandRaiseRequest) {
    return {
      meetingId: request.meetingId,
      handRaiseId: request.id,
      raiserParticipantId: request.raiserParticipantId,
      state: request.state as
        | 'RAISED'
        | 'ACKNOWLEDGED'
        | 'LOWERED'
        | 'DISMISSED',
      raisedAt: request.raisedAt.toISOString(),
    };
  }

  private async requireSession(
    principal: ModerationPrincipal,
  ): Promise<MediaSession> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    const session = await this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
    if (session === null) throw notFound();
    return session;
  }

  private async findRow(
    mediaSessionId: string,
    resolvedIdentityKey: string,
  ): Promise<ParticipantMediaState | null> {
    return this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: { mediaSessionId, resolvedIdentityKey },
      },
    });
  }
}

function toDto(request: HandRaiseRequest): HandRaiseDto {
  return {
    handRaiseId: request.id,
    raiserParticipantId: request.raiserParticipantId,
    state: request.state as HandRaiseDto['state'],
    raisedAt: request.raisedAt.toISOString(),
    ...(request.decidedByAccountId !== null
      ? { decidedByActor: `host:${request.decidedByAccountId}` }
      : {}),
    ...(request.decidedAt !== null
      ? { decidedAt: request.decidedAt.toISOString() }
      : {}),
  };
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function notConnected(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'NOT_CONNECTED',
    'You must be connected to the room to raise a hand',
  );
}

function alreadyRaised(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'HAND_ALREADY_RAISED',
    'You already have a hand raised',
  );
}

function notRaised(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'HAND_NOT_RAISED',
    'This hand was already lowered or decided',
  );
}

function notPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'MODERATION_NOT_PERMITTED',
    'You are not permitted to perform this action',
  );
}
