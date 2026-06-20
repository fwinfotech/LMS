import { describe, expect, it } from 'vitest';

import { type ActivityEvent, type CanReadNode, eventKey, produce, toNotificationEvent } from './producer';

const allowAll: CanReadNode = () => true;

const baseEvent = (over: Partial<ActivityEvent> = {}): ActivityEvent => ({
  workspaceId: 'W1',
  actorId: 'bob',
  kind: 'mention',
  sourceId: 'comment-1',
  sourceChange: 'comment-1@v1',
  candidates: ['alice'],
  at: '2026-06-21T10:00:00.000Z',
  summary: 'Bob mentioned you',
  ...over,
});

describe('producer.produce — candidate resolution + eligibility (T009)', () => {
  it('produces one notification per eligible candidate, carrying the event workspace', () => {
    const out = produce(baseEvent({ candidates: ['alice', 'carol'] }), allowAll);
    expect(out).toHaveLength(2);
    expect(out.map((n) => n.recipientId).sort()).toEqual(['alice', 'carol']);
    expect(out.every((n) => n.workspaceId === 'W1')).toBe(true);
    expect(out[0]!.summary).toBe('Bob mentioned you');
  });

  it('EXCLUDES the actor from being notified about their own action (FR-002)', () => {
    const out = produce(baseEvent({ candidates: ['bob'] }), allowAll);
    expect(out).toHaveLength(0);
  });

  it('produces nothing when the only candidate is the actor (edge case "No qualifying recipient")', () => {
    const out = produce(baseEvent({ actorId: 'alice', candidates: ['alice'] }), allowAll);
    expect(out).toEqual([]);
  });

  it('drops a candidate who cannot read the source node (FR-003)', () => {
    const canRead: CanReadNode = (recipient) => recipient !== 'carol';
    const out = produce(baseEvent({ candidates: ['alice', 'carol'] }), canRead);
    expect(out.map((n) => n.recipientId)).toEqual(['alice']);
  });

  it('is set-like: a duplicated candidate (double-subscribe / mention storm) yields one notification', () => {
    const out = produce(baseEvent({ candidates: ['alice', 'alice', 'alice'] }), allowAll);
    expect(out).toHaveLength(1);
  });

  it('defaults importance to normal and threads kind through (FR-005)', () => {
    const out = produce(baseEvent({ kind: 'assignment' }), allowAll);
    expect(out[0]!.importance).toBe('normal');
    expect(out[0]!.kind).toBe('assignment');
  });

  it('honors an explicit importance (e.g. urgent)', () => {
    const out = produce(baseEvent({ importance: 'urgent' }), allowAll);
    expect(out[0]!.importance).toBe('urgent');
  });
});

describe('producer dedup key — stability across identical inputs (T009, FR-004)', () => {
  it('produces the SAME dedup key for the same logical event + recipient', () => {
    const a = produce(baseEvent(), allowAll)[0]!;
    const b = produce(baseEvent(), allowAll)[0]!;
    expect(a.dedupKey).toBe(b.dedupKey);
  });

  it('produces DIFFERENT keys for different recipients of the same event', () => {
    const out = produce(baseEvent({ candidates: ['alice', 'carol'] }), allowAll);
    expect(out[0]!.dedupKey).not.toBe(out[1]!.dedupKey);
  });

  it('produces DIFFERENT keys for a different source change (a new edit is a new event)', () => {
    const v1 = eventKey({ actorId: 'bob', sourceId: 'c1', kind: 'mention', sourceChange: 'c1@v1' }, 'alice');
    const v2 = eventKey({ actorId: 'bob', sourceId: 'c1', kind: 'mention', sourceChange: 'c1@v2' }, 'alice');
    expect(v1).not.toBe(v2);
  });

  it('a literal pipe in a field cannot forge a key collision', () => {
    const k1 = eventKey({ actorId: 'a|b', sourceId: 'c', kind: 'mention', sourceChange: 'x' }, 'r');
    const k2 = eventKey({ actorId: 'a', sourceId: 'b|c', kind: 'mention', sourceChange: 'x' }, 'r');
    expect(k1).not.toBe(k2);
  });
});

describe('producer → engine lift (toNotificationEvent)', () => {
  it('lifts a produced notification into the decide() NotificationEvent shape with the chosen channel', () => {
    const p = produce(baseEvent(), allowAll)[0]!;
    const ev = toNotificationEvent(p, 'email');
    expect(ev).toEqual({ id: p.dedupKey, importance: 'normal', channel: 'email', at: p.at });
  });
});
