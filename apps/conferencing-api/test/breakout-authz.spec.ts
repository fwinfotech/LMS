/**
 * T087 — CRITICAL PATH (SC-011, FR-004): default-deny across EVERY breakout control
 * (open / create-room / assign / move / return-all / auto-assign / set-timer /
 * extend-timer / clear-timer / observe). A non-permitted attempt (a non-host
 * participant token) is blocked with a clear reason and recorded; observe by a plain
 * participant is BREAKOUT_OBSERVE_NOT_PERMITTED; state is unchanged. Structured around
 * the full control list so a future new control without a default-deny gate surfaces.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  autoAssignBreakouts,
  clearBreakoutTimer,
  createBreakoutRoom,
  extendBreakoutTimer,
  moveBreakout,
  observeBreakout,
  openBreakouts,
  returnAllBreakouts,
  roomIdByName,
  setBreakoutTimer,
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

describe('breakout default-deny across every control (T087, SC-011/FR-004)', () => {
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

  it('every host-only control refuses a non-host participant token (403) + records a denial', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Attacker');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await setBreakoutTimer(h, hostToken, meeting.id, 300); // so extend/clear have a timer

    const token = p1.sessionToken;
    const m = meeting.id;
    const calls: {
      name: string;
      run: () => Promise<{ status: number; body: Record<string, unknown> }>;
      code: string;
    }[] = [
      {
        name: 'open',
        run: () => openBreakouts(h, token, m, [{ name: 'X' }, { name: 'Y' }]),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'create-room',
        run: () => createBreakoutRoom(h, token, m, 'Z'),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'assign',
        run: () => assignToBreakout(h, token, m, p1.participantId, roomA),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'move',
        run: () => moveBreakout(h, token, m, p1.participantId, roomA),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'auto-assign',
        run: () => autoAssignBreakouts(h, token, m, { strategy: 'EVEN' }),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'return-all',
        run: () => returnAllBreakouts(h, token, m),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'set-timer',
        run: () => setBreakoutTimer(h, token, m, 300),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'extend-timer',
        run: () => extendBreakoutTimer(h, token, m, 60),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'clear-timer',
        run: () => clearBreakoutTimer(h, token, m),
        code: 'BREAKOUT_NOT_PERMITTED',
      },
      {
        name: 'observe',
        run: () => observeBreakout(h, token, m, roomA),
        code: 'BREAKOUT_OBSERVE_NOT_PERMITTED',
      },
    ];

    for (const call of calls) {
      const res = await call.run();
      expect(res.status, `${call.name} must be 403`).toBe(403);
      expect(res.body['code'], `${call.name} code`).toBe(call.code);
    }

    // The denials were recorded (breakout.action_denied), and the breakout is intact.
    const denied = await findAuditEvents(h, {
      action: 'breakout.action_denied',
      organizationId: org.orgId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(calls.length);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    expect(breakout.status).toBe('OPEN');
    // No membership was created by the denied assign/move/observe/auto-assign.
    const memberships = await h.prisma.breakoutMembership.count({
      where: { breakoutSessionId: breakout.id },
    });
    expect(memberships).toBe(0);
  });
});
