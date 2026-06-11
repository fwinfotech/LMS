/**
 * T052 — US3 CRITICAL PATH (SC-004/SC-005): graceful degradation never silent
 * disconnect; bounded auto-reconnect within the window; audio-first fallback;
 * window-elapse reconciliation. Resilience acts on the connected lifecycle (US1)
 * and the self-state fields (US2). The reconcile sweeper (T076) owns the
 * window-elapse path (FR-013..FR-018).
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
  getRoom,
  mintMediaToken,
  updateSelf,
} from './media-helpers.js';

describe('US3 reconnect + degrade (T052, SC-004/SC-005)', () => {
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

  it('US3-AS1 (do-not-disconnect): a POOR-quality report never transitions the row to DISCONNECTED', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Poor Link',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const res = await updateSelf(h, sessionToken, meeting.id, { qualityLevel: 'POOR' });
    expect(res.status).toBe(200);
    expect((res.body as { qualityLevel: string }).qualityLevel).toBe('POOR');
    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Poor Link' },
    });
    expect(row.connectionState).toBe('CONNECTED'); // never disconnected for bandwidth
  });

  it('US3-AS2/AS3 (audio-first): audioFirst:true sets the state while staying CONNECTED; false restores', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Audio First',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);

    const on = await updateSelf(h, sessionToken, meeting.id, { audioFirst: true });
    expect(on.status).toBe(200);
    let row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Audio First' },
    });
    expect(row.audioFirst).toBe(true);
    expect(row.connectionState).toBe('CONNECTED');

    const off = await updateSelf(h, sessionToken, meeting.id, { audioFirst: false });
    expect(off.status).toBe(200);
    row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Audio First' },
    });
    expect(row.audioFirst).toBe(false);
  });

  it('US3-AS4 (reconnect within window): RECONNECTING then CONNECTED keeps the same row (no new mint, no droppedAt)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Reconnector',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const original = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Reconnector' },
    });

    const reconnecting = await connectSession(h, sessionToken, meeting.id, {
      connectionState: 'RECONNECTING',
    });
    expect((reconnecting.body as { connectionState: string }).connectionState).toBe('RECONNECTING');

    const back = await connectSession(h, sessionToken, meeting.id, {
      connectionState: 'CONNECTED',
    });
    expect((back.body as { connectionState: string }).connectionState).toBe('CONNECTED');

    const after = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Reconnector' },
    });
    expect(after.id).toBe(original.id); // same row, presence preserved
    expect(after.droppedAt).toBeNull();
  });

  it('US3-AS5 (window elapse): a stale CONNECTED row is reconciled to DISCONNECTED + droppedAt by the sweeper', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Stale Drop',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Stale Drop' },
    });
    // Backdate lastSeenAt well beyond MEDIA_RECONNECT_WINDOW_SEC (default 60s).
    await h.prisma.participantMediaState.update({
      where: { id: row.id },
      data: { lastSeenAt: new Date(Date.now() - 3_600_000) },
    });

    const sweeper = h.app.get(SessionReconcileSweeper);
    const count = await sweeper.sweep();
    expect(count).toBeGreaterThanOrEqual(1);

    const after = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(after.connectionState).toBe('DISCONNECTED');
    expect(after.droppedAt).not.toBeNull();
  });

  it('US3-AS6 (quality indicator): the caller sees their own qualityLevel on the roster entry', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Quality View',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    await updateSelf(h, sessionToken, meeting.id, { qualityLevel: 'FAIR' });
    const room = await getRoom(h, sessionToken, meeting.id);
    const me = (room.body['roster'] as { displayName: string; qualityLevel: string }[]).find(
      (r) => r.displayName === 'Quality View',
    );
    expect(me?.qualityLevel).toBe('FAIR');
  });
});
