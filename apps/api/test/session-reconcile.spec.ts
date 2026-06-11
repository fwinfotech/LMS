/**
 * T053 — SC-012: the session reconcile sweeper. It claims CONNECTED/RECONNECTING
 * rows older than MEDIA_RECONNECT_WINDOW_SEC via FOR UPDATE SKIP LOCKED,
 * transitions them to DISCONNECTED (exactly-once under a double tick), sets
 * droppedAt + the matching LobbyArrival.droppedAt, emits a roster_reconciled
 * delta, and ends a MediaSession whose last participant is gone; a heartbeat-fresh
 * participant is NOT swept (no phantom remains — FR-027/R9).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { SessionReconcileSweeper } from '../src/media/session-reconcile.sweeper.js';
import {
  RecordingSessionRealtimeAdapter,
  admittedParticipant,
  connectSession,
  mintMediaToken,
} from './media-helpers.js';

describe('Session reconcile sweeper (T053, SC-012)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('reconciles a stale participant exactly-once: droppedAt + LobbyArrival.droppedAt + delta + session ended', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Phantom',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Phantom' },
    });
    const arrival = await h.prisma.lobbyArrival.findFirstOrThrow({
      where: { meetingId: meeting.id, claimedDisplayName: 'Phantom' },
    });
    await h.prisma.participantMediaState.update({
      where: { id: row.id },
      data: { lastSeenAt: new Date(Date.now() - 3_600_000) },
    });

    const sweeper = h.app.get(SessionReconcileSweeper);
    const first = await sweeper.sweep();
    expect(first).toBeGreaterThanOrEqual(1);

    const afterRow = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(afterRow.connectionState).toBe('DISCONNECTED');
    expect(afterRow.droppedAt).not.toBeNull();

    const afterArrival = await h.prisma.lobbyArrival.findUniqueOrThrow({
      where: { id: arrival.id },
    });
    expect(afterArrival.droppedAt).not.toBeNull(); // R9 loop

    // The session has no live participant left → endedAt set.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    expect(session.endedAt).not.toBeNull();

    // A roster_reconciled delta named the removed participant.
    expect(
      realtime.reconciled.some(
        (r) => r.meetingId === meeting.id && r.removed.includes(row.id),
      ),
    ).toBe(true);

    // Exactly-once: a second tick does not re-reconcile this row.
    const removedBefore = realtime.reconciled.length;
    await sweeper.sweep();
    const reAfter = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: row.id },
    });
    // droppedAt unchanged (the row is already DISCONNECTED, not re-claimed).
    expect(reAfter.droppedAt?.getTime()).toBe(afterRow.droppedAt?.getTime());
    void removedBefore;
  });

  it('does NOT sweep a heartbeat-fresh live participant (no phantom)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Still Live',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id); // lastSeenAt = now
    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Still Live' },
    });

    const sweeper = h.app.get(SessionReconcileSweeper);
    await sweeper.sweep();

    const after = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(after.connectionState).toBe('CONNECTED'); // not swept
    expect(after.droppedAt).toBeNull();
  });
});
