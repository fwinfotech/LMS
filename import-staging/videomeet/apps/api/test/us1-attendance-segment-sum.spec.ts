/**
 * T024/T025/T026/T027 — US1: accurate per-participant attendance derived from presence,
 * summed across reconnects + breakouts (SC-001/SC-002/SC-005). Drives the REAL 004 flow so
 * the PRESENCE_SEGMENT_PORT fills the AttendanceSegment ledger, plus precise seeded segments
 * for the reconnect+breakout invariant.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  RecordingSessionRealtimeAdapter,
  RecordingMediaServerAdapter,
} from './media-helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { AttendanceDerivationService } from '../src/attendance/attendance-derivation.service.js';
import {
  attendanceSessionWithHost,
  addConnectedParticipant,
  mediaSessionIdOf,
  seedSegment,
  seedBreakoutSession,
  seedBreakoutEvent,
  endMediaSession,
  leaveSession,
  participantSession,
  beginArrival,
} from './attendance-helpers.js';

describe('US1 — segment-sum attendance derived from presence (SC-001/002/005)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useClass: RecordingSessionRealtimeAdapter },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the 004 presence flow fills the AttendanceSegment ledger (real capture)', async () => {
    const { meeting, hostToken } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    // confirmConnected opened a segment for the host.
    const open = await h.prisma.attendanceSegment.findMany({
      where: { mediaSessionId: sessionId, endedAt: null },
    });
    expect(open.length).toBe(1);
    // A clean leave closes it (LEAVE).
    await leaveSession(h, hostToken, meeting.id);
    const closed = await h.prisma.attendanceSegment.findMany({
      where: { mediaSessionId: sessionId, endedAt: { not: null } },
    });
    expect(closed.length).toBe(1);
    expect(closed[0]?.closeReason).toBe('LEAVE');
  });

  it('SC-002: reconnect + breakout → ONE record, segment-sum excludes the gap (not wall-clock)', async () => {
    const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    // A synthetic participant identity whose exact presence pattern we seed directly (the
    // ledger is append-only, so we never delete — we control the rows from creation).
    const key = 'acct:asha-reconnect';
    const participantId = 'asha-reconnect';

    const base = new Date('2026-06-13T10:00:00.000Z');
    const min = (m: number): Date => new Date(base.getTime() + m * 60_000);

    // Present 0–10, DROPPED 10–20 (gap), reconnect present 20–30.
    await seedSegment(h, {
      organizationId: org.orgId,
      mediaSessionId: sessionId,
      meetingId: meeting.id,
      resolvedIdentityKey: key,
      startedAt: min(0),
      endedAt: min(10),
      closeReason: 'DROPPED',
    });
    await seedSegment(h, {
      organizationId: org.orgId,
      mediaSessionId: sessionId,
      meetingId: meeting.id,
      resolvedIdentityKey: key,
      startedAt: min(20),
      endedAt: min(30),
      closeReason: 'LEAVE',
    });

    // A breakout 30–40, closed by a session-level RETURNED_ALL (no target key).
    const breakoutSessionId = await seedBreakoutSession(h, {
      organizationId: org.orgId,
      mediaSessionId: sessionId,
      meetingId: meeting.id,
    });
    await seedBreakoutEvent(h, {
      organizationId: org.orgId,
      mediaSessionId: sessionId,
      meetingId: meeting.id,
      breakoutSessionId,
      eventType: 'ASSIGNED',
      targetResolvedIdentityKey: key,
      targetRoomId: 'room-1',
      createdAt: min(30),
    });
    // A session-level AUTO_ASSIGNED summary must NOT be double-counted.
    await seedBreakoutEvent(h, {
      organizationId: org.orgId,
      mediaSessionId: sessionId,
      meetingId: meeting.id,
      breakoutSessionId,
      eventType: 'AUTO_ASSIGNED',
      createdAt: min(30),
      newValue: { placements: [{ participantId, roomId: 'room-1' }] },
    });
    await seedBreakoutEvent(h, {
      organizationId: org.orgId,
      mediaSessionId: sessionId,
      meetingId: meeting.id,
      breakoutSessionId,
      eventType: 'RETURNED_ALL',
      createdAt: min(40),
    });

    await endMediaSession(h, sessionId, min(45));

    const derivation = h.app.get(AttendanceDerivationService);
    const session = await h.prisma.mediaSession.findUniqueOrThrow({ where: { id: sessionId } });
    const derived = (await derivation.deriveSession(session)).filter(
      (d) => d.resolvedIdentityKey === key,
    );

    expect(derived).toHaveLength(1);
    const record = derived[0]!;
    // 10m (main) + 10m (main) + 10m (breakout) = 30m; the 10m offline gap is excluded.
    expect(record.creditedDurationSec).toBe(30 * 60);
    expect(record.breakoutDurationSec).toBe(10 * 60);
    // Wall-clock first-join (0) → last-leave (40) = 40m would over-count.
    const wallClockSec =
      (record.lastLeaveAt!.getTime() - record.firstJoinAt!.getTime()) / 1000;
    expect(record.creditedDurationSec).toBeLessThan(wallClockSec);
    expect(wallClockSec).toBe(40 * 60);
  });

  it('SC-001: re-deriving the same session yields the identical record set (reconciles)', async () => {
    const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    await addConnectedParticipant(h, meeting, 'Asha Idem');
    await endMediaSession(h, sessionId, new Date());
    const session = await h.prisma.mediaSession.findUniqueOrThrow({ where: { id: sessionId } });

    const derivation = h.app.get(AttendanceDerivationService);
    const first = await derivation.deriveSession(session);
    const second = await derivation.deriveSession(session);

    const norm = (rows: typeof first) =>
      rows
        .map((r) => `${r.resolvedIdentityKey}:${r.creditedDurationSec}:${r.segmentCount}`)
        .sort();
    expect(norm(second)).toEqual(norm(first));
  });

  it('SC-005: admitted-but-never-connected (a guest) → zero-duration ABSENT, distinct from short', async () => {
    const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);

    // A guest who arrived through the REAL 003 flow (ADMITTED on the OPEN meeting) but
    // never minted/connected — a no-show. participantSession + beginArrival admits without
    // touching media.
    const guestToken = await participantSession(h, meeting, 'No Show Guest');
    const arrival = await beginArrival(h, guestToken);
    expect(arrival.status).toBe(201);
    const arrivalRow = await h.prisma.lobbyArrival.findFirstOrThrow({
      where: { meetingId: meeting.id, claimedDisplayName: 'No Show Guest' },
    });
    expect(arrivalRow.state).toBe('ADMITTED');

    await endMediaSession(h, sessionId, new Date());
    const session = await h.prisma.mediaSession.findUniqueOrThrow({ where: { id: sessionId } });

    const derivation = h.app.get(AttendanceDerivationService);
    const derived = await derivation.deriveSession(session);
    const noShow = derived.find(
      (d) => d.resolvedIdentityKey === arrivalRow.resolvedIdentityKey,
    );
    expect(noShow).toBeDefined();
    expect(noShow?.creditedDurationSec).toBe(0);
    expect(noShow?.guestIdentityId).toBe(arrivalRow.guestIdentityId);
  });
});
