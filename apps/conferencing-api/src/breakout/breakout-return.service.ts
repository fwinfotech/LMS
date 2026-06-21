import { Inject, Injectable } from '@nestjs/common';
import type { BreakoutSession, MediaSession, PrismaClient } from '@repo/conferencing-db';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { BreakoutEvents } from '../audit/breakout-events.js';
import type { MediaActor } from '../audit/media-events.js';
import { PRISMA } from '../database/database.module.js';
import { SESSION_REALTIME_PORT, type SessionRealtimePort } from '../media/session-realtime.port.js';
import { toBreakoutReturnedPayload } from './breakout.mappers.js';
import type { BreakoutPrincipal } from './breakout.service.js';
import { BreakoutService, notFound } from './breakout.service.js';
import type { ReturnAllResultDto } from './dto/breakout.dto.js';

export type ReturnReason = 'host_return_all' | 'timer_expired' | 'parent_ended';

/**
 * T041 — the SHARED return-all primitive (US3) reused by the manual close, the US4
 * observer-leave path (indirectly via move), and the US6 timer sweeper. The guarded
 * `updateMany(where:{ id, status:'OPEN' }, data:{ status:'CLOSED' })` is EXACTLY-ONCE
 * (a duplicate/overlapping/missed-then-recovered call affects 0 rows → no-op, FR-006/
 * Article XII). In the winning transaction it flips EVERY membership to roomId:null
 * (back in the main room — re-credential on the next GET …/me) and CLOSES every room
 * — NO stranded (membership truth is server-side; the rows are flipped regardless of
 * whether any main-room re-credential mint completes — FR-007/SC-006). Raw
 * PrismaClient org-claim scoping.
 */
@Injectable()
export class BreakoutReturnService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly base: BreakoutService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
  ) {}

  /** Host manual return-all: requireHost, idempotent no-op if none/closed, returnAll. */
  async closeForManualReturn(input: {
    sessionToken: string;
    meetingId: string;
    correlationId: string;
  }): Promise<ReturnAllResultDto> {
    const principal = await this.base.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.base.requireHost(principal, {
      attemptedAction: 'return_all',
      targetType: 'Meeting',
      targetId: principal.meetingId,
      correlationId: input.correlationId,
    });
    const session = await this.base.findSession(principal);
    if (session === null) throw notFound();
    const breakout = await this.prisma.breakoutSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        mediaSessionId: session.id,
      },
      orderBy: { openedAt: 'desc' },
    });
    if (breakout === null) throw notFound();

    const outcome = await this.returnAll({
      session: breakout,
      mediaSession: session,
      actor: principal.auditActor,
      meetingId: principal.meetingId,
      organizationId: principal.organizationId,
      reason: 'host_return_all',
      correlationId: input.correlationId,
    });

    return {
      meetingId: principal.meetingId,
      breakoutSessionId: breakout.id,
      status: 'CLOSED',
      closedAt: outcome.closedAt.toISOString(),
      returnedCount: outcome.returnedCount,
    };
  }

  /**
   * The shared return-all transaction. Guarded OPEN→CLOSED (exactly-once); on the
   * winning run flips every membership → roomId:null + closes every room + records
   * RETURNED_ALL + CLOSED + publishes a breakoutReturned delta. A losing run (already
   * closed) is an idempotent no-op (returnedCount 0, the prior closedAt).
   */
  async returnAll(input: {
    session: BreakoutSession;
    mediaSession: MediaSession;
    actor: MediaActor;
    meetingId: string;
    organizationId: string;
    reason: ReturnReason;
    correlationId: string;
  }): Promise<{ closedAt: Date; returnedCount: number; changed: boolean }> {
    const now = new Date();
    const { session, organizationId } = input;

    const result = await this.prisma.$transaction(async (tx) => {
      // Guarded close — exactly-once (Article XII).
      const closed = await tx.breakoutSession.updateMany({
        where: { id: session.id, organizationId, status: 'OPEN' },
        data: { status: 'CLOSED', closedAt: now, closedReason: input.reason },
      });
      if (closed.count !== 1) {
        // Lost the race / already closed — idempotent no-op.
        const existing = await tx.breakoutSession.findUnique({
          where: { id: session.id },
          select: { closedAt: true },
        });
        return { changed: false, returnedCount: 0, closedAt: existing?.closedAt ?? now };
      }
      // Flip every active membership back to the MAIN room (roomId null). The rows
      // are the truth — written regardless of any media re-credential outcome.
      const returned = await tx.breakoutMembership.updateMany({
        where: { organizationId, breakoutSessionId: session.id, leftAt: null },
        data: { roomId: null, assignedByAccountId: 'system', assignedAt: now },
      });
      // Close every room.
      await tx.breakoutRoom.updateMany({
        where: { organizationId, breakoutSessionId: session.id, status: 'OPEN' },
        data: { status: 'CLOSED', closedAt: now },
      });
      return { changed: true, returnedCount: returned.count, closedAt: now };
    });

    if (!result.changed) {
      return { closedAt: result.closedAt, returnedCount: 0, changed: false };
    }

    // The identity keys of the members who were returned (for the per-identity delta).
    const returnedKeys = await this.prisma.breakoutMembership.findMany({
      where: { organizationId, breakoutSessionId: session.id, leftAt: null },
      select: { resolvedIdentityKey: true },
    });
    const principal = this.actorPrincipal(input);

    await this.audit.record(
      BreakoutEvents.returnedAll({
        organizationId,
        actor: input.actor,
        breakoutSessionId: session.id,
        reason: input.reason,
        returnedCount: result.returnedCount,
        correlationId: input.correlationId,
      }),
    );
    await this.base.appendEvent({
      principal,
      breakoutSessionId: session.id,
      mediaSessionId: input.mediaSession.id,
      eventType: 'RETURNED_ALL',
      correlationId: input.correlationId,
      newValue: { reason: input.reason, returnedCount: result.returnedCount },
    });
    await this.audit.record(
      BreakoutEvents.closed({
        organizationId,
        actor: input.actor,
        breakoutSessionId: session.id,
        reason: input.reason,
        correlationId: input.correlationId,
      }),
    );
    await this.base.appendEvent({
      principal,
      breakoutSessionId: session.id,
      mediaSessionId: input.mediaSession.id,
      eventType: 'CLOSED',
      correlationId: input.correlationId,
      newValue: { reason: input.reason },
    });

    // Whole-room layout flip + the returned members' identity rooms.
    this.realtime.breakoutReturned(
      input.meetingId,
      null,
      toBreakoutReturnedPayload({
        meetingId: input.meetingId,
        breakoutSessionId: session.id,
        reason: input.reason,
      }),
    );
    if (returnedKeys.length > 0) {
      this.realtime.breakoutReturned(
        input.meetingId,
        returnedKeys.map((k) => k.resolvedIdentityKey),
        toBreakoutReturnedPayload({
          meetingId: input.meetingId,
          breakoutSessionId: session.id,
          reason: input.reason,
        }),
      );
    }

    return { closedAt: result.closedAt, returnedCount: result.returnedCount, changed: true };
  }

  /** Build a minimal principal for appendEvent (actor + org/meeting context). */
  private actorPrincipal(input: {
    actor: MediaActor;
    meetingId: string;
    organizationId: string;
  }): BreakoutPrincipal {
    const actor = input.actor;
    return {
      organizationId: input.organizationId,
      meetingId: input.meetingId,
      occurrenceId: null,
      resolvedIdentityKey:
        actor.actorType === 'ACCOUNT'
          ? `acct:${actor.actorAccountId}`
          : actor.actorType === 'GUEST'
            ? `guest:${actor.actorGuestId}`
            : 'system',
      accountId: actor.actorType === 'ACCOUNT' ? actor.actorAccountId : null,
      guestIdentityId: actor.actorType === 'GUEST' ? actor.actorGuestId : null,
      claimedDisplayName: 'System',
      isHostToken: actor.actorType === 'ACCOUNT',
      auditActor: actor,
    };
  }
}
