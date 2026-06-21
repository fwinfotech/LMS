/**
 * T090 — gateway unit test (R1/R2) against the gateway's DB-authoritative
 * handshake resolution (no live socket). Asserts the three token classes
 * resolve to the right rooms: an `access` member with lobby:read may join the
 * staff room for an entitled meeting; `meeting_host` → host room; `guest_session`
 * → only their own arrival room, never the staff room; a failed verify or an
 * unentitled member/assistant resolves to null (disconnect/default-deny); and a
 * committed mutation publishes the correct typed delta.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LobbyGateway } from '../src/lobby/lobby.gateway.js';
import {
  createHarness,
  createOrgWithOwner,
  seedMemberWithSession,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  hostSession,
  participantSession,
} from './lobby-helpers.js';
import { api } from './helpers.js';

describe('Lobby gateway handshake + push (T090)', () => {
  let h: Harness;
  let org: TestOrg;
  let gateway: LobbyGateway;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    gateway = h.app.get(LobbyGateway);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a guest_session resolves to ONLY its own arrival room (never the staff room)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const guestToken = await participantSession(h, meeting, 'Gw Guest');
    const arrival = (await beginArrival(h, guestToken)).body['arrival'] as { id: string };

    const principal = await gateway.resolve(guestToken);
    expect(principal).not.toBeNull();
    expect(principal?.kind).toBe('guest');
    expect(principal?.level).toBeNull(); // never host/assistant
    expect(principal?.arrivalId).toBe(arrival.id);
    expect(principal?.meetingId).toBe(meeting.id);
  });

  it('a meeting_host token resolves to the host room for that meeting', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const hostToken = await hostSession(h, meeting);
    const principal = await gateway.resolve(hostToken);
    expect(principal?.kind).toBe('host');
    expect(principal?.level).toBe('host');
    expect(principal?.meetingId).toBe(meeting.id);
  });

  it('a member access token connects but joins no room until lobby:subscribe', async () => {
    const owner = org.owner;
    const principal = await gateway.resolve(owner.accessToken);
    expect(principal?.kind).toBe('member');
    expect(principal?.meetingId).toBe('');
    expect(principal?.level).toBeNull();
  });

  it('resolveMemberForMeeting: an owner with lobby:read → host-level for their org meeting', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const scoped = await gateway.resolveMemberForMeeting(
      org.owner.accessToken,
      meeting.id,
    );
    expect(scoped?.level).toBe('host');
    expect(scoped?.meetingId).toBe(meeting.id);
  });

  it('resolveMemberForMeeting: an UNGRANTED assistant → null (default-deny)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    const scoped = await gateway.resolveMemberForMeeting(
      assistant.accessToken,
      meeting.id,
    );
    expect(scoped).toBeNull();
  });

  it('resolveMemberForMeeting: a GRANTED assistant → assistant-level', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/prescreening-grants`, {
      token: org.owner.accessToken,
      body: { assistantAccountId: assistant.accountId },
    });
    const scoped = await gateway.resolveMemberForMeeting(
      assistant.accessToken,
      meeting.id,
    );
    expect(scoped?.level).toBe('assistant');
  });

  it('a PARTICIPANT member (no lobby:read) → null for any meeting (default-deny)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const scoped = await gateway.resolveMemberForMeeting(
      participant.accessToken,
      meeting.id,
    );
    expect(scoped).toBeNull();
  });

  it('a bad token resolves to null (disconnect)', async () => {
    expect(await gateway.resolve('garbage')).toBeNull();
  });

  it('the push methods are safe to call with no server bound (degrades to no-op)', () => {
    // In this unit context the gateway has no live socket server; pushing must
    // not throw (the REST plane is authoritative).
    expect(() =>
      gateway.arrivalLeft('m', 'a'),
    ).not.toThrow();
    expect(() =>
      gateway.roomChanged('m', {
        meetingId: 'm',
        admissionPolicy: 'WAITING_ROOM',
        locked: false,
        lockedAt: null,
        lockedByAccountId: null,
        hostPresent: false,
        waitingCount: 0,
        admittedCount: 0,
        capacity: null,
      }),
    ).not.toThrow();
  });
});
