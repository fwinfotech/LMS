import { describe, expect, it } from 'vitest';

import { SelectionModel } from './selection';

describe('SelectionModel', () => {
  it('toggles membership and is involutive (toggle twice = identity)', () => {
    const s0 = new SelectionModel();
    const s1 = s0.toggle('a');
    expect(s1.has('a')).toBe(true);
    const s2 = s1.toggle('a');
    expect(s2.has('a')).toBe(false);
    expect(s2.ids()).toEqual(s0.ids());
  });

  it('is immutable — ops return new models, original unchanged', () => {
    const s0 = new SelectionModel(['a']);
    const s1 = s0.with('b');
    expect(s0.ids()).toEqual(['a']);
    expect(s1.size).toBe(2);
  });

  it('with/without are no-ops when membership already matches (returns same instance)', () => {
    const s = new SelectionModel(['a']);
    expect(s.with('a')).toBe(s);
    expect(s.without('b')).toBe(s);
  });

  it('withMany unions ids', () => {
    expect(new SelectionModel(['a']).withMany(['b', 'c', 'a']).ids().sort()).toEqual(['a', 'b', 'c']);
  });

  it('prune drops ids that no longer exist (no ghost selection)', () => {
    const s = new SelectionModel(['a', 'b', 'c']).prune(['a', 'c']);
    expect(s.ids().sort()).toEqual(['a', 'c']);
  });

  it('cleared empties the selection', () => {
    expect(new SelectionModel(['a', 'b']).cleared().size).toBe(0);
  });
});
