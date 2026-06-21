/**
 * T023 — US6 role-scoped grant (SC-009). An arrival admitted in an observation
 * capacity (assistant/observer) mints an OBSERVER credential
 * (canPublish:false / canSubscribe:true / canPublishData:false); a subsequent
 * publish control attempt (cameraOn:true / micMuted:false) is rejected 409
 * INVALID_MEDIA_STATE and the row stays subscribe-only. A host/participant mint
 * is publish-capable by contrast (FR-024/US6-AS3).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  RecordingSessionRealtimeAdapter,
  admittedHost,
  admittedParticipant,
  connectSession,
  mintMediaToken,
  updateSelf,
} from './media-helpers.js';

describe('US6 role-scoped media grant (T023, SC-009)', () => {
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

  it('US6-AS3: an observation-capacity arrival → OBSERVER subscribe-only credential', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Trainee Observer',
    );
    // Mark the admitted arrival as decided by an ASSISTANT → observation capacity.
    await h.prisma.lobbyArrival.updateMany({
      where: { meetingId: meeting.id, claimedDisplayName: 'Trainee Observer' },
      data: { decidedByActorType: 'ASSISTANT' },
    });

    const res = await mintMediaToken(h, sessionToken);
    expect(res.status).toBe(201);
    expect(res.body['participantRole']).toBe('OBSERVER');
    expect(res.body['capabilities']).toEqual({
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
    });

    // The observer connects, then attempts to publish → rejected, row unchanged.
    await connectSession(h, sessionToken, meeting.id);
    const cam = await updateSelf(h, sessionToken, meeting.id, { cameraOn: true });
    expect(cam.status).toBe(409);
    expect(cam.body['code']).toBe('INVALID_MEDIA_STATE');

    const unmute = await updateSelf(h, sessionToken, meeting.id, { micMuted: false });
    expect(unmute.status).toBe(409);
    expect(unmute.body['code']).toBe('INVALID_MEDIA_STATE');

    const row = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Trainee Observer' },
    });
    expect(row.participantRole).toBe('OBSERVER');
    expect(row.cameraOn).toBe(false);
    expect(row.micMuted).toBe(true);
  });

  it('a host mint is publish-capable (HOST grant) by contrast', async () => {
    const { hostToken } = await admittedHost(h, org, org.owner.accessToken);
    const res = await mintMediaToken(h, hostToken);
    expect(res.status).toBe(201);
    expect(res.body['participantRole']).toBe('HOST');
    expect(res.body['capabilities']).toMatchObject({ canPublish: true });
  });
});
