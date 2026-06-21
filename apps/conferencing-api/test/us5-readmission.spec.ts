/**
 * T072 — US5 (CRITICAL PATH, SC-009): re-admission fast-path (FR-022, FR-023,
 * C3). A dropped-then-rejoined participant (in-window, unlocked) re-enters
 * directly (readmission:true, no re-queue, no host decision); after lock →
 * ROOM_LOCKED; after the meeting ENDED → MEETING_ENDED; a previously-DENIED
 * returner gets a fresh WAITING row (no fast-path).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  participantSession,
} from './lobby-helpers.js';

describe('US5 — re-admission fast-path (T072, SC-009)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  /** Admit a participant then mark them dropped (the media-plane signal is 004). */
  async function admitThenDrop(meetingId: string, session: string): Promise<string> {
    const begin = await beginArrival(h, session);
    const arrivalId = (begin.body['arrival'] as { id: string }).id;
    await api(h, 'POST', `${arrivalsBase(org, meetingId)}/arrivals/${arrivalId}/admit`, {
      token: org.owner.accessToken,
    });
    await h.prisma.lobbyArrival.update({
      where: { id: arrivalId },
      data: { droppedAt: new Date() },
    });
    return arrivalId;
  }

  it('US5-AS1/AS5: dropped rejoin in-window unlocked → ADMITTED readmission:true, no re-queue', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Reconnector');
    const firstId = await admitThenDrop(meeting.id, session);

    const rejoin = await beginArrival(h, session);
    expect(rejoin.status).toBe(201);
    const arrival = rejoin.body['arrival'] as Record<string, unknown>;
    expect(arrival['state']).toBe('ADMITTED');
    expect(arrival['readmission']).toBe(true); // distinguished from first admission
    // Re-activates the same admitted row in place (the partial unique index
    // permits only one live ADMITTED row per identity).
    expect(arrival['id']).toBe(firstId);

    const events = await findAuditEvents(h, {
      action: 'lobby.readmitted',
      targetId: arrival['id'] as string,
    });
    expect(events).toHaveLength(1);
  });

  it('US5-AS2: dropped rejoin after the room is locked → 409 ROOM_LOCKED', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Locked Out');
    await admitThenDrop(meeting.id, session);
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/host-present`, {
      token: org.owner.accessToken,
    });
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: org.owner.accessToken,
    });

    const rejoin = await beginArrival(h, session);
    expect(rejoin.status).toBe(409);
    expect(rejoin.body['code']).toBe('ROOM_LOCKED');
  });

  it('US5-AS3: rejoin after the meeting ended → 409 MEETING_ENDED', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Too Late');
    await admitThenDrop(meeting.id, session);
    await h.prisma.meeting.update({
      where: { id: meeting.id },
      data: { status: 'ENDED', endedAt: new Date() },
    });

    const rejoin = await beginArrival(h, session);
    expect(rejoin.status).toBe(409);
    expect(rejoin.body['code']).toBe('MEETING_ENDED');
  });

  it('US5-AS4: a previously-DENIED returner gets a fresh WAITING row (no fast-path)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Denied Returner');
    const begin = await beginArrival(h, session);
    const arrivalId = (begin.body['arrival'] as { id: string }).id;
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId}/deny`, {
      token: org.owner.accessToken,
    });

    const rejoin = await beginArrival(h, session);
    expect(rejoin.status).toBe(201);
    const arrival = rejoin.body['arrival'] as Record<string, unknown>;
    expect(arrival['state']).toBe('WAITING'); // held as a new arrival
    expect(arrival['readmission']).toBe(false);
  });
});
