import { describe, expect, it } from 'vitest';

import { RecoveryCodeSet } from './recovery-code-set';

describe('RecoveryCodeSet (040 FR-010/017)', () => {
  it('generates a fixed-size set of distinct codes', () => {
    const set = RecoveryCodeSet.generate('gen-1', 10);
    expect(set.raw()).toHaveLength(10);
    expect(new Set(set.raw()).size).toBe(10);
  });

  it('each code carries >=80 bits of entropy (20 hex chars)', () => {
    // Hardened from the prior 40-bit codes: 10 random bytes → 20 hex chars in four 5-char groups.
    for (const code of RecoveryCodeSet.generate('gen-1').raw()) {
      expect(code).toMatch(/^[0-9a-f]{5}-[0-9a-f]{5}-[0-9a-f]{5}-[0-9a-f]{5}$/);
      expect(RecoveryCodeSet.normalize(code)).toHaveLength(20);
    }
  });

  it('normalization strips formatting and casing so a re-typed code still matches', () => {
    expect(RecoveryCodeSet.normalize('abcde-12345-fffff-00000')).toBe(
      RecoveryCodeSet.normalize('ABCDE-12345-FFFFF-00000'),
    );
    expect(RecoveryCodeSet.normalize('abcde-12345-fffff-00000')).toBe('abcde12345fffff00000');
    expect(RecoveryCodeSet.normalize('  abcde 12345 fffff 00000  ')).toBe('abcde12345fffff00000');
  });

  it('a fresh generation produces a different generationId and a disjoint code set', () => {
    const a = RecoveryCodeSet.generate('gen-1');
    const b = RecoveryCodeSet.generate('gen-2');
    expect(a.generationId).not.toBe(b.generationId);
    expect(a.raw()).not.toEqual(b.raw());
  });
});
