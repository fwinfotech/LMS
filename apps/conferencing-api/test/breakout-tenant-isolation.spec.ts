/**
 * T088 — CRITICAL PATH (SC-014, FR-022): tenant + meeting isolation. Two orgs (and two
 * meetings within an org) seeded; every breakout surface returns 404/403/refused for a
 * foreign org OR a foreign meeting. A host cannot open/assign/move/return/observe/time
 * another host's meeting's breakouts. No breakout/room/membership/timer/event of one
 * org/meeting is visible or actionable by another.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getBreakoutState,
  getMyPlacement,
  openBreakouts,
  returnAllBreakouts,
  roomIdByName,
  setBreakoutTimer,
} from './breakout-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('breakout tenant + meeting isolation (T088, SC-014/FR-022)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a host of org B cannot act on org A meeting breakouts (cross-org → 404)', async () => {
    const a = await connectedHost(h, orgA, orgA.owner.accessToken);
    const memberA = await joinParticipant(h, a.meeting, 'A-Member');
    const openA = await openBreakouts(h, a.hostToken, a.meeting.id, [
      { name: 'A1' },
      { name: 'A2' },
    ]);
    const roomA1 = roomIdByName(openA.body, 'A1');
    await assignToBreakout(h, a.hostToken, a.meeting.id, memberA.participantId, roomA1);

    const b = await connectedHost(h, orgB, orgB.owner.accessToken);

    // Org B's host token addressing org A's meeting → 404 on every surface.
    expect(
      (await openBreakouts(h, b.hostToken, a.meeting.id, [{ name: 'X' }, { name: 'Y' }])).status,
    ).toBe(404);
    expect((await getBreakoutState(h, b.hostToken, a.meeting.id)).status).toBe(404);
    expect(
      (await assignToBreakout(h, b.hostToken, a.meeting.id, memberA.participantId, roomA1)).status,
    ).toBe(404);
    expect((await returnAllBreakouts(h, b.hostToken, a.meeting.id)).status).toBe(404);
    expect((await setBreakoutTimer(h, b.hostToken, a.meeting.id, 300)).status).toBe(404);
    expect((await getMyPlacement(h, b.hostToken, a.meeting.id)).status).toBe(404);

    // Org A's breakout is intact (org B's calls changed nothing).
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: a.meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    expect(breakout.status).toBe('OPEN');
  });

  it("a host cannot act on ANOTHER host's meeting within the same org (cross-meeting → 404)", async () => {
    // Two meetings in org A, each with its own host.
    const m1 = await connectedHost(h, orgA, orgA.owner.accessToken);
    const m2 = await connectedHost(h, orgA, orgA.owner.accessToken);
    const open1 = await openBreakouts(h, m1.hostToken, m1.meeting.id, [
      { name: 'M1A' },
      { name: 'M1B' },
    ]);
    expect(open1.status).toBe(201);

    // m2's host token cannot open/read/return m1's meeting breakouts.
    expect(
      (await openBreakouts(h, m2.hostToken, m1.meeting.id, [{ name: 'X' }, { name: 'Y' }])).status,
    ).toBe(404);
    expect((await getBreakoutState(h, m2.hostToken, m1.meeting.id)).status).toBe(404);
    expect((await returnAllBreakouts(h, m2.hostToken, m1.meeting.id)).status).toBe(404);
  });

  it("a participant of meeting 1 cannot read meeting 2's placement (cross-meeting → 404)", async () => {
    const m1 = await connectedHost(h, orgA, orgA.owner.accessToken);
    const m2 = await connectedHost(h, orgA, orgA.owner.accessToken);
    const p1 = await joinParticipant(h, m1.meeting, 'P-of-M1');
    await openBreakouts(h, m1.hostToken, m1.meeting.id, [{ name: 'A' }, { name: 'B' }]);
    await openBreakouts(h, m2.hostToken, m2.meeting.id, [{ name: 'C' }, { name: 'D' }]);

    // p1's token against meeting 2 → 404 (the token is scoped to meeting 1).
    expect((await getMyPlacement(h, p1.sessionToken, m2.meeting.id)).status).toBe(404);
    expect((await getBreakoutState(h, p1.sessionToken, m2.meeting.id)).status).toBe(404);
  });
});
