/**
 * T056 — US6 (CRITICAL PATH, SC-008, FR-012/FR-013): the sweeper is invoked DIRECTLY
 * (no @Cron wait; BREAKOUT_TIMER_SWEEP_ENABLED=false). Server-authoritative countdown
 * (GET …/me reports remainingSec); closing-warning once with grace (warningEmittedAt
 * guard); auto-return on expiry (the shared returnAll, reason timer_expired, SYSTEM
 * actor); idempotent/exactly-once (a re-run/missed tick neither double-returns nor
 * re-opens); extend delays + clear keeps open; extend-with-no-timer → 409; non-host
 * timer ops → 403.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BreakoutTimerSweeper } from '../src/breakout/breakout-timer.sweeper.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  clearBreakoutTimer,
  extendBreakoutTimer,
  getMyPlacement,
  openBreakouts,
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

describe('US6 breakout timed auto-return (T056, SC-008)', () => {
  let h: Harness;
  let org: TestOrg;
  let sweeper: BreakoutTimerSweeper;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
    sweeper = h.app.get(BreakoutTimerSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  /** Helper: open breakouts with a member assigned + a timer set at open. */
  async function openWithTimer(durationSec: number) {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Timed');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }], {
      durationSec,
    });
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    return { meeting, hostToken, p1, breakout };
  }

  it('US6-AS1: a timer set at open carries timerEndsAt + GET …/me reports remainingSec', async () => {
    const { meeting, p1, breakout } = await openWithTimer(300);
    expect(breakout.timerEndsAt).not.toBeNull();
    expect(breakout.closingWarningAt).not.toBeNull();
    const me = await getMyPlacement(h, p1.sessionToken, meeting.id);
    const timer = me.body['timer'] as { remainingSec: number } | null;
    expect(timer).not.toBeNull();
    expect(timer?.remainingSec).toBeGreaterThan(0);
  });

  it('US6-AS2: closing-warning fires once (grace) before expiry; a second sweep does not re-warn', async () => {
    const { meeting, breakout } = await openWithTimer(300);
    // Advance the clock past closingWarningAt (but before timerEndsAt).
    await h.prisma.breakoutSession.update({
      where: { id: breakout.id },
      data: { closingWarningAt: new Date(Date.now() - 1000) },
    });
    const before = realtime.breakoutClosingWarnings.filter(
      (w) => w.meetingId === meeting.id,
    ).length;
    await sweeper.sweepDueTimers();
    const after = realtime.breakoutClosingWarnings.filter((w) => w.meetingId === meeting.id).length;
    expect(after).toBe(before + 1);
    // warningEmittedAt is set → a second sweep does not re-warn.
    const reloaded = await h.prisma.breakoutSession.findUniqueOrThrow({
      where: { id: breakout.id },
    });
    expect(reloaded.warningEmittedAt).not.toBeNull();
    await sweeper.sweepDueTimers();
    const after2 = realtime.breakoutClosingWarnings.filter(
      (w) => w.meetingId === meeting.id,
    ).length;
    expect(after2).toBe(after);
  });

  it('US6-AS3/AS4: auto-return on expiry (SYSTEM) — exactly-once across a re-run', async () => {
    const { meeting, p1, breakout } = await openWithTimer(300);
    // Advance past timerEndsAt.
    await h.prisma.breakoutSession.update({
      where: { id: breakout.id },
      data: { timerEndsAt: new Date(Date.now() - 1000) },
    });
    const r1 = await sweeper.sweepDueTimers();
    expect(r1.returned).toBeGreaterThanOrEqual(1);

    const reloaded = await h.prisma.breakoutSession.findUniqueOrThrow({
      where: { id: breakout.id },
    });
    expect(reloaded.status).toBe('CLOSED');
    const me = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me.body['roomId']).toBeNull();
    expect(me.body['breakoutSessionId']).toBeNull();

    // The SYSTEM timer_expired + returned_all + closed recorded.
    const expired = await findAuditEvents(h, {
      action: 'breakout.timer_expired',
      organizationId: org.orgId,
    });
    expect(expired.some((e) => e.actorType === 'SYSTEM')).toBe(true);
    const returnedAll = await findAuditEvents(h, {
      action: 'breakout.returned_all',
      organizationId: org.orgId,
    });
    expect(returnedAll.some((e) => e.actorType === 'SYSTEM')).toBe(true);

    // A second sweep is a no-op (0 returned; no double-return, no re-open).
    const r2 = await sweeper.sweepDueTimers();
    const timerExpiredCount = await h.prisma.breakoutEvent.count({
      where: { breakoutSessionId: breakout.id, eventType: 'TIMER_EXPIRED' },
    });
    expect(timerExpiredCount).toBe(1);
    expect(r2.returned).toBe(0);
    const stillClosed = await h.prisma.breakoutSession.findUniqueOrThrow({
      where: { id: breakout.id },
    });
    expect(stillClosed.status).toBe('CLOSED');
  });

  it('US6-AS5: extend delays auto-return to the new timerEndsAt (no premature return)', async () => {
    const { meeting, hostToken, breakout } = await openWithTimer(60);
    // Extend so timerEndsAt is well in the future.
    const ext = await extendBreakoutTimer(h, hostToken, meeting.id, 600);
    expect(ext.status).toBe(200);
    const extended = await h.prisma.breakoutSession.findUniqueOrThrow({
      where: { id: breakout.id },
    });
    expect(extended.timerEndsAt!.getTime()).toBeGreaterThan(Date.now());
    // A sweep now does NOT return (the new instant is in the future).
    const r = await sweeper.sweepDueTimers();
    void r;
    const stillOpen = await h.prisma.breakoutSession.findUniqueOrThrow({
      where: { id: breakout.id },
    });
    expect(stillOpen.status).toBe('OPEN');
    const tExtended = await findAuditEvents(h, {
      action: 'breakout.timer_extended',
      organizationId: org.orgId,
    });
    expect(tExtended.length).toBeGreaterThanOrEqual(1);
  });

  it('US6-AS5b: a set timer records breakout.timer_set; clear keeps breakouts open with no auto-return', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await joinParticipant(h, meeting, 'TS');
    await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const set = await setBreakoutTimer(h, hostToken, meeting.id, 300);
    expect(set.status).toBe(200);
    const tSet = await findAuditEvents(h, {
      action: 'breakout.timer_set',
      organizationId: org.orgId,
    });
    expect(tSet.length).toBeGreaterThanOrEqual(1);

    const clear = await clearBreakoutTimer(h, hostToken, meeting.id);
    expect(clear.status).toBe(200);
    expect(clear.body['timer']).toBeNull();
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    expect(breakout.timerEndsAt).toBeNull();
    // The sweeper does not return an untimed session.
    await sweeper.sweepDueTimers();
    const stillOpen = await h.prisma.breakoutSession.findUniqueOrThrow({
      where: { id: breakout.id },
    });
    expect(stillOpen.status).toBe('OPEN');
  });

  it('extend with no timer → 409 BREAKOUT_NO_TIMER; non-host timer ops → 403', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'NoTimer');
    await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);

    const ext = await extendBreakoutTimer(h, hostToken, meeting.id, 60);
    expect(ext.status).toBe(409);
    expect(ext.body['code']).toBe('BREAKOUT_NO_TIMER');

    const deny = await setBreakoutTimer(h, p1.sessionToken, meeting.id, 300);
    expect(deny.status).toBe(403);
    expect(deny.body['code']).toBe('BREAKOUT_NOT_PERMITTED');
  });

  it('US6 parent-ended: the sweeper closes a breakout whose parent MediaSession ended', async () => {
    const { meeting, breakout } = await openWithTimer(3600);
    // End the parent session.
    await h.prisma.mediaSession.updateMany({
      where: { meetingId: meeting.id },
      data: { endedAt: new Date() },
    });
    await sweeper.sweepDueTimers();
    const reloaded = await h.prisma.breakoutSession.findUniqueOrThrow({
      where: { id: breakout.id },
    });
    expect(reloaded.status).toBe('CLOSED');
    expect(reloaded.closedReason).toBe('parent_ended');
  });
});
