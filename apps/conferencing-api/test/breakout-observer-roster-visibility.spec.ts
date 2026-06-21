/**
 * T045 — US4 (CRITICAL PATH [no-invisible-observation], SC-005, FR-016): the no-
 * invisible-observation invariant isolated. An OBSERVER BreakoutMembership row is
 * ALWAYS included in the breakout's roomMembers projection (the mapper never omits an
 * OBSERVER). A host cannot be in a breakout's media without appearing in its roster —
 * the structural proof that observation is never silent.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { toRoomMember } from '../src/breakout/breakout.mappers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getMyPlacement,
  observeBreakout,
  openBreakouts,
  roomIdByName,
} from './breakout-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('breakout observer roster visibility (T045, SC-005/FR-016)', () => {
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

  it('the mapper never omits an OBSERVER from a roster projection', () => {
    const member = toRoomMember({
      participantId: 'p-1',
      role: 'OBSERVER',
      displayName: 'Watcher',
      resolvedIdentityKey: 'acct:1',
    });
    expect(member.role).toBe('OBSERVER');
    expect(member.participantId).toBe('p-1');
  });

  it('an observe-joined host appears in the members roomMembers (visible)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const m1 = await joinParticipant(h, meeting, 'SeenBy');
    const open = await openBreakouts(h, hostToken, meeting.id, [
      { name: 'Visible' },
      { name: 'Other' },
    ]);
    const room = roomIdByName(open.body, 'Visible');
    await assignToBreakout(h, hostToken, meeting.id, m1.participantId, room);
    await observeBreakout(h, hostToken, meeting.id, room);

    // From the member's view, the observer is present in the roster.
    const me = await getMyPlacement(h, m1.sessionToken, meeting.id);
    const roster = me.body['roomMembers'] as { role: string }[];
    expect(roster.some((r) => r.role === 'OBSERVER')).toBe(true);

    // The DB confirms a roster-visible OBSERVER row exists for that room.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const observers = await h.prisma.breakoutMembership.count({
      where: { breakoutSessionId: breakout.id, roomId: room, role: 'OBSERVER', leftAt: null },
    });
    expect(observers).toBeGreaterThanOrEqual(1);
  });
});
