/**
 * Feature 027 US1 — force-mute / unmute / eject (FR-001/FR-002/FR-003;
 * SC-001/SC-002/SC-003). Proven INVARIANTS (named loudly):
 *  - INV-FORCE-MUTE-STICKY: a force-mute sets micMuted=true AND the forceMutedAt
 *    marker; a SELF-UNMUTE is REFUSED (409 FORCE_MUTED) while host-muted; an
 *    unmute clears the marker and restores self-control.
 *  - INV-EJECT-NONLIVE: an eject → DISCONNECTED + LobbyArrival.state=EJECTED.
 *  - INV-EJECTED-CANNOT-REJOIN-LOCKED: an ejected identity re-arriving a LOCKED
 *    room is refused ROOM_LOCKED (the conjunction: ejected → non-live + locked → refuse).
 *  - INV-DEFAULT-DENY: only the host (or a host-delegated assistant) may moderate;
 *    a non-host guest is refused 403 MODERATION_NOT_PERMITTED + recorded
 *    moderation.action_denied. The media-effect runs behind the mock port (no SFU).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  MockModerationMediaAdapter,
  MODERATION_MEDIA_PORT,
} from '../src/media/moderation-media.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { beginArrival, participantSession } from './lobby-helpers.js';
import {
  connectedHost,
  type CreatedMeeting,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
  updateSelf,
} from './media-helpers.js';
import { ejectParticipant, forceMute, unmuteParticipant } from './moderation-helpers.js';

describe('US1 — force-mute / unmute / eject (feature 027)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();
  const media = new MockModerationMediaAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MODERATION_MEDIA_PORT, useValue: media },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  beforeEach(() => {
    realtime.states.length = 0;
    realtime.left.length = 0;
    media.forceMutes.length = 0;
    media.forceDisconnects.length = 0;
  });

  async function setup(): Promise<{
    meeting: CreatedMeeting;
    hostToken: string;
    targetToken: string;
    targetParticipantId: string;
  }> {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const target = await joinParticipant(
      h,
      meeting,
      `Target ${Math.random().toString(36).slice(2, 8)}`,
    );
    return {
      meeting,
      hostToken,
      targetToken: target.sessionToken,
      targetParticipantId: target.participantId,
    };
  }

  it('INV-FORCE-MUTE-STICKY: force-mute sets micMuted + forceMutedAt; the media-effect port is called', async () => {
    const { meeting, hostToken, targetParticipantId } = await setup();
    const res = await forceMute(h, hostToken, meeting.id, targetParticipantId);
    expect(res.status).toBe(200);
    expect(res.body['micMuted']).toBe(true);
    expect(res.body['forceMuted']).toBe(true);

    const row = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: targetParticipantId },
    });
    expect(row.micMuted).toBe(true);
    expect(row.forceMutedAt).not.toBeNull();
    expect(row.forceMutedByAccountId).toBe(org.owner.accountId);
    // The best-effort SFU mute was requested (no live server — recorded by the mock).
    expect(media.forceMutes.length).toBe(1);
    // A participant_state delta was pushed (the mute is broadcast).
    expect(
      realtime.states.some(
        (s) => s.delta.participantId === targetParticipantId && s.delta.micMuted,
      ),
    ).toBe(true);
  });

  it('INV-FORCE-MUTE-STICKY: a self-unmute is REFUSED (409 FORCE_MUTED) while host-muted', async () => {
    const { meeting, hostToken, targetToken, targetParticipantId } = await setup();
    await forceMute(h, hostToken, meeting.id, targetParticipantId);

    const selfUnmute = await updateSelf(h, targetToken, meeting.id, { micMuted: false });
    expect(selfUnmute.status).toBe(409);
    expect(selfUnmute.body['code']).toBe('FORCE_MUTED');

    // The marker is unchanged — a refused self-unmute does not clear a host mute.
    const row = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: targetParticipantId },
    });
    expect(row.micMuted).toBe(true);
    expect(row.forceMutedAt).not.toBeNull();
  });

  it('INV-FORCE-MUTE-STICKY: unmute clears the marker and restores self-control', async () => {
    const { meeting, hostToken, targetToken, targetParticipantId } = await setup();
    await forceMute(h, hostToken, meeting.id, targetParticipantId);

    const unmute = await unmuteParticipant(h, hostToken, meeting.id, targetParticipantId);
    expect(unmute.status).toBe(200);
    expect(unmute.body['forceMuted']).toBe(false);

    const cleared = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: targetParticipantId },
    });
    expect(cleared.forceMutedAt).toBeNull();

    // The participant may now self-unmute (self-control restored).
    const selfUnmute = await updateSelf(h, targetToken, meeting.id, { micMuted: false });
    expect(selfUnmute.status).toBe(200);
    expect(selfUnmute.body['micMuted']).toBe(false);
  });

  it('INV-EJECT-NONLIVE: eject → DISCONNECTED + LobbyArrival.state=EJECTED; the SFU disconnect is requested', async () => {
    const { meeting, hostToken, targetParticipantId } = await setup();
    const res = await ejectParticipant(h, hostToken, meeting.id, targetParticipantId);
    expect(res.status).toBe(200);
    expect(res.body['ejected']).toBe(true);
    expect(res.body['connectionState']).toBe('DISCONNECTED');

    const row = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: targetParticipantId },
    });
    expect(row.connectionState).toBe('DISCONNECTED');
    expect(row.ejectedAt).not.toBeNull();
    expect(row.ejectedByAccountId).toBe(org.owner.accountId);

    const arrival = await h.prisma.lobbyArrival.findUniqueOrThrow({
      where: { id: row.lobbyArrivalId ?? '' },
    });
    expect(arrival.state).toBe('EJECTED');

    // Best-effort SFU disconnect requested; participant_left delta pushed.
    expect(media.forceDisconnects.length).toBe(1);
    expect(realtime.left.some((l) => l.participantId === targetParticipantId)).toBe(true);
  });

  it('INV-EJECTED-CANNOT-REJOIN-LOCKED: an ejected identity re-arriving a LOCKED room is refused ROOM_LOCKED', async () => {
    // A WAITING_ROOM meeting (so a locked room refuses — an OPEN room short-circuits
    // before the lock check). Host connects (creates the session); a participant is
    // admitted + connected; ejected; the room is locked; the re-arrival is refused.
    const { createWaitingRoomMeeting } = await import('./lobby-helpers.js');
    const { mintMediaToken, connectSession } = await import('./media-helpers.js');
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'WAITING_ROOM',
    });
    // The host joins the media plane (creates the MediaSession).
    const { hostSession } = await import('./lobby-helpers.js');
    const hostToken = await hostSession(h, meeting);
    await beginArrival(h, hostToken);
    await mintMediaToken(h, hostToken);
    await connectSession(h, hostToken, meeting.id);

    // The victim arrives → WAITING, is admitted (host control), then connects.
    const targetToken = await participantSession(h, meeting, 'LockedOut');
    await beginArrival(h, targetToken);
    await h.prisma.lobbyArrival.updateMany({
      where: { meetingId: meeting.id, claimedDisplayName: 'LockedOut', state: 'WAITING' },
      data: {
        state: 'ADMITTED',
        admittedAt: new Date(),
        decisionKind: 'MANUAL_HOST',
        decidedByActorType: 'HOST',
      },
    });
    await mintMediaToken(h, targetToken);
    await connectSession(h, targetToken, meeting.id);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const targetRow = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSessionId: session.id, displayName: 'LockedOut' },
    });

    // Eject, then LOCK the room.
    const ejectRes = await ejectParticipant(h, hostToken, meeting.id, targetRow.id);
    expect(ejectRes.status).toBe(200);
    await h.prisma.lobbyRoom.updateMany({
      where: { meetingId: meeting.id },
      data: { locked: true },
    });

    // The same identity re-arrives → REFUSE_LOCKED (the conjunction: ejected is
    // non-live so no readmission fast-path, and a locked room refuses).
    const rearrival = await beginArrival(h, targetToken);
    expect(rearrival.status).toBe(409);
    expect(rearrival.body['code']).toBe('ROOM_LOCKED');
  });

  it('INV-EJECTED-NOT-AUTO-READMITTED: an EJECTED arrival re-arriving an UNLOCKED waiting room gets a fresh WAITING row (not auto-readmitted)', async () => {
    // The ejected identity is NOT auto-readmitted (the readmission fast-path is
    // closed for EJECTED, FR-003), but on an UNLOCKED waiting-room meeting a fresh
    // arrival HOLDs as a new WAITING row the host may then admit — proving EJECTED
    // closes the fast-path, it is not a permanent ban (the conjunction's other half).
    const { createWaitingRoomMeeting } = await import('./lobby-helpers.js');
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'WAITING_ROOM',
    });
    const sessionToken = await participantSession(h, meeting, 'EjectMe');
    await beginArrival(h, sessionToken);
    const arrival = await h.prisma.lobbyArrival.findFirstOrThrow({
      where: { meetingId: meeting.id, claimedDisplayName: 'EjectMe' },
    });
    // Simulate the post-eject EJECTED arrival (the moderation service's lobby flip).
    await h.prisma.lobbyArrival.update({
      where: { id: arrival.id },
      data: { state: 'EJECTED', leftAt: new Date() },
    });

    const rearrival = await beginArrival(h, sessionToken);
    expect([200, 201]).toContain(rearrival.status);
    const fresh = await h.prisma.lobbyArrival.findFirst({
      where: {
        meetingId: meeting.id,
        resolvedIdentityKey: arrival.resolvedIdentityKey,
        state: 'WAITING',
      },
    });
    expect(fresh).not.toBeNull();
  });

  it('INV-DEFAULT-DENY: a non-host guest cannot force-mute/eject — 403 + recorded moderation.action_denied', async () => {
    const { meeting, targetToken, targetParticipantId } = await setup();
    // The victim attempts to force-mute another (itself / the only participant).
    const attempt = await forceMute(h, targetToken, meeting.id, targetParticipantId);
    expect(attempt.status).toBe(403);
    expect(attempt.body['code']).toBe('MODERATION_NOT_PERMITTED');

    const ejectAttempt = await ejectParticipant(h, targetToken, meeting.id, targetParticipantId);
    expect(ejectAttempt.status).toBe(403);
    expect(ejectAttempt.body['code']).toBe('MODERATION_NOT_PERMITTED');

    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'moderation.action_denied',
    });
    expect(denied.length).toBeGreaterThanOrEqual(2);
  });

  it('moderation targets are tenant/session-scoped: a foreign participant id is NOT_FOUND', async () => {
    const { meeting, hostToken } = await setup();
    const res = await forceMute(h, hostToken, meeting.id, '00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('NOT_FOUND');
  });
});
