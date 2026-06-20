import { describe, expect, it } from 'vitest';

import {
  atLeastLevel,
  type EffectiveLevel,
  isPermissionLevel,
  maxLevel,
  PERMISSION_LEVELS,
} from './levels';

/** UNIT (FR-009, FR-017): the level ladder ordering, atLeastLevel, and most-permissive resolution. */
describe('PermissionLevel ladder', () => {
  it('orders read < comment < write < admin', () => {
    expect(PERMISSION_LEVELS).toEqual(['read', 'comment', 'write', 'admin']);
    expect(atLeastLevel('admin', 'write')).toBe(true);
    expect(atLeastLevel('write', 'comment')).toBe(true);
    expect(atLeastLevel('comment', 'read')).toBe(true);
    expect(atLeastLevel('read', 'comment')).toBe(false);
    expect(atLeastLevel('read', 'admin')).toBe(false);
  });

  it('atLeastLevel is reflexive (a >= a) for every level incl. none', () => {
    for (const level of ['none', ...PERMISSION_LEVELS] as EffectiveLevel[]) {
      expect(atLeastLevel(level, level)).toBe(true);
    }
  });

  it('none is below every grantable level and above nothing', () => {
    for (const level of PERMISSION_LEVELS) {
      expect(atLeastLevel(level, 'none')).toBe(true);
      expect(atLeastLevel('none', level)).toBe(false);
    }
    expect(atLeastLevel('none', 'none')).toBe(true);
  });

  it('maxLevel resolves to the single most permissive (FR-017)', () => {
    expect(maxLevel(['read', 'write', 'comment'])).toBe('write');
    expect(maxLevel(['read', 'admin'])).toBe('admin');
    expect(maxLevel(['comment', 'comment'])).toBe('comment'); // ties resolve to that level
  });

  it('maxLevel of the empty set is none (no applicable grant ⇒ no access)', () => {
    expect(maxLevel([])).toBe('none');
    expect(maxLevel(['none', 'none'])).toBe('none');
    expect(maxLevel(['none', 'read'])).toBe('read');
  });

  it('isPermissionLevel guards the wire boundary', () => {
    expect(isPermissionLevel('write')).toBe(true);
    expect(isPermissionLevel('owner')).toBe(false);
    expect(isPermissionLevel('none')).toBe(false);
    expect(isPermissionLevel(42)).toBe(false);
  });
});
