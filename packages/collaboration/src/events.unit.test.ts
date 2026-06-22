import { describe, expect, it } from 'vitest';

import { buildFollowerEvents, buildMentionEvents } from './events';

describe('buildMentionEvents (FR-008, FR-017, SC-002)', () => {
  it('builds exactly one event per resolved recipient with a stable dedup key', () => {
    const events = buildMentionEvents({
      workspaceId: 'w1',
      commentId: 'c1',
      actorId: 'a',
      recipients: ['b', 'c'],
    });
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.dedupKey)).toEqual(['mention:c1:b', 'mention:c1:c']);
    expect(events.every((e) => e.reason === 'mention')).toBe(true);
  });

  it('suppresses a self-mention (the actor is never a recipient)', () => {
    const events = buildMentionEvents({
      workspaceId: 'w1',
      commentId: 'c1',
      actorId: 'a',
      recipients: ['a', 'b'],
    });
    expect(events.map((e) => e.recipientId)).toEqual(['b']);
  });

  it('de-dups duplicate recipients', () => {
    const events = buildMentionEvents({
      workspaceId: 'w1',
      commentId: 'c1',
      actorId: 'a',
      recipients: ['b', 'b'],
    });
    expect(events).toHaveLength(1);
  });

  it('produces identical dedup keys across two runs (idempotent enqueue)', () => {
    const mk = () => buildMentionEvents({ workspaceId: 'w1', commentId: 'c1', actorId: 'a', recipients: ['b'] });
    expect(mk()[0]!.dedupKey).toBe(mk()[0]!.dedupKey);
  });
});

describe('buildFollowerEvents (FR-015, FR-016, FR-017)', () => {
  it('builds one event per follower keyed by (activity, recipient), actor suppressed', () => {
    const events = buildFollowerEvents({
      workspaceId: 'w1',
      targetId: 't1',
      actorId: 'a',
      recipients: ['a', 'b', 'c'],
      activityId: 'act-1',
      activityKind: 'comment',
    });
    expect(events.map((e) => e.recipientId)).toEqual(['b', 'c']);
    expect(events.map((e) => e.dedupKey)).toEqual(['follow:act-1:b', 'follow:act-1:c']);
  });
});
