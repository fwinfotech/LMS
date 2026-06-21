import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  MediaSession,
  PrismaClient,
  ScreenShareEvent,
  ScreenShareState,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ScreenShareEvents } from '../audit/screen-share-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import type { ShareRequestDto } from './dto/screen-share.dto.js';
import {
  canStartShare,
  toShareRequestPayload,
} from './screen-share.mappers.js';
import {
  ScreenShareService,
  type SharePrincipal,
} from './screen-share.service.js';
import type { SharePermissionMode } from './dto/screen-share.dto.js';

/**
 * T043 — request-to-share grant/deny/cancel flow (US3, V1). A participant NOT
 * currently authorized requests; the host grants/denies; the requester cancels.
 * Reuses the `ScreenShareService` principal resolution + grant-upsert + host-check
 * seams (no duplication). Default-deny preserved: the host still decides. Raw
 * PrismaClient org-claim scoping (the 004 split). Acting on one request never
 * touches another (per-row transitions).
 */
@Injectable()
export class ScreenShareRequestService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly share: ScreenShareService,
  ) {}

  /** A non-authorized participant requests to share (FR-010/FR-013). */
  async request(
    sessionToken: string,
    meetingId: string,
    correlationId: string,
  ): Promise<ShareRequestDto> {
    const principal = await this.share.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const { state, session } = await this.requireState(principal);

    // Already authorized → 409 ALREADY_PERMITTED (they do not need to request).
    const hasActiveGrant = await this.share.hasActiveGrant(
      state.id,
      principal.resolvedIdentityKey,
    );
    if (
      canStartShare({
        callerIsHost: principal.isHostToken,
        permissionMode: state.permissionMode as SharePermissionMode,
        hasActiveGrant,
      })
    ) {
      throw alreadyPermitted();
    }

    // A pending request already exists → 409 SHARE_REQUEST_PENDING (no duplicate).
    const existing = await this.prisma.screenShareEvent.findFirst({
      where: {
        screenShareStateId: state.id,
        organizationId: principal.organizationId,
        eventType: 'REQUESTED',
        requestState: 'PENDING',
        targetResolvedIdentityKey: principal.resolvedIdentityKey,
      },
    });
    if (existing !== null) throw sharePending();

    const requester = await this.share.findRow(
      session.id,
      principal.resolvedIdentityKey,
    );
    const now = new Date();
    const event = await this.prisma.screenShareEvent.create({
      data: {
        organizationId: principal.organizationId,
        screenShareStateId: state.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        eventType: 'REQUESTED',
        actorType: principal.auditActor.actorType,
        actorAccountId: principal.accountId,
        actorGuestId:
          principal.auditActor.actorType === 'GUEST'
            ? principal.auditActor.actorGuestId
            : null,
        targetParticipantId: requester?.id ?? null,
        targetResolvedIdentityKey: principal.resolvedIdentityKey,
        requestState: 'PENDING',
        startedAt: now,
        correlationId,
      },
    });

    await this.audit.record(
      ScreenShareEvents.requested({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        shareEventId: event.id,
        correlationId,
      }),
    );

    // Notify the host via the STAFF room only (default-deny on the wire).
    if (requester !== null) {
      this.share.publishShareRequest(
        meetingId,
        toShareRequestPayload({
          meetingId,
          shareEventId: event.id,
          requester,
          requestedAt: now,
        }),
      );
    }

    return this.toDto(event);
  }

  /** The host grants or denies one pending request (FR-011). */
  async decide(
    sessionToken: string,
    meetingId: string,
    shareEventId: string,
    decision: 'GRANT' | 'DENY',
    correlationId: string,
  ): Promise<ShareRequestDto> {
    const principal = await this.share.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const { state, session } = await this.requireState(principal);

    if (!principal.isHostToken) {
      await this.recordPermissionDenied(principal, state, session, 'request_decision', correlationId);
      throw permissionDenied();
    }

    const request = await this.prisma.screenShareEvent.findFirst({
      where: {
        id: shareEventId,
        screenShareStateId: state.id,
        organizationId: principal.organizationId,
        eventType: 'REQUESTED',
      },
    });
    if (request === null) throw notFound();

    const target = decision === 'GRANT' ? 'GRANTED' : 'DENIED';
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      // Guarded transition PENDING → GRANTED/DENIED (per-row, never touches others).
      const result = await tx.screenShareEvent.updateMany({
        where: { id: request.id, requestState: 'PENDING' },
        data: {
          requestState: target,
          decidedByAccountId: principal.accountId,
          decidedAt: now,
        },
      });
      if (result.count !== 1) throw requestNotPending();

      // On GRANT, upsert a standing grant so the participant may start a share.
      if (decision === 'GRANT' && request.targetResolvedIdentityKey !== null) {
        await tx.screenShareGrant.upsert({
          where: {
            screenShareStateId_resolvedIdentityKey: {
              screenShareStateId: state.id,
              resolvedIdentityKey: request.targetResolvedIdentityKey,
            },
          },
          create: {
            organizationId: principal.organizationId,
            screenShareStateId: state.id,
            resolvedIdentityKey: request.targetResolvedIdentityKey,
            participantId: request.targetParticipantId,
            grantedByAccountId: principal.accountId ?? '',
          },
          update: { revokedAt: null, grantedByAccountId: principal.accountId ?? '' },
        });
      }

      // Append the decision event (append-only trail).
      await tx.screenShareEvent.create({
        data: {
          organizationId: principal.organizationId,
          screenShareStateId: state.id,
          mediaSessionId: session.id,
          meetingId: principal.meetingId,
          eventType: decision === 'GRANT' ? 'REQUEST_GRANTED' : 'REQUEST_DENIED',
          actorType: principal.auditActor.actorType,
          actorAccountId: principal.accountId,
          targetParticipantId: request.targetParticipantId,
          targetResolvedIdentityKey: request.targetResolvedIdentityKey,
          activeShareEventId: request.id,
          correlationId,
        },
      });

      return tx.screenShareEvent.findUniqueOrThrow({ where: { id: request.id } });
    });

    if (decision === 'GRANT') {
      await this.audit.record(
        ScreenShareEvents.requestGranted({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          participantId: request.targetParticipantId ?? '',
          shareEventId: request.id,
          correlationId,
        }),
      );
    } else {
      await this.audit.record(
        ScreenShareEvents.requestDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          participantId: request.targetParticipantId ?? '',
          shareEventId: request.id,
          correlationId,
        }),
      );
    }

    await this.share.publishShareState(principal, meetingId, session);
    return this.toDto(updated);
  }

  /** The requester withdraws their own pending request (FR-012). */
  async cancel(
    sessionToken: string,
    meetingId: string,
    shareEventId: string,
    correlationId: string,
  ): Promise<ShareRequestDto> {
    const principal = await this.share.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const { state, session } = await this.requireState(principal);

    const request = await this.prisma.screenShareEvent.findFirst({
      where: {
        id: shareEventId,
        screenShareStateId: state.id,
        organizationId: principal.organizationId,
        eventType: 'REQUESTED',
      },
    });
    if (request === null) throw notFound();

    // Only the requester (token identity) may cancel their own request.
    if (request.targetResolvedIdentityKey !== principal.resolvedIdentityKey) {
      throw permissionDenied();
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.screenShareEvent.updateMany({
        where: { id: request.id, requestState: 'PENDING' },
        data: { requestState: 'CANCELLED', decidedAt: now },
      });
      if (result.count !== 1) throw requestNotPending();
      await tx.screenShareEvent.create({
        data: {
          organizationId: principal.organizationId,
          screenShareStateId: state.id,
          mediaSessionId: session.id,
          meetingId: principal.meetingId,
          eventType: 'REQUEST_CANCELLED',
          actorType: principal.auditActor.actorType,
          actorAccountId: principal.accountId,
          actorGuestId:
            principal.auditActor.actorType === 'GUEST'
              ? principal.auditActor.actorGuestId
              : null,
          targetParticipantId: request.targetParticipantId,
          targetResolvedIdentityKey: request.targetResolvedIdentityKey,
          activeShareEventId: request.id,
          correlationId,
        },
      });
      return tx.screenShareEvent.findUniqueOrThrow({ where: { id: request.id } });
    });

    await this.audit.record(
      ScreenShareEvents.requestCancelled({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        shareEventId: request.id,
        correlationId,
      }),
    );

    return this.toDto(updated);
  }

  // --- internals ------------------------------------------------------------

  private async requireState(
    principal: SharePrincipal,
  ): Promise<{ state: ScreenShareState; session: MediaSession }> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    const session = await this.share.findSession(principal);
    if (session === null) throw notFound();
    const state = await this.share.ensureState(principal, session);
    return { state, session };
  }

  private async recordPermissionDenied(
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    attemptedAction: string,
    correlationId: string,
  ): Promise<void> {
    await this.audit.record(
      ScreenShareEvents.permissionDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        meetingId: principal.meetingId,
        attemptedAction,
        correlationId,
      }),
    );
    await this.share.appendDenialEvent(
      principal,
      state,
      session,
      'PERMISSION_DENIED',
      { attemptedAction },
      correlationId,
    );
  }

  private toDto(event: ScreenShareEvent): ShareRequestDto {
    return {
      shareEventId: event.id,
      requesterParticipantId: event.targetParticipantId ?? '',
      requestState: (event.requestState ?? 'PENDING') as ShareRequestDto['requestState'],
      requestedAt: event.startedAt.toISOString(),
      ...(event.decidedByAccountId !== null
        ? { decidedByActor: `host:${event.decidedByAccountId}` }
        : {}),
      ...(event.decidedAt !== null ? { decidedAt: event.decidedAt.toISOString() } : {}),
    };
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function alreadyPermitted(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'ALREADY_PERMITTED',
    'You already have permission to share',
  );
}

function sharePending(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'SHARE_REQUEST_PENDING',
    'You already have a pending share request',
  );
}

function requestNotPending(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'SHARE_REQUEST_NOT_PENDING',
    'This request was already decided or cancelled',
  );
}

function permissionDenied(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'SHARE_PERMISSION_DENIED',
    'You are not permitted to perform this action',
  );
}
