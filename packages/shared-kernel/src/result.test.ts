import { describe, expect, it } from 'vitest';

import { err, ok } from './result';

describe('Result', () => {
  it('ok carries a value and maps', () => {
    const r = ok<number>(2).map((n) => n + 1);
    expect(r.isOk()).toBe(true);
    expect(r.unwrap()).toBe(3);
  });

  it('err short-circuits map and throws on unwrap', () => {
    const e = err<number>(new Error('boom'));
    expect(e.isErr()).toBe(true);
    const mapped = e.map((n) => n + 1);
    expect(mapped.isErr()).toBe(true);
    expect(() => mapped.unwrap()).toThrow('boom');
  });
});
