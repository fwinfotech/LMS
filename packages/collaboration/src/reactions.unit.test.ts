import { describe, expect, it } from 'vitest';

import {
  aggregateReactions,
  foldReactions,
  groupReactionsByEmoji,
  type ReactionEdge,
} from './reactions';

const edge = (id: string, reactor: string, emoji: string, removed = false): ReactionEdge => ({
  id,
  reactor,
  emoji,
  removed,
});

describe('foldReactions (FR-019, FR-020)', () => {
  it('dedups to one element per (reactor, emoji, target)', () => {
    const out = foldReactions([edge('e1', 'a', '👍'), edge('e2', 'a', '👍')]);
    expect(out).toEqual([{ reactor: 'a', emoji: '👍' }]);
  });

  it('an observed-remove drops the element (count decrements)', () => {
    const out = foldReactions([edge('e1', 'a', '👍', true)]);
    expect(out).toEqual([]);
  });

  it('add-wins: a surviving add keeps the element present despite a removed sibling tag', () => {
    const out = foldReactions([edge('e1', 'a', '👍', true), edge('e2', 'a', '👍', false)]);
    expect(out).toEqual([{ reactor: 'a', emoji: '👍' }]);
  });

  it('is order-independent (byte-identical sorted output)', () => {
    const log = [edge('e1', 'b', '🎉'), edge('e2', 'a', '👍'), edge('e3', 'c', '👍')];
    const a = JSON.stringify(foldReactions(log));
    const b = JSON.stringify(foldReactions([...log].reverse()));
    expect(a).toBe(b);
  });
});

describe('groupReactionsByEmoji (FR-021, FR-023)', () => {
  it('groups by emoji with counts and sorted reactors', () => {
    const groups = groupReactionsByEmoji([
      { reactor: 'b', emoji: '👍' },
      { reactor: 'a', emoji: '👍' },
      { reactor: 'c', emoji: '🎉' },
    ]);
    expect(groups).toEqual([
      { emoji: '🎉', count: 1, reactors: ['c'] },
      { emoji: '👍', count: 2, reactors: ['a', 'b'] },
    ]);
  });

  it('aggregateReactions folds then groups', () => {
    const groups = aggregateReactions([edge('e1', 'a', '👍'), edge('e2', 'a', '👍'), edge('e3', 'b', '👍', true)]);
    expect(groups).toEqual([{ emoji: '👍', count: 1, reactors: ['a'] }]);
  });
});
