import { ParseError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { validateRule } from './rule';

/** 057 FR-027 / SC-013: a malformed rule is rejected at definition time with precise line/col errors. */
describe('validateRule (057, FR-027)', () => {
  it('accepts a well-formed rule', () => {
    const r = validateRule({ name: 'old tasks', scopeQuery: 'tasks(filter: {status: "done"})', ageSeconds: 63072000 });
    expect(r.action).toBe('tombstone');
    expect(r.ageSeconds).toBe(63072000);
  });

  it('rejects a bad scope query with a precise line/col ParseError (never a raw throw)', () => {
    try {
      validateRule({ name: 'bad', scopeQuery: 'tasks( filter', ageSeconds: 100 });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      const pe = e as ParseError;
      expect(typeof pe.line).toBe('number');
      expect(typeof pe.column).toBe('number');
    }
  });

  it('rejects a non-positive / non-integer age threshold', () => {
    expect(() => validateRule({ name: 'x', scopeQuery: 'tasks()', ageSeconds: 0 })).toThrow(ParseError);
    expect(() => validateRule({ name: 'x', scopeQuery: 'tasks()', ageSeconds: -5 })).toThrow(ParseError);
    expect(() => validateRule({ name: 'x', scopeQuery: 'tasks()', ageSeconds: 1.5 })).toThrow(ParseError);
  });

  it('rejects an unsupported action', () => {
    expect(() =>
      validateRule({ name: 'x', scopeQuery: 'tasks()', ageSeconds: 100, action: 'delete' as 'tombstone' }),
    ).toThrow(ParseError);
  });
});
