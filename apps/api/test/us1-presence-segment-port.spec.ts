/**
 * T027 — US1: driving the 004 media flow (confirmConnected / leave + the reconcile sweeper
 * drop) writes the expected AttendanceSegment rows through PRESENCE_SEGMENT_PORT, and the
 * closed rows are append-only (a direct UPDATE/DELETE of a closed row is rejected by the
 * trigger). FR-002/FR-003 capture + data-model append-only.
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
import { SessionReconcileSweeper } from '../src/media/session-reconcile.sweeper.js';
import {
  attendanceSessionWithHost,
  mediaSessionIdOf,
} from './attendance-helpers.js';

describe('US1 — presence-segment capture through PRESENCE_SEGMENT_PORT (T027)', () => {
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

  it('confirmConnected opens a segment; the sweeper drop closes it (DROPPED)', async () => {
    const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);

    const open = await h.prisma.attendanceSegment.findMany({
      where: { mediaSessionId: sessionId, endedAt: null },
    });
    expect(open.length).toBe(1);

    // Force the participant stale, then run the reconcile sweeper directly (Article X).
    await h.prisma.participantMediaState.updateMany({
      where: { mediaSessionId: sessionId },
      data: { lastSeenAt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    });
    await h.app.get(SessionReconcileSweeper).sweep();

    const closed = await h.prisma.attendanceSegment.findMany({
      where: { mediaSessionId: sessionId, endedAt: { not: null } },
    });
    expect(closed.length).toBe(1);
    expect(closed[0]?.closeReason).toBe('DROPPED');
  });

  it('a closed segment is append-only — a direct UPDATE/DELETE is rejected by the trigger', async () => {
    const { meeting, hostToken } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    // Close the host's segment via a clean leave.
    const { leaveSession } = await import('./attendance-helpers.js');
    await leaveSession(h, hostToken, meeting.id);
    const closed = await h.prisma.attendanceSegment.findFirstOrThrow({
      where: { mediaSessionId: sessionId, endedAt: { not: null } },
    });

    await expect(
      h.prisma.attendanceSegment.update({
        where: { id: closed.id },
        data: { closeReason: 'LEAVE', endedAt: new Date() },
      }),
    ).rejects.toThrow(/append-only|immutable/i);

    await expect(
      h.prisma.attendanceSegment.delete({ where: { id: closed.id } }),
    ).rejects.toThrow(/append-only|DELETE refused/i);
  });
});
