/**
 * T038 — US3 (CRITICAL PATH, SC-003, FR-006/FR-008): the host returns everyone to the
 * main room in one action; every member of every breakout is re-credentialed back to
 * main and every room is closed (zero stranded); a joined observer is returned too;
 * recorded with actor + timestamp; a non-host return-all is denied + recorded; a
 * closed breakout confers no access; a second return-all on the already-closed session
 * is an idempotent 200 no-op.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getMyPlacement,
  observeBreakout,
  openBreakouts,
  returnAllBreakouts,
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

describe('US3 breakout return-all (T038, SC-003)', () => {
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

  it('US3-AS1/AS2/AS3: return-all → every member back to main, every room closed, zero stranded', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'M1');
    const p2 = await joinParticipant(h, meeting, 'M2');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    await assignToBreakout(h, hostToken, meeting.id, p2.participantId, roomB);
    // A host observe-joins a breakout (will also be returned).
    await observeBreakout(h, hostToken, meeting.id, roomA);

    const res = await returnAllBreakouts(h, hostToken, meeting.id);
    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('CLOSED');
    expect(typeof res.body['closedAt']).toBe('string');
    expect(res.body['returnedCount'] as number).toBeGreaterThanOrEqual(2);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id },
      orderBy: { openedAt: 'desc' },
    });
    expect(breakout.status).toBe('CLOSED');

    // US3-AS2: zero stranded — no membership has a non-null roomId, no room is OPEN.
    const stranded = await h.prisma.breakoutMembership.count({
      where: { breakoutSessionId: breakout.id, roomId: { not: null }, leftAt: null },
    });
    expect(stranded).toBe(0);
    const openRooms = await h.prisma.breakoutRoom.count({
      where: { breakoutSessionId: breakout.id, status: 'OPEN' },
    });
    expect(openRooms).toBe(0);

    // Each returned participant's GET …/me reports roomId null + breakoutSessionId null.
    const me1 = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me1.body['roomId']).toBeNull();
    expect(me1.body['breakoutSessionId']).toBeNull();

    // breakout.returned_all + breakout.closed recorded + BreakoutEvent rows.
    const returnedAll = await findAuditEvents(h, {
      action: 'breakout.returned_all',
      organizationId: org.orgId,
    });
    expect(returnedAll.length).toBeGreaterThanOrEqual(1);
    const closed = await findAuditEvents(h, {
      action: 'breakout.closed',
      organizationId: org.orgId,
    });
    expect(closed.length).toBeGreaterThanOrEqual(1);
    const events = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id },
    });
    expect(events.some((e) => e.eventType === 'RETURNED_ALL')).toBe(true);
    expect(events.some((e) => e.eventType === 'CLOSED')).toBe(true);

    // A breakoutReturned delta was published (whole-room flip).
    expect(
      realtime.breakoutReturns.some((r) => r.meetingId === meeting.id && r.identityKeys === null),
    ).toBe(true);
  });

  it('US3-AS4: a non-host return-all is denied (403) + recorded, breakouts unchanged', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'NonHostReturn');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);

    const deny = await returnAllBreakouts(h, p1.sessionToken, meeting.id);
    expect(deny.status).toBe(403);
    expect(deny.body['code']).toBe('BREAKOUT_NOT_PERMITTED');

    // Breakouts unchanged (still OPEN, the member still in A).
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    expect(breakout.status).toBe('OPEN');
    const denied = await findAuditEvents(h, {
      action: 'breakout.action_denied',
      organizationId: org.orgId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('idempotent: a second return-all on the already-closed session → 200 no-op', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Idem2');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);

    const first = await returnAllBreakouts(h, hostToken, meeting.id);
    expect(first.status).toBe(200);
    const second = await returnAllBreakouts(h, hostToken, meeting.id);
    expect(second.status).toBe(200);
    expect(second.body['status']).toBe('CLOSED');
    // No double-close: exactly one RETURNED_ALL recorded.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id },
      orderBy: { openedAt: 'desc' },
    });
    const returnedAll = await h.prisma.breakoutEvent.count({
      where: { breakoutSessionId: breakout.id, eventType: 'RETURNED_ALL' },
    });
    expect(returnedAll).toBe(1);
  });

  it('US3-AS5: a closed breakout confers no reachable media (GET …/me shows CLOSED state)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'ClosedAccess');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    await returnAllBreakouts(h, hostToken, meeting.id);

    const me = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me.body['breakoutSessionId']).toBeNull();
    expect(me.body['roomId']).toBeNull();
    expect(me.body['mediaToken']).toBeNull();
  });
});
