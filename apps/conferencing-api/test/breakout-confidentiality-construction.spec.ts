/**
 * T023 — US1 (CRITICAL PATH [no-invisible-observation by construction], SC-004,
 * FR-015): the STRUCTURAL confidentiality guarantee. The ONLY way a participant
 * obtains a breakout's room-scoped media credential is via GET …/me reading their
 * OWN roster-visible BreakoutMembership row — there is no endpoint that returns a
 * breakout credential without a membership row. A participant with no membership gets
 * roomId:null + no token. A participant can never fetch another participant's GET
 * …/me (it is identity-scoped). The host read returns the membership MAP but never
 * another participant's media token (default-deny on the wire). This pins FR-015's
 * "no invisible observation path" before the observe-join story (US4).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getBreakoutState,
  getMyPlacement,
  openBreakouts,
  roomIdByName,
} from './breakout-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('breakout confidentiality by construction (T023, SC-004/FR-015)', () => {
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

  it('the only credential source is the caller OWN membership row (no membership ⇒ no token)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const member = await joinParticipant(h, meeting, 'Member');
    const nonMember = await joinParticipant(h, meeting, 'NonMember');

    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, member.participantId, roomA);

    // The member (has a row) gets a target-room credential.
    const memberMe = await getMyPlacement(h, member.sessionToken, meeting.id);
    expect(typeof memberMe.body['mediaToken']).toBe('string');
    expect(memberMe.body['roomId']).toBe(roomA);

    // The non-member (no row) gets NO breakout credential.
    const nonMemberMe = await getMyPlacement(h, nonMember.sessionToken, meeting.id);
    expect(nonMemberMe.body['roomId']).toBeNull();
    expect(nonMemberMe.body['mediaToken']).toBeNull();
  });

  it('a participant in the main room (roomId null) gets no breakout token', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const member = await joinParticipant(h, meeting, 'BackToMain');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, member.participantId, roomA);
    // Move them back to main (roomId null) → no breakout credential.
    await h.prisma.breakoutMembership.updateMany({
      where: { meetingId: meeting.id },
      data: { roomId: null },
    });
    const me = await getMyPlacement(h, member.sessionToken, meeting.id);
    expect(me.body['roomId']).toBeNull();
    expect(me.body['mediaToken']).toBeNull();
  });

  it('the host read returns the membership map but NEVER another participant media token', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const member = await joinParticipant(h, meeting, 'MappedMember');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, member.participantId, roomA);

    const state = await getBreakoutState(h, hostToken, meeting.id);
    expect(state.status).toBe(200);
    const memberships = state.body['memberships'] as { participantId: string; roomId: string }[];
    expect(Array.isArray(memberships)).toBe(true);
    expect(
      memberships.some((m) => m.participantId === member.participantId && m.roomId === roomA),
    ).toBe(true);
    // The host state body carries NO mediaToken field anywhere (default-deny on the wire).
    expect(JSON.stringify(state.body)).not.toContain('mediaToken');
  });

  it('a participant read (GET …/breakouts) does NOT include the membership map', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const member = await joinParticipant(h, meeting, 'PlainMember');
    await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);

    const state = await getBreakoutState(h, member.sessionToken, meeting.id);
    expect(state.status).toBe(200);
    expect(state.body['memberships']).toBeUndefined();
  });
});
