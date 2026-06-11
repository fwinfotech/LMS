import { HttpStatus, Inject, Injectable, type OnModuleInit } from '@nestjs/common';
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
import type { SpotlightDto } from './dto/screen-share.dto.js';
import {
  ScreenShareService,
  type SharePrincipal,
} from './screen-share.service.js';

/**
 * T048 — host-authoritative presenter spotlight (US4, V1). Mirrors 004's
 * MediaModeService EXACTLY: token verified in-handler and MUST resolve to a host
 * (a non-host attempt → 403 SHARE_SPOTLIGHT_DENIED + recorded
 * screen_share.spotlight_denied, spotlight unchanged); a permitted change is a
 * guarded LAST-WRITE-WINS update of ScreenShareState.spotlight*, recorded with
 * before/after + correlation, and broadcast via the share_state delta. Exposes the
 * auto-spotlight-on-share + resolve-on-share-end hooks registered into the share
 * service (FR-018/FR-020). Raw PrismaClient org-claim scoping (R6).
 */
@Injectable()
export class ScreenShareSpotlightService implements OnModuleInit {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly share: ScreenShareService,
  ) {}

  /** Register the auto-spotlight + resolve-on-end hooks (avoids a DI cycle). */
  onModuleInit(): void {
    this.share.registerSpotlightHooks({
      autoSpotlight: async (principal, state, session, presenter, correlationId) => {
        await this.applySpotlight(
          principal,
          state,
          session,
          presenter.id,
          correlationId,
        );
      },
      resolveOnEnd: async (principal, state, session, endedShare, correlationId) => {
        // FR-020: when the spotlighted presenter's share ends, clear the spotlight.
        void endedShare;
        await this.applySpotlight(principal, state, session, null, correlationId);
      },
    });
  }

  /** Host sets/clears the room spotlight (FR-017/FR-019). */
  async setSpotlight(
    sessionToken: string,
    meetingId: string,
    spotlightParticipantId: string | null,
    correlationId: string,
  ): Promise<SpotlightDto> {
    const principal = await this.share.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    const session = await this.share.findSession(principal);
    if (session === null) throw mediaSessionNotActive();
    const state = await this.share.ensureState(principal, session);

    if (!principal.isHostToken) {
      await this.audit.record(
        ScreenShareEvents.spotlightDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId,
          attemptedParticipantId: spotlightParticipantId,
          correlationId,
        }),
      );
      await this.share.appendDenialEvent(
        principal,
        state,
        session,
        'SPOTLIGHT_DENIED',
        { attemptedParticipantId: spotlightParticipantId },
        correlationId,
      );
      throw spotlightDenied();
    }

    // Validate the target participant is in this room (else 404).
    if (spotlightParticipantId !== null) {
      const participant = await this.prisma.participantMediaState.findFirst({
        where: { id: spotlightParticipantId, mediaSessionId: session.id },
      });
      if (participant === null) throw notFound();
    }

    const previous = state.spotlightParticipantId;
    const changedAt = await this.applySpotlight(
      principal,
      state,
      session,
      spotlightParticipantId,
      correlationId,
    );

    return {
      meetingId,
      spotlightParticipantId,
      previousParticipantId: previous,
      changedByActor: `host:${principal.accountId ?? ''}`,
      changedAt: changedAt.toISOString(),
      correlationId,
    };
  }

  /**
   * The guarded LWW spotlight update + audit + broadcast (shared by the host
   * endpoint and the auto/resolve hooks). Returns the change timestamp.
   */
  private async applySpotlight(
    principal: SharePrincipal,
    state: ScreenShareState,
    session: MediaSession,
    newParticipantId: string | null,
    correlationId: string,
  ): Promise<Date> {
    // Re-read the current spotlight for an accurate before/after under contention.
    const current = await this.prisma.screenShareState.findUniqueOrThrow({
      where: { id: state.id },
    });
    const previous = current.spotlightParticipantId;
    const changedAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      // LWW: a losing concurrent writer converges; we always set our value last.
      await tx.screenShareState.update({
        where: { id: state.id },
        data: {
          spotlightParticipantId: newParticipantId,
          spotlightSetByAccountId: principal.accountId,
          spotlightChangedAt: changedAt,
        },
      });
      await tx.screenShareEvent.create({
        data: {
          organizationId: principal.organizationId,
          screenShareStateId: state.id,
          mediaSessionId: session.id,
          meetingId: principal.meetingId,
          eventType: 'SPOTLIGHT_CHANGED',
          actorType: principal.auditActor.actorType,
          actorAccountId: principal.accountId,
          targetParticipantId: newParticipantId,
          previousValue: { spotlightParticipantId: previous },
          newValue: { spotlightParticipantId: newParticipantId },
          correlationId,
        },
      });
    });

    await this.audit.record(
      ScreenShareEvents.spotlightChanged({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        previousParticipantId: previous,
        newParticipantId,
        correlationId,
      }),
    );

    await this.share.publishShareState(principal, principal.meetingId, session);
    return changedAt;
  }
}

/** Imported for the hook signature parity (unused symbol guard). */
export type { ScreenShareEvent };

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function spotlightDenied(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'SHARE_SPOTLIGHT_DENIED',
    'Setting the room spotlight is a host-only control',
  );
}

function mediaSessionNotActive(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'MEDIA_SESSION_NOT_ACTIVE',
    'The room is not live',
  );
}
