/**
 * T022 — US1 (CRITICAL PATH, SC-001, FR-001/FR-002/FR-005/FR-021/FR-022): a host
 * opens >=2 named breakout rooms; each assign re-credentials the participant to their
 * breakout sub-room (the target-room token from GET …/me) and removes them from main;
 * a breakout is private to its members (a non-member cannot read it); a guest is
 * attributed by their resolved identity; create + each assign are recorded; a non-host
 * is denied + recorded; cross-org/too-few-rooms/terminal/already-open are rejected.
 * The SFU is mocked at the MediaServerPort boundary (serverUrl null); the realtime
 * gateway is the recording adapter (no socket).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getMyPlacement,
  openBreakouts,
  roomIdByName,
} from './breakout-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('US1 breakout create + assign (T022, SC-001)', () => {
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

  it('US1-AS1: host opens two named rooms → 201 state + persisted rows + audit + delta', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);

    const res = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Group A' },
      { name: 'Group B' },
    ]);
    expect(res.status).toBe(201);
    expect(res.body['status']).toBe('OPEN');
    expect(res.body['timer']).toBeNull();
    const rooms = res.body['rooms'] as { name: string; sequence: number }[];
    expect(rooms.map((r) => r.name).sort()).toEqual(['Group A', 'Group B']);
    expect(rooms.map((r) => r.sequence).sort()).toEqual([0, 1]);
    expect(res.body['inheritedPolicy']).toBeDefined();

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const roomRows = await h.prisma.breakoutRoom.findMany({
      where: { breakoutSessionId: breakout.id },
    });
    expect(roomRows).toHaveLength(2);
    for (const room of roomRows) {
      expect(room.roomName.startsWith(session.roomName)).toBe(true);
    }

    // A breakoutState delta was published.
    expect(realtime.breakoutStates.some((d) => d.meetingId === meeting.id)).toBe(true);

    // breakout.opened + one breakout.room_created per room recorded + BreakoutEvent rows.
    const opened = await findAuditEvents(h, {
      action: 'breakout.opened',
      organizationId: org.orgId,
    });
    expect(opened.length).toBeGreaterThanOrEqual(1);
    const roomCreated = await findAuditEvents(h, {
      action: 'breakout.room_created',
      organizationId: org.orgId,
    });
    expect(roomCreated.length).toBeGreaterThanOrEqual(2);
    const events = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id },
    });
    expect(events.some((e) => e.eventType === 'OPENED')).toBe(true);
    expect(events.filter((e) => e.eventType === 'ROOM_CREATED')).toHaveLength(2);
  });

  it('US1-AS2: assign re-credentials the participant to their breakout sub-room', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Client One');

    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Room A' },
      { name: 'Room B' },
    ]);
    const roomA = roomIdByName(open.body, 'Room A');

    const assign = await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    expect(assign.status).toBe(200);
    expect(assign.body['roomId']).toBe(roomA);
    expect(assign.body['role']).toBe('MEMBER');

    // The membership row is written to the target room.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const ps = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: p1.participantId },
    });
    const membership = await h.prisma.breakoutMembership.findUniqueOrThrow({
      where: {
        breakoutSessionId_resolvedIdentityKey: {
          breakoutSessionId: breakout.id,
          resolvedIdentityKey: ps.resolvedIdentityKey,
        },
      },
    });
    expect(membership.roomId).toBe(roomA);

    // The participant's GET …/me returns the target-room credential + the roster.
    const me = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me.status).toBe(200);
    expect(me.body['roomId']).toBe(roomA);
    expect(me.body['roomName']).toBe('Room A');
    expect(typeof me.body['mediaToken']).toBe('string');
    const roomMembers = me.body['roomMembers'] as { participantId: string }[];
    expect(roomMembers.some((m) => m.participantId === p1.participantId)).toBe(true);

    // breakout.assigned recorded + a breakoutMoved delta to the participant's identity ONLY.
    const assigned = await findAuditEvents(h, {
      action: 'breakout.assigned',
      organizationId: org.orgId,
    });
    expect(assigned.length).toBeGreaterThanOrEqual(1);
    const moved = realtime.breakoutMoves.filter(
      (m) => m.meetingId === meeting.id && m.identityKeys.includes(ps.resolvedIdentityKey),
    );
    expect(moved.length).toBeGreaterThanOrEqual(1);
    expect(moved[0]?.payload.reason).toBe('assigned');
  });

  it('US1-AS3: a non-member cannot read another breakout (membership-scoped, server-side)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const member = await joinParticipant(h, meeting, 'Member');
    const outsider = await joinParticipant(h, meeting, 'Outsider');

    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Private' },
      { name: 'Other' },
    ]);
    const privateRoom = roomIdByName(open.body, 'Private');
    await assignToBreakout(h, hostToken, meeting.id, member.participantId, privateRoom);

    // The outsider (no membership) sees no breakout placement, no roster, no credential.
    const me = await getMyPlacement(h, outsider.sessionToken, meeting.id);
    expect(me.status).toBe(200);
    expect(me.body['roomId']).toBeNull();
    expect(me.body['mediaToken']).toBeNull();
    expect((me.body['roomMembers'] as unknown[]).length).toBe(0);

    // The outsider is NOT in the private room's roster (the member is).
    const memberMe = await getMyPlacement(h, member.sessionToken, meeting.id);
    const memberRoster = memberMe.body['roomMembers'] as { participantId: string }[];
    expect(memberRoster.some((m) => m.participantId === outsider.participantId)).toBe(false);
  });

  it('US1-AS5: a guest member is attributed by their resolved guest identity', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const guest = await joinParticipant(h, meeting, 'Guest Client');

    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'G1' }, { name: 'G2' }]);
    const g1 = roomIdByName(open.body, 'G1');
    await assignToBreakout(h, hostToken, meeting.id, guest.participantId, g1);

    const ps = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: guest.participantId },
    });
    expect(ps.resolvedIdentityKey.startsWith('guest:')).toBe(true);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const membership = await h.prisma.breakoutMembership.findUniqueOrThrow({
      where: {
        breakoutSessionId_resolvedIdentityKey: {
          breakoutSessionId: breakout.id,
          resolvedIdentityKey: ps.resolvedIdentityKey,
        },
      },
    });
    expect(membership.guestIdentityId).not.toBeNull();
    expect(membership.resolvedIdentityKey).toBe(ps.resolvedIdentityKey);
    // The BreakoutEvent ASSIGNED carries the guest's resolved identity.
    const assignedEvents = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id, eventType: 'ASSIGNED' },
    });
    expect(assignedEvents.some((e) => e.targetResolvedIdentityKey === ps.resolvedIdentityKey)).toBe(
      true,
    );
  });

  it('US1-AS4: a non-host create/assign is denied (403) + recorded, nothing created', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'NonHost');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'X' }, { name: 'Y' }]);
    const roomX = roomIdByName(open.body, 'X');

    // A participant token cannot open breakouts.
    const denyOpen = await openBreakouts(h, p1.sessionToken, meeting.id, [
      { name: 'Z1' },
      { name: 'Z2' },
    ]);
    expect(denyOpen.status).toBe(403);
    expect(denyOpen.body['code']).toBe('BREAKOUT_NOT_PERMITTED');

    // A participant token cannot assign.
    const denyAssign = await assignToBreakout(
      h,
      p1.sessionToken,
      meeting.id,
      p1.participantId,
      roomX,
    );
    expect(denyAssign.status).toBe(403);
    expect(denyAssign.body['code']).toBe('BREAKOUT_NOT_PERMITTED');

    // breakout.action_denied recorded + BreakoutEvent ACTION_DENIED.
    const denied = await findAuditEvents(h, {
      action: 'breakout.action_denied',
      organizationId: org.orgId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const denyEvents = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id, eventType: 'ACTION_DENIED' },
    });
    expect(denyEvents.length).toBeGreaterThanOrEqual(1);
    // No second OPEN session was created by the denied open.
    const openSessions = await h.prisma.breakoutSession.count({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    expect(openSessions).toBe(1);
  });

  it('US1-AS6: cross-org → 404; <2 rooms → 409; already-open → 409; terminal → 409', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);

    // A host of org B addressing org A's meeting → 404.
    const orgB = await createOrgWithOwner(h);
    const { hostToken: hostBToken } = await connectedHost(h, orgB, orgB.owner.accessToken);
    const crossOrg = await openBreakouts(h, hostBToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    expect(crossOrg.status).toBe(404);

    // < 2 rooms → 409 BREAKOUT_TOO_FEW_ROOMS.
    const tooFew = await openBreakouts(h, hostToken, meeting.id, [{ name: 'Solo' }]);
    expect(tooFew.status).toBe(409);
    expect(tooFew.body['code']).toBe('BREAKOUT_TOO_FEW_ROOMS');

    // Open once, then open again → 409 BREAKOUT_ALREADY_OPEN.
    const first = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    expect(first.status).toBe(201);
    const again = await openBreakouts(h, hostToken, meeting.id, [{ name: 'C' }, { name: 'D' }]);
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('BREAKOUT_ALREADY_OPEN');
  });

  it('US1-AS6b: opening on a terminal/inactive parent → 409 MEDIA_SESSION_NOT_ACTIVE', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await h.prisma.mediaSession.updateMany({
      where: { meetingId: meeting.id },
      data: { endedAt: new Date() },
    });
    const res = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    expect(res.status).toBe(409);
    expect(['MEDIA_SESSION_NOT_ACTIVE', 'MEETING_ENDED']).toContain(res.body['code']);
  });
});
