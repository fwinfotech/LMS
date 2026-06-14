import { describe, expect, it } from 'vitest';

import { resolveScalar, type ScalarWrite } from './scalar';

describe('resolveScalar (LWW, lamport → serverSeq → clientId)', () => {
  const writes: ScalarWrite<string>[] = [
    { value: 'open', lamport: 1, serverSeq: 10, clientId: 'a' },
    { value: 'in_progress', lamport: 3, serverSeq: 20, clientId: 'a' },
    { value: 'blocked', lamport: 3, serverSeq: 21, clientId: 'b' }, // higher serverSeq wins the lamport tie
    { value: 'done', lamport: 2, serverSeq: 99, clientId: 'c' },
  ];

  it('picks the highest lamport, breaking ties by serverSeq', () => {
    expect(resolveScalar(writes)).toBe('blocked');
  });

  it('is order-independent', () => {
    const reversed = [...writes].reverse();
    expect(resolveScalar(reversed)).toBe('blocked');
  });

  it('returns undefined for no writes', () => {
    expect(resolveScalar([])).toBeUndefined();
  });
});
