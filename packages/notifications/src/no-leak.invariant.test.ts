import { describe, expect, it } from 'vitest';

import { type ActivityEvent, type CanReadNode, produce } from './producer';

/**
 * INV-051-A (no-leak / self-notify) — producer level (T013).
 *
 * The producer creates a notification for a recipient IFF:
 *   (a) the recipient is NOT the actor (never self-notify),
 *   (b) the recipient CAN READ the source node (no notification leaks a node the recipient can't see),
 *   (c) the produced row carries the recipient's own `workspace_id` (the event's workspace).
 *
 * Guards Principle II (workspace isolation) and Principle III (authorization). The route-boundary
 * re-assertion lives with the NestJS notifications port (apps/api workspace module + its proof tests).
 */
describe('INV-051-A: no-leak / self-notify (producer)', () => {
  // A generated read-permission oracle: W1 members can read W1 sources; a forbidden set is denied.
  const forbidden = new Set<string>(['mallory']);
  const canRead: CanReadNode = (recipientId) => !forbidden.has(recipientId);

  const event = (over: Partial<ActivityEvent> = {}): ActivityEvent => ({
    workspaceId: 'W1',
    actorId: 'bob',
    kind: 'mention',
    sourceId: 'src-1',
    sourceChange: 'src-1@v1',
    candidates: ['alice', 'bob', 'mallory', 'carol'],
    at: '2026-06-21T10:00:00.000Z',
    summary: 's',
    ...over,
  });

  it('creates a notification for a recipient IFF recipient≠actor AND canReadNode (the biconditional)', () => {
    const candidates = ['alice', 'bob', 'mallory', 'carol'];
    const out = produce(event({ candidates }), canRead);
    const produced = new Set(out.map((n) => n.recipientId));

    for (const c of candidates) {
      const eligible = c !== 'bob' && canRead(c, 'src-1');
      expect(produced.has(c)).toBe(eligible);
    }
    // Concretely: alice + carol only (bob is the actor, mallory cannot read).
    expect([...produced].sort()).toEqual(['alice', 'carol']);
  });

  it('NEVER produces a row for the actor, under any candidate ordering', () => {
    for (const candidates of [
      ['bob', 'alice'],
      ['alice', 'bob'],
      ['bob', 'bob'],
    ]) {
      const out = produce(event({ candidates }), canRead);
      expect(out.some((n) => n.recipientId === 'bob')).toBe(false);
    }
  });

  it('NEVER produces a row for a recipient who cannot read the source node', () => {
    const out = produce(event(), canRead);
    expect(out.some((n) => n.recipientId === 'mallory')).toBe(false);
  });

  it('every produced row carries the recipient`s own workspace_id — no W2 row for a W1 event', () => {
    const out = produce(event({ workspaceId: 'W1', candidates: ['alice', 'carol'] }), canRead);
    expect(out.every((n) => n.workspaceId === 'W1')).toBe(true);
    // There is no path by which a W1 event yields any non-W1 workspace_id.
    expect(out.some((n) => n.workspaceId !== 'W1')).toBe(false);
  });

  it('a forbidden recipient is dropped even when they are the SOLE candidate (no silent leak)', () => {
    const out = produce(event({ candidates: ['mallory'] }), canRead);
    expect(out).toEqual([]);
  });
});
