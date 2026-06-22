import { describe, expect, it } from 'vitest';

import { parseMentionHandles, reconcileMentions, resolveMentions } from './mentions';

describe('parseMentionHandles (FR-007)', () => {
  it('extracts distinct handles in first-appearance order', () => {
    expect(parseMentionHandles('hey @alice and @bob, also @alice again')).toEqual(['alice', 'bob']);
  });

  it('is case-insensitive for de-dup but keeps the first casing', () => {
    expect(parseMentionHandles('@Alice @alice')).toEqual(['Alice']);
  });

  it('supports dotted/handle chars and ignores a bare @', () => {
    expect(parseMentionHandles('@a.b-c_d and @ nothing')).toEqual(['a.b-c_d']);
  });

  it('returns nothing for a body with no mentions', () => {
    expect(parseMentionHandles('plain text email@example not a mention via space')).toEqual(['example']);
  });
});

describe('resolveMentions (FR-007, FR-012)', () => {
  const members: Record<string, string> = { alice: 'acct-a', bob: 'acct-b', alias: 'acct-a' };
  const resolveHandle = (h: string): string | null => members[h.toLowerCase()] ?? null;

  it('resolves handles to distinct account ids (one edge per member)', () => {
    const r = resolveMentions(['alice', 'bob'], resolveHandle);
    expect(r.resolved).toEqual(['acct-a', 'acct-b']);
    expect(r.unresolved).toEqual([]);
  });

  it('de-dups two handles that map to the same member', () => {
    const r = resolveMentions(['alice', 'alias'], resolveHandle);
    expect(r.resolved).toEqual(['acct-a']);
  });

  it('reports unresolved (non-member) references without an edge', () => {
    const r = resolveMentions(['alice', 'ghost'], resolveHandle);
    expect(r.resolved).toEqual(['acct-a']);
    expect(r.unresolved).toEqual(['ghost']);
  });
});

describe('reconcileMentions (FR-011)', () => {
  it('adds new members and removes deleted ones on edit', () => {
    expect(reconcileMentions(['a', 'b'], ['b', 'c'])).toEqual({ toAdd: ['c'], toRemove: ['a'] });
  });

  it('is a no-op when the sets already match (no edge churn / no spurious notifications)', () => {
    expect(reconcileMentions(['a', 'b'], ['b', 'a'])).toEqual({ toAdd: [], toRemove: [] });
  });

  it('handles a first-time mention (empty current)', () => {
    expect(reconcileMentions([], ['a', 'b'])).toEqual({ toAdd: ['a', 'b'], toRemove: [] });
  });

  it('handles a full removal (empty desired)', () => {
    expect(reconcileMentions(['a', 'b'], [])).toEqual({ toAdd: [], toRemove: ['a', 'b'] });
  });
});
