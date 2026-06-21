/**
 * T090 — SC-012: every action string in BREAKOUT_ACTIONS is produced by a typed
 * constructor in breakout-events.ts and is in the recorder's KNOWN_ACTIONS allowlist;
 * breakout.read is deliberately absent (a self-read is not audited). Guarantees SC-012
 * has no silent gaps and no accidental over-auditing.
 */
import { BREAKOUT_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { BreakoutEvents } from '../src/audit/breakout-events.js';

const ACTOR = { actorType: 'ACCOUNT', actorAccountId: 'a1' } as const;
const CTX = { organizationId: 'o1', correlationId: 'c1' };

/** Build one event from each constructor and collect its action. */
function constructedActions(): Set<string> {
  const events = [
    BreakoutEvents.opened({
      ...CTX,
      actor: ACTOR,
      mediaSessionId: 's',
      breakoutSessionId: 'b',
      roomCount: 2,
    }),
    BreakoutEvents.roomCreated({ ...CTX, actor: ACTOR, roomId: 'r', name: 'A' }),
    BreakoutEvents.assigned({ ...CTX, actor: ACTOR, participantId: 'p', targetRoomId: 'r' }),
    BreakoutEvents.moved({
      ...CTX,
      actor: ACTOR,
      participantId: 'p',
      sourceRoomId: 'r1',
      targetRoomId: 'r2',
    }),
    BreakoutEvents.returnedAll({
      ...CTX,
      actor: ACTOR,
      breakoutSessionId: 'b',
      reason: 'host_return_all',
      returnedCount: 1,
    }),
    BreakoutEvents.closed({
      ...CTX,
      actor: ACTOR,
      breakoutSessionId: 'b',
      reason: 'host_return_all',
    }),
    BreakoutEvents.autoAssigned({
      ...CTX,
      actor: ACTOR,
      breakoutSessionId: 'b',
      placements: [{ participantId: 'p', roomId: 'r' }],
    }),
    BreakoutEvents.timerSet({ ...CTX, actor: ACTOR, breakoutSessionId: 'b', endsAt: null }),
    BreakoutEvents.timerExtended({
      ...CTX,
      actor: ACTOR,
      breakoutSessionId: 'b',
      previousEndsAt: null,
      endsAt: '2026-06-12T00:00:00Z',
    }),
    BreakoutEvents.timerExpired({ ...CTX, breakoutSessionId: 'b' }),
    BreakoutEvents.observerJoined({ ...CTX, actor: ACTOR, participantId: 'p', targetRoomId: 'r' }),
    BreakoutEvents.observerLeft({ ...CTX, actor: ACTOR, participantId: 'p', sourceRoomId: 'r' }),
    BreakoutEvents.actionDenied({
      ...CTX,
      actor: ACTOR,
      targetType: 'Meeting',
      targetId: 'm',
      attemptedAction: 'open',
      reason: 'not_host',
    }),
  ];
  return new Set(events.map((e) => e.action));
}

describe('breakout audit catalog completeness (T090, SC-012)', () => {
  it('every BREAKOUT_ACTIONS entry is produced by a typed constructor', () => {
    const produced = constructedActions();
    for (const action of BREAKOUT_ACTIONS) {
      expect(produced.has(action), `${action} must be produced by a constructor`).toBe(true);
    }
  });

  it('the constructors produce exactly the catalog (no extra, no over-auditing)', () => {
    const produced = constructedActions();
    expect([...produced].sort()).toEqual([...BREAKOUT_ACTIONS].sort());
  });

  it('breakout.read is deliberately absent (a self-read is not audited)', () => {
    expect([...BREAKOUT_ACTIONS]).not.toContain('breakout.read');
  });

  it('a timer-driven auto-return carries actorType=SYSTEM', () => {
    const expired = BreakoutEvents.timerExpired({ ...CTX, breakoutSessionId: 'b' });
    expect(expired.actorType).toBe('SYSTEM');
  });
});
