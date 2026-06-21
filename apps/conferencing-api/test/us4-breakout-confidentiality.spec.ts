/**
 * T044 — US4 (CRITICAL PATH, SC-004/SC-005, FR-015/FR-016/FR-017/FR-018): a breakout
 * is private to its members (a third participant, and a host who has NOT joined, cannot
 * read it; there is no endpoint that mints a breakout credential without a roster-
 * visible membership); a host observes ONLY by explicitly joining → placed VISIBLE as
 * an OBSERVER in the roster; observe-leave ends access + recorded; an assistant follows
 * the role model (default-deny) and no role bypasses visibility; records carry no
 * content; observe into a CLOSED room → 409.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getMyPlacement,
  moveBreakout,
  observeBreakout,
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

describe('US4 breakout confidentiality + visible observation (T044, SC-004/SC-005)', () => {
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

  it('US4-AS1: a third participant cannot read another breakout (server-side, no credential)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const m1 = await joinParticipant(h, meeting, 'Confidant');
    const third = await joinParticipant(h, meeting, 'Third');
    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Confidential' },
      { name: 'Other' },
    ]);
    const room = roomIdByName(open.body, 'Confidential');
    await assignToBreakout(h, hostToken, meeting.id, m1.participantId, room);

    const me = await getMyPlacement(h, third.sessionToken, meeting.id);
    expect(me.body['roomId']).toBeNull();
    expect(me.body['mediaToken']).toBeNull();
    expect((me.body['roomMembers'] as unknown[]).length).toBe(0);
  });

  it('US4-AS2: a host observe-join is VISIBLE in the roster + recorded', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const m1 = await joinParticipant(h, meeting, 'Member');
    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Watched' },
      { name: 'Other' },
    ]);
    const room = roomIdByName(open.body, 'Watched');
    await assignToBreakout(h, hostToken, meeting.id, m1.participantId, room);

    const observe = await observeBreakout(h, hostToken, meeting.id, room);
    expect(observe.status).toBe(200);
    expect(observe.body['role']).toBe('OBSERVER');
    expect(observe.body['roomId']).toBe(room);

    // The member now sees the host present (the OBSERVER row is in their roster).
    const memberMe = await getMyPlacement(h, m1.sessionToken, meeting.id);
    const roster = memberMe.body['roomMembers'] as { role: string }[];
    expect(roster.some((r) => r.role === 'OBSERVER')).toBe(true);

    // breakout.observer_joined recorded + OBSERVER_JOINED event + a breakoutMoved delta.
    const joined = await findAuditEvents(h, {
      action: 'breakout.observer_joined',
      organizationId: org.orgId,
    });
    expect(joined.length).toBeGreaterThanOrEqual(1);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const observerEvents = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id, eventType: 'OBSERVER_JOINED' },
    });
    expect(observerEvents.length).toBeGreaterThanOrEqual(1);
    expect(
      realtime.breakoutMoves.some(
        (mv) => mv.meetingId === meeting.id && mv.payload.reason === 'observer_joined',
      ),
    ).toBe(true);
  });

  it('US4-AS3: observe-leave (move out) ends access + records OBSERVER_LEFT', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const m1 = await joinParticipant(h, meeting, 'Member2');
    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Leave' },
      { name: 'Other' },
    ]);
    const room = roomIdByName(open.body, 'Leave');
    await assignToBreakout(h, hostToken, meeting.id, m1.participantId, room);
    const observe = await observeBreakout(h, hostToken, meeting.id, room);
    expect(observe.status).toBe(200);

    // The host is now a participant row (the observer). Resolve their participantId.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const hostState = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSessionId: session.id, accountId: { not: null } },
    });

    // The host moves out (back to main) → observe-leave.
    const leave = await moveBreakout(h, hostToken, meeting.id, hostState.id, null);
    expect(leave.status).toBe(200);

    const left = await findAuditEvents(h, {
      action: 'breakout.observer_left',
      organizationId: org.orgId,
    });
    expect(left.length).toBeGreaterThanOrEqual(1);
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const leftEvents = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id, eventType: 'OBSERVER_LEFT' },
    });
    expect(leftEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('US4-AS5: an assistant WITHOUT the observe permission → 403 + recorded', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'PlainParticipant');
    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'NoObs' },
      { name: 'Other' },
    ]);
    const room = roomIdByName(open.body, 'NoObs');

    // A plain participant (PARTICIPANT media role) cannot observe.
    const deny = await observeBreakout(h, participant.sessionToken, meeting.id, room);
    expect(deny.status).toBe(403);
    expect(deny.body['code']).toBe('BREAKOUT_OBSERVE_NOT_PERMITTED');
    const denied = await findAuditEvents(h, {
      action: 'breakout.action_denied',
      organizationId: org.orgId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('US4-AS5b: an assistant WITH the observe permission (OBSERVER role) observes visibly', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const m1 = await joinParticipant(h, meeting, 'AssistedMember');
    const assistant = await joinParticipant(h, meeting, 'Assistant');
    // Promote the assistant to the OBSERVER media role (the assistant convention).
    await h.prisma.participantMediaState.update({
      where: { id: assistant.participantId },
      data: { participantRole: 'OBSERVER' },
    });
    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'AssistObs' },
      { name: 'Other' },
    ]);
    const room = roomIdByName(open.body, 'AssistObs');
    await assignToBreakout(h, hostToken, meeting.id, m1.participantId, room);

    const observe = await observeBreakout(h, assistant.sessionToken, meeting.id, room);
    expect(observe.status).toBe(200);
    expect(observe.body['role']).toBe('OBSERVER');
    // The member sees the assistant present (visible, never hidden).
    const memberMe = await getMyPlacement(h, m1.sessionToken, meeting.id);
    const roster = memberMe.body['roomMembers'] as { role: string }[];
    expect(roster.filter((r) => r.role === 'OBSERVER').length).toBeGreaterThanOrEqual(1);
  });

  it('US4-AS6: the observe-join/leave records carry ids/room only — no content', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const m1 = await joinParticipant(h, meeting, 'NoContentMember');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'NC' }, { name: 'Other' }]);
    const room = roomIdByName(open.body, 'NC');
    await assignToBreakout(h, hostToken, meeting.id, m1.participantId, room);
    await observeBreakout(h, hostToken, meeting.id, room);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const events = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id, eventType: 'OBSERVER_JOINED' },
    });
    for (const e of events) {
      const serialized = JSON.stringify({ pv: e.previousValue, nv: e.newValue });
      // Only ids/room — assert no free-text body keys leak into the record.
      expect(serialized).not.toMatch(/body|message|content|transcript/i);
    }
  });

  it('observe into a CLOSED room → 409 BREAKOUT_CLOSED', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomB = roomIdByName(open.body, 'B');
    await h.prisma.breakoutRoom.update({ where: { id: roomB }, data: { status: 'CLOSED' } });
    const res = await observeBreakout(h, hostToken, meeting.id, roomB);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('BREAKOUT_CLOSED');
  });
});
