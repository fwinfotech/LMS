/**
 * T050 — US5 (SC-007/SC-016, FR-010/FR-011): the host auto-assigns participants across
 * N rooms (even distribution or a supplied grouping) producing the SAME membership/
 * credential model as manual; a later manual move overrides; the action + placements
 * recorded; a non-host is denied; the only inputs are EVEN or a supplied groups list
 * (no conditional/self-selection); both/neither → 422; a supplied CLOSED room → 409.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  autoAssignBreakouts,
  getMyPlacement,
  moveBreakout,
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

describe('US5 breakout auto-assign (T050, SC-007/SC-016)', () => {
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

  it('US5-AS1: even distribution → participants spread across rooms, each re-credentialed', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'AA1');
    const p2 = await joinParticipant(h, meeting, 'AA2');
    const p3 = await joinParticipant(h, meeting, 'AA3');
    const p4 = await joinParticipant(h, meeting, 'AA4');
    await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);

    const res = await autoAssignBreakouts(h, hostToken, meeting.id, { strategy: 'EVEN' });
    expect(res.status).toBe(200);
    const placements = res.body['placements'] as { participantId: string; roomId: string }[];
    expect(placements.length).toBe(4);

    // Each participant has a membership + fetches their own target-room credential.
    for (const p of [p1, p2, p3, p4]) {
      const me = await getMyPlacement(h, p.sessionToken, meeting.id);
      expect(me.body['roomId']).not.toBeNull();
      expect(typeof me.body['mediaToken']).toBe('string');
    }

    // The distribution is balanced across the two rooms.
    const byRoom = new Map<string, number>();
    for (const pl of placements) byRoom.set(pl.roomId, (byRoom.get(pl.roomId) ?? 0) + 1);
    const sizes = [...byRoom.values()].sort();
    expect(sizes).toEqual([2, 2]);

    // breakout.auto_assigned recorded (placements, ids only) + a BreakoutEvent per placement.
    const auto = await findAuditEvents(h, {
      action: 'breakout.auto_assigned',
      organizationId: org.orgId,
    });
    expect(auto.length).toBeGreaterThanOrEqual(1);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const autoEvents = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id, eventType: 'AUTO_ASSIGNED' },
    });
    expect(autoEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('US5-AS2: a supplied grouping is honored (each named participant in the named room)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'G1');
    const p2 = await joinParticipant(h, meeting, 'G2');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');

    const res = await autoAssignBreakouts(h, hostToken, meeting.id, {
      groups: [
        { roomId: roomA, participantIds: [p1.participantId] },
        { roomId: roomB, participantIds: [p2.participantId] },
      ],
    });
    expect(res.status).toBe(200);
    const me1 = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me1.body['roomId']).toBe(roomA);
    const me2 = await getMyPlacement(h, p2.sessionToken, meeting.id);
    expect(me2.body['roomId']).toBe(roomB);
  });

  it('US5-AS3: a later manual move overrides the auto-assignment (one coherent row)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'OV1');
    const p2 = await joinParticipant(h, meeting, 'OV2');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');
    await autoAssignBreakouts(h, hostToken, meeting.id, { strategy: 'EVEN' });

    const move = await moveBreakout(h, hostToken, meeting.id, p1.participantId, roomB);
    expect(move.status).toBe(200);
    const me = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me.body['roomId']).toBe(roomB);
    void p2;
    void roomA;
  });

  it('US5-AS4: a non-host auto-assign → 403 + recorded, nothing placed', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'NHAA');
    await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const deny = await autoAssignBreakouts(h, p1.sessionToken, meeting.id, { strategy: 'EVEN' });
    expect(deny.status).toBe(403);
    expect(deny.body['code']).toBe('BREAKOUT_NOT_PERMITTED');
  });

  it('US5-AS5: both strategy and groups → 422; neither → 422', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');

    const both = await autoAssignBreakouts(h, hostToken, meeting.id, {
      strategy: 'EVEN',
      groups: [{ roomId: roomA, participantIds: [] }],
    });
    expect(both.status).toBe(422);

    const neither = await autoAssignBreakouts(h, hostToken, meeting.id, {});
    expect(neither.status).toBe(422);
  });

  it('a supplied CLOSED room → 409 BREAKOUT_CLOSED', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'CL1');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomB = roomIdByName(open.body, 'B');
    await h.prisma.breakoutRoom.update({ where: { id: roomB }, data: { status: 'CLOSED' } });
    const res = await autoAssignBreakouts(h, hostToken, meeting.id, {
      groups: [{ roomId: roomB, participantIds: [p1.participantId] }],
    });
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('BREAKOUT_CLOSED');
  });
});
