import { Inject, Injectable } from '@nestjs/common';
import type {
  AttendanceSegment,
  BreakoutEvent,
  LobbyArrival,
  MediaSession,
  PrismaClient,
} from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import { type PresenceInterval, summarizePresence } from './presence-intervals.js';

/**
 * T020 — the segment-sum derivation engine (US1; data-model.md "Derivation algorithm").
 * For a MediaSession, for each distinct resolvedIdentityKey seen across AttendanceSegment
 * (MAIN-room), BreakoutEvent (007 breakout intervals), and LobbyArrival (003
 * admitted-but-never-connected → no-show), it builds the participant's present intervals
 * and reduces them to the union-normalized segment-sum summary. Reads only the raw global
 * PRISMA; pure interval math lives in presence-intervals.ts for unit-testability.
 *
 * The credited total is the union of present time (main-room + breakout), the offline gap
 * between a drop and a reconnect EXCLUDED — never the wall-clock first-join→last-leave span.
 */
export interface DerivedAttendance {
  resolvedIdentityKey: string;
  accountId: string | null;
  guestIdentityId: string | null;
  displayName: string;
  creditedDurationSec: number;
  breakoutDurationSec: number;
  firstJoinAt: Date | null;
  lastLeaveAt: Date | null;
  segmentCount: number;
}

/** A breakout placement-into event opens an interval; a departure/return closes it. */
const BREAKOUT_OPEN_TYPES = new Set<string>(['ASSIGNED', 'MOVED', 'OBSERVER_JOINED']);
const BREAKOUT_CLOSE_TYPES = new Set<string>(['MOVED', 'OBSERVER_LEFT']);

@Injectable()
export class AttendanceDerivationService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Derive every participant's segment-sum summary for a session. */
  async deriveSession(session: MediaSession): Promise<DerivedAttendance[]> {
    const boundMs = (session.endedAt ?? new Date()).getTime();

    const [segments, breakoutEvents, arrivals] = await Promise.all([
      this.prisma.attendanceSegment.findMany({
        where: { mediaSessionId: session.id },
        orderBy: { startedAt: 'asc' },
      }),
      this.prisma.breakoutEvent.findMany({
        where: { mediaSessionId: session.id },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.lobbyArrival.findMany({
        where: { meetingId: session.meetingId, organizationId: session.organizationId },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    // Collect the identity attribution (key → display name + id columns) from every source.
    const identities = new Map<
      string,
      { accountId: string | null; guestIdentityId: string | null; displayName: string }
    >();
    const remember = (
      key: string,
      accountId: string | null,
      guestIdentityId: string | null,
      displayName: string | null,
    ): void => {
      const existing = identities.get(key);
      if (existing === undefined) {
        identities.set(key, {
          accountId,
          guestIdentityId,
          displayName: displayName ?? key,
        });
      } else if (
        (existing.displayName === key || existing.displayName.length === 0) &&
        displayName !== null &&
        displayName.length > 0
      ) {
        existing.displayName = displayName;
      }
    };

    const segByKey = new Map<string, AttendanceSegment[]>();
    for (const seg of segments) {
      remember(seg.resolvedIdentityKey, seg.accountId, seg.guestIdentityId, null);
      const list = segByKey.get(seg.resolvedIdentityKey) ?? [];
      list.push(seg);
      segByKey.set(seg.resolvedIdentityKey, list);
    }
    for (const a of arrivals) {
      remember(a.resolvedIdentityKey, a.accountId, a.guestIdentityId, a.claimedDisplayName);
    }
    for (const e of breakoutEvents) {
      if (e.targetResolvedIdentityKey !== null) {
        remember(e.targetResolvedIdentityKey, e.actorAccountId, e.actorGuestId, null);
      }
    }

    const breakoutByKey = this.deriveBreakoutIntervals(breakoutEvents, boundMs);
    for (const key of breakoutByKey.keys()) remember(key, null, null, null);

    const out: DerivedAttendance[] = [];
    for (const [key, attribution] of identities) {
      const intervals: PresenceInterval[] = [];

      // MAIN-room segments (open ones bounded by session end / now).
      for (const seg of segByKey.get(key) ?? []) {
        const startMs = seg.startedAt.getTime();
        const endMs = (seg.endedAt ?? new Date(boundMs)).getTime();
        intervals.push({ startMs, endMs, kind: 'MAIN' });
      }

      // BREAKOUT intervals (derived from the append-only BreakoutEvent log).
      for (const iv of breakoutByKey.get(key) ?? []) {
        intervals.push({ startMs: iv.startMs, endMs: iv.endMs, kind: 'BREAKOUT' });
      }

      const summary = summarizePresence(intervals);
      out.push({
        resolvedIdentityKey: key,
        accountId: attribution.accountId,
        guestIdentityId: attribution.guestIdentityId,
        displayName: attribution.displayName,
        creditedDurationSec: summary.creditedDurationSec,
        breakoutDurationSec: summary.breakoutDurationSec,
        firstJoinAt: summary.firstJoinMs !== null ? new Date(summary.firstJoinMs) : null,
        lastLeaveAt: summary.lastLeaveMs !== null ? new Date(summary.lastLeaveMs) : null,
        segmentCount: summary.segmentCount,
      });
    }

    return out;
  }

  /**
   * Build each identity's breakout intervals from the append-only BreakoutEvent log.
   * Per-participant placement INTO a room (ASSIGNED / MOVED-in / OBSERVER_JOINED — each
   * carrying targetResolvedIdentityKey + a non-null targetRoomId) OPENS an interval;
   * the matching per-participant departure (MOVED-out / OBSERVER_LEFT) CLOSES it. Two
   * session-level fan-out events have NO targetResolvedIdentityKey: RETURNED_ALL closes
   * the open interval for EVERY identity then in a breakout; AUTO_ASSIGNED is only a
   * summary (its per-participant placements arrive as the accompanying ASSIGNED/MOVED), so
   * it is NOT consumed (consuming it would double-count). An open interval at the end is
   * bounded by the session end / now.
   */
  private deriveBreakoutIntervals(
    events: readonly BreakoutEvent[],
    boundMs: number,
  ): Map<string, { startMs: number; endMs: number }[]> {
    const result = new Map<string, { startMs: number; endMs: number }[]>();
    const openAt = new Map<string, number>(); // identityKey → open interval start (ms)

    const closeFor = (key: string, endMs: number): void => {
      const start = openAt.get(key);
      if (start === undefined) return;
      if (endMs > start) {
        const list = result.get(key) ?? [];
        list.push({ startMs: start, endMs });
        result.set(key, list);
      }
      openAt.delete(key);
    };

    for (const e of events) {
      const at = e.createdAt.getTime();
      if (e.eventType === 'RETURNED_ALL' || e.eventType === 'CLOSED') {
        // Session-level fan-out (no target key): close every currently-open interval.
        for (const key of [...openAt.keys()]) closeFor(key, at);
        continue;
      }
      if (e.eventType === 'AUTO_ASSIGNED') {
        // Summary only — the per-participant placements arrive as ASSIGNED/MOVED.
        continue;
      }
      const key = e.targetResolvedIdentityKey;
      if (key === null) continue;

      const intoRoom = e.targetRoomId !== null;
      const opens = BREAKOUT_OPEN_TYPES.has(e.eventType) && intoRoom;
      const closes = BREAKOUT_CLOSE_TYPES.has(e.eventType);

      if (closes) {
        // A MOVED/OBSERVER_LEFT first closes the prior interval; a MOVED INTO another
        // breakout (targetRoomId non-null) then re-opens at the same instant.
        closeFor(key, at);
      }
      if (opens) {
        if (!openAt.has(key)) openAt.set(key, at);
      }
    }

    // Bound any still-open interval by the session end / now.
    for (const key of [...openAt.keys()]) closeFor(key, boundMs);
    return result;
  }
}

/** Re-export for the service that consumes lobby/segment rows (kept narrow). */
export type { AttendanceSegment, LobbyArrival };
