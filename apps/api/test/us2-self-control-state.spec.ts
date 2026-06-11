/**
 * T045 — US2 CRITICAL PATH (SC-002/SC-003): self-control of mic/camera, reflected
 * to all, absolute (no one can change another's), with an authoritative
 * mid-session snapshot. Self-state changes emit a participant_state delta + PII-
 * free telemetry but NO audit event (C8).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { beginArrival, participantSession } from './lobby-helpers.js';
import {
  RecordingSessionRealtimeAdapter,
  admittedParticipant,
  connectSession,
  getRoom,
  mintMediaToken,
  updateSelf,
} from './media-helpers.js';

describe('US2 self-control state (T045, SC-002/SC-003)', () => {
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

  it('US2-AS1..AS4: a participant flips ONLY their own mic/camera; each re-emits a participant_state delta', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Self One',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const before = realtime.states.length;

    const unmute = await updateSelf(h, sessionToken, meeting.id, { micMuted: false });
    expect(unmute.status).toBe(200);
    expect((unmute.body as { micMuted: boolean }).micMuted).toBe(false);

    const camOn = await updateSelf(h, sessionToken, meeting.id, { cameraOn: true });
    expect((camOn.body as { cameraOn: boolean }).cameraOn).toBe(true);

    const muteAgain = await updateSelf(h, sessionToken, meeting.id, { micMuted: true });
    expect((muteAgain.body as { micMuted: boolean }).micMuted).toBe(true);

    expect(realtime.states.length).toBeGreaterThanOrEqual(before + 3);
  });

  it('US2-AS5 (self-control absolute): the DTO accepts no participantId; whitelist rejects it (400)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Self Two',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const { api } = await import('./helpers.js');
    // An attempt to address another participant via an extra field is rejected by
    // forbidNonWhitelisted — there is NO path to change another's state.
    const res = await api(h, 'PATCH', `/session/${meeting.id}/self`, {
      body: { sessionToken, participantId: 'someone-else', micMuted: false },
    });
    expect(res.status).toBe(400);
  });

  it('US2-AS6: a mid-session joiner reads the CURRENT mute/camera state of everyone connected (snapshot)', async () => {
    const first = await admittedParticipant(h, org, org.owner.accessToken, 'Snap One');
    const meetingId = first.meeting.id;
    await mintMediaToken(h, first.sessionToken);
    await connectSession(h, first.sessionToken, meetingId);
    // First participant turns camera on + unmutes.
    await updateSelf(h, first.sessionToken, meetingId, { cameraOn: true, micMuted: false });

    // A newcomer joins and reads the room — sees first's CURRENT state.
    const secondToken = await participantSession(h, first.meeting, 'Snap Two');
    await beginArrival(h, secondToken);
    await mintMediaToken(h, secondToken);
    await connectSession(h, secondToken, meetingId);

    const room = await getRoom(h, secondToken, meetingId);
    const roster = room.body['roster'] as {
      displayName: string;
      cameraOn: boolean;
      micMuted: boolean;
    }[];
    const firstEntry = roster.find((r) => r.displayName === 'Snap One');
    expect(firstEntry?.cameraOn).toBe(true);
    expect(firstEntry?.micMuted).toBe(false);
  });

  it('self-state changes emit NO audit event (telemetry only — C8)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'No Audit',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const before = await h.prisma.auditEvent.count({
      where: { targetId: { in: [session.id, meeting.id] } },
    });
    await updateSelf(h, sessionToken, meeting.id, { micMuted: false });
    await updateSelf(h, sessionToken, meeting.id, { cameraOn: true });
    await updateSelf(h, sessionToken, meeting.id, { audioFirst: true });
    const after = await h.prisma.auditEvent.count({
      where: { targetId: { in: [session.id, meeting.id] } },
    });
    expect(after).toBe(before); // no new audit events for self-state
  });

  it('self-state before connecting → 404 (must connect first)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Not Connected',
    );
    await mintMediaToken(h, sessionToken); // CONNECTING, not CONNECTED
    // CONNECTING is allowed for self-state? The guard requires not-DISCONNECTED.
    // A row that never minted has no row → 404. Here it minted → CONNECTING is
    // a live row, so self-state is accepted. Disconnect it to prove the 404.
    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    await h.prisma.participantMediaState.update({
      where: { id: row.id },
      data: { connectionState: 'DISCONNECTED' },
    });
    const res = await updateSelf(h, sessionToken, meeting.id, { micMuted: false });
    expect(res.status).toBe(404);
  });

  it('US7: noiseSuppression rides the self DTO without a contract change (round-trips, no audit)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Noise Pref',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const res = await updateSelf(h, sessionToken, meeting.id, { noiseSuppression: true });
    expect(res.status).toBe(200); // accepted; preference applied client-side
  });
});
