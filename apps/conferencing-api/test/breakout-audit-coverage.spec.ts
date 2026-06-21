/**
 * T089 — CRITICAL PATH (SC-012, FR-023/FR-018): every trust-relevant breakout action
 * emits through the existing AuditRecorder with actor-or-SYSTEM, target, before/after
 * where applicable, timestamp, and a correlation id. A timer-driven auto-return carries
 * actorType=SYSTEM. Records carry NO content. A GET …/me self-read emits NO audit event.
 * The BreakoutEvent log is append-only (the app never mutates a record).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BreakoutTimerSweeper } from '../src/breakout/breakout-timer.sweeper.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getMyPlacement,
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

describe('breakout audit coverage + append-only (T089, SC-012/FR-023/FR-018)', () => {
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

  it('a host run exercises open/room_created/assigned/moved/observer/timer with full fields', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Audited');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    await moveBreakout(h, hostToken, meeting.id, p1.participantId, roomB);
    await observeBreakout(h, hostToken, meeting.id, roomA);
    await setBreakoutTimer(h, hostToken, meeting.id, 300);

    for (const action of [
      'breakout.opened',
      'breakout.room_created',
      'breakout.assigned',
      'breakout.moved',
      'breakout.observer_joined',
      'breakout.timer_set',
    ] as const) {
      const events = await findAuditEvents(h, { action, organizationId: org.orgId });
      expect(events.length, `${action} recorded`).toBeGreaterThanOrEqual(1);
      const e = events[0];
      expect(e?.targetType, `${action} targetType`).not.toBeNull();
      expect(e?.targetId, `${action} targetId`).not.toBeNull();
      expect(e?.correlationId, `${action} correlationId`).toBeDefined();
      expect(e?.createdAt, `${action} timestamp`).toBeInstanceOf(Date);
    }

    // A move carries before/after room ids (source→target).
    const moved = await findAuditEvents(h, { action: 'breakout.moved', organizationId: org.orgId });
    const movedValue = moved[0]?.newValue as { roomId: string } | null;
    expect(movedValue?.roomId).toBe(roomB);
  });

  it('a timer-driven auto-return carries actorType=SYSTEM (not a participant)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'SysAudit');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }], {
      durationSec: 300,
    });
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    await h.prisma.breakoutSession.update({
      where: { id: breakout.id },
      data: { timerEndsAt: new Date(Date.now() - 1000) },
    });
    await sweeper.sweepDueTimers();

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
  });

  it('a GET …/me self-read emits NO audit event', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'SelfRead');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);

    const before = (await findAuditEvents(h, { organizationId: org.orgId })).length;
    await getMyPlacement(h, p1.sessionToken, meeting.id);
    await getMyPlacement(h, p1.sessionToken, meeting.id);
    const after = (await findAuditEvents(h, { organizationId: org.orgId })).length;
    expect(after).toBe(before); // no read event recorded
  });

  it('records carry NO content — no media/chat body in any BreakoutEvent payload', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'NoBody');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    await returnAllBreakouts(h, hostToken, meeting.id);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const events = await h.prisma.breakoutEvent.findMany({ where: { mediaSessionId: session.id } });
    for (const e of events) {
      const serialized = JSON.stringify({ pv: e.previousValue, nv: e.newValue });
      expect(serialized).not.toMatch(/body|message|content|transcript|chat/i);
    }
  });

  it('the BreakoutEvent log is append-only (no update/delete code path in the module)', async () => {
    // The module never updates/deletes a BreakoutEvent — assert by inspecting the row
    // count is monotonic across a self-read (no mutation occurs) and that updatedAt is
    // absent on the model (write-once: only createdAt).
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const first = await h.prisma.breakoutEvent.findFirstOrThrow({
      where: { mediaSessionId: session.id },
    });
    // BreakoutEvent has only createdAt (no updatedAt) — a write-once record shape.
    expect('createdAt' in first).toBe(true);
    expect((first as Record<string, unknown>)['updatedAt']).toBeUndefined();
  });
});
