import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/database';
import { Prisma } from '@repo/database';
import { Logger } from 'nestjs-pino';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import {
  RECORDING_RESOLVE_PORT,
  type RecordingResolvePort,
} from './recording-resolve.port.js';
import {
  PRESENCE_SEGMENT_PORT,
  type PresenceSegmentPort,
} from './presence-segment.port.js';
import { ScreenShareService } from './screen-share.service.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';

/**
 * T076 — the server-authoritative reconnect-window + phantom-roster + droppedAt
 * reconcile job (R9, Article X, FR-027/SC-012). Every minute: claim
 * CONNECTED/RECONNECTING ParticipantMediaState rows whose `lastSeenAt` is older
 * than `MEDIA_RECONNECT_WINDOW_SEC` with FOR UPDATE SKIP LOCKED, transition each
 * to DISCONNECTED via a GUARDED updateMany (exactly-once under a double tick),
 * set `droppedAt` + the matching `LobbyArrival.droppedAt` (R9 — feeds 003's
 * re-admission fast-path), emit a `roster_reconciled` delta, and end a
 * MediaSession whose last participant is gone (`endedAt`). Logs a per-run
 * heartbeat so a missed tick is detectable.
 */
@Injectable()
export class SessionReconcileSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    @Inject(RECORDING_RESOLVE_PORT)
    private readonly recordingResolve: RecordingResolvePort,
    @Inject(PRESENCE_SEGMENT_PORT)
    private readonly presenceSegments: PresenceSegmentPort,
    private readonly screenShare: ScreenShareService,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<number> {
    const ranAt = new Date();
    const cutoff = new Date(
      ranAt.getTime() - this.env.mediaReconnectWindowSec * 1000,
    );

    const reconciled = await this.prisma.$transaction(async (tx) => {
      const stale = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "ParticipantMediaState"
          WHERE "connectionState" IN ('CONNECTED', 'RECONNECTING')
            AND "lastSeenAt" < ${cutoff}
          FOR UPDATE SKIP LOCKED`,
      );
      const dropped: {
        id: string;
        meetingId: string;
        mediaSessionId: string;
        resolvedIdentityKey: string;
      }[] = [];
      for (const { id } of stale) {
        const row = await tx.participantMediaState.findUnique({
          where: { id },
          include: { mediaSession: { select: { meetingId: true } } },
        });
        if (row === null) continue;
        const result = await tx.participantMediaState.updateMany({
          where: {
            id,
            connectionState: { in: ['CONNECTED', 'RECONNECTING'] },
          },
          data: { connectionState: 'DISCONNECTED', droppedAt: ranAt },
        });
        if (result.count !== 1) continue; // someone else handled it
        if (row.lobbyArrivalId !== null) {
          await tx.lobbyArrival.updateMany({
            where: { id: row.lobbyArrivalId, droppedAt: null, state: 'ADMITTED' },
            data: { droppedAt: ranAt },
          });
        }
        dropped.push({
          id: row.id,
          meetingId: row.mediaSession.meetingId,
          mediaSessionId: row.mediaSessionId,
          resolvedIdentityKey: row.resolvedIdentityKey,
        });
      }
      return dropped;
    });

    // Feature 013 — close each dropped participant's open present interval (the
    // segment-sum ledger; DROPPED close reason). No-op when no open segment exists.
    // Done AFTER the reconcile transaction commits so the close reflects a real drop.
    for (const d of reconciled) {
      await this.presenceSegments.closeSegment({
        mediaSessionId: d.mediaSessionId,
        resolvedIdentityKey: d.resolvedIdentityKey,
        endedAt: ranAt,
        closeReason: 'DROPPED',
      });
    }

    // Group removals per meeting for the roster_reconciled delta, then end any
    // session whose last live participant is now gone.
    const byMeeting = new Map<string, string[]>();
    const touchedSessions = new Set<string>();
    for (const d of reconciled) {
      const list = byMeeting.get(d.meetingId) ?? [];
      list.push(d.id);
      byMeeting.set(d.meetingId, list);
      touchedSessions.add(d.mediaSessionId);
    }
    for (const [meetingId, removed] of byMeeting) {
      this.realtime.rosterReconciled(meetingId, removed);
    }
    // Feature 005 (FR-026/SC-011): if a dropped participant was the presenter of an
    // active share, end the share so no phantom share lingers (idempotent, recorded).
    for (const d of reconciled) {
      await this.screenShare.endShareForDisconnectedPresenter(d.mediaSessionId, d.id);
    }
    for (const mediaSessionId of touchedSessions) {
      await this.endIfEmpty(mediaSessionId, ranAt);
    }

    this.logger.log(
      {
        sweeper: 'session-reconcile',
        ranAt: ranAt.toISOString(),
        participantsReconciled: reconciled.length,
      },
      'sweeper heartbeat',
    );
    return reconciled.length;
  }

  /** End a session whose last CONNECTED/RECONNECTING/CONNECTING participant is gone. */
  private async endIfEmpty(mediaSessionId: string, at: Date): Promise<void> {
    const live = await this.prisma.participantMediaState.count({
      where: {
        mediaSessionId,
        connectionState: { in: ['CONNECTING', 'CONNECTED', 'RECONNECTING'] },
      },
    });
    if (live > 0) return;
    const ended = await this.prisma.mediaSession.updateMany({
      where: { id: mediaSessionId, endedAt: null },
      data: { endedAt: at },
    });
    // Feature 008 (T060): if we just ended the session, resolve any active recording
    // server-authoritatively (finalize/stop, clear the indicator, backfill retention).
    // The port is a no-op when no recording is active / the feature is absent.
    if (ended.count === 1) {
      await this.recordingResolve.resolveOnSessionEnd({
        mediaSessionId,
        reason: 'SESSION_ENDED',
      });
    }
  }
}
