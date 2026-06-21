/**
 * T032 — US1 (SC-001/SC-014): an admitted participant mints a token, confirms
 * connect (→ CONNECTED), reads the room and sees themselves + others in the
 * roster; a no-mic participant connects listen-only (shown without forcing
 * audio); camera-off default reflected. The media plane is mocked — bidirectional
 * presence is asserted at the control plane (FR-001/FR-002/FR-026).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { beginArrival, participantSession } from './lobby-helpers.js';
import {
  admittedParticipant,
  connectSession,
  getRoom,
  mintMediaToken,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('US1 media join (T032, SC-001/SC-014)', () => {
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

  it('US1-AS3: mint → connect → room shows the caller CONNECTED; a 2nd participant appears after they join', async () => {
    const first = await admittedParticipant(h, org, org.owner.accessToken, 'Client One');
    const meetingId = first.meeting.id;
    await mintMediaToken(h, first.sessionToken);
    const connect = await connectSession(h, first.sessionToken, meetingId);
    expect(connect.status).toBe(200);
    expect((connect.body as { connectionState: string }).connectionState).toBe('CONNECTED');

    const room1 = await getRoom(h, first.sessionToken, meetingId);
    expect(room1.status).toBe(200);
    expect(room1.body['mode']).toBe('CONSULTATION');
    expect(room1.body['selfRole']).toBe('PARTICIPANT');
    expect((room1.body['roster'] as unknown[]).length).toBe(1);
    expect(room1.body['connectedCount']).toBe(1);

    // A second admitted participant on the same meeting mints + connects.
    const secondToken = await participantSession(h, first.meeting, 'Client Two');
    await beginArrival(h, secondToken);
    await mintMediaToken(h, secondToken);
    await connectSession(h, secondToken, meetingId);

    const room1again = await getRoom(h, first.sessionToken, meetingId);
    expect((room1again.body['roster'] as unknown[]).length).toBe(2);
    expect(room1again.body['connectedCount']).toBe(2);
    // The realtime adapter saw a participant_joined per first-connect.
    expect(realtime.joined.filter((j) => j.meetingId === meetingId).length).toBeGreaterThanOrEqual(
      2,
    );
  });

  it('US1-AS6: a no-mic participant connects listen-only, shown without forcing audio (camera off default)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Listen Only',
    );
    await mintMediaToken(h, sessionToken);
    const connect = await connectSession(h, sessionToken, meeting.id, {
      hasMicCapability: false,
    });
    expect(connect.status).toBe(200);
    const entry = connect.body as { listenOnly: boolean; cameraOn: boolean; micMuted: boolean };
    expect(entry.listenOnly).toBe(true);
    expect(entry.cameraOn).toBe(false);

    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Listen Only' },
    });
    expect(row.hasMicCapability).toBe(false);
  });

  it('connect before minting a token → 404 NOT_FOUND (must mint first)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'No Mint',
    );
    const connect = await connectSession(h, sessionToken, meeting.id);
    expect(connect.status).toBe(404);
  });

  it('room read with no media session yet → mediaSessionId null + the meeting default mode', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Early Reader',
    );
    const room = await getRoom(h, sessionToken, meeting.id);
    expect(room.status).toBe(200);
    expect(room.body['mediaSessionId']).toBeNull();
    expect(room.body['mode']).toBe('CONSULTATION');
    expect((room.body['roster'] as unknown[]).length).toBe(0);
  });
});
