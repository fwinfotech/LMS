import { describe, expect, it } from 'vitest';

import { compareLamport, LamportClock } from './lamport';

describe('LamportClock', () => {
  it('tick increments monotonically', () => {
    const c = new LamportClock('a');
    expect(c.tick().lamport).toBe(1);
    expect(c.tick().lamport).toBe(2);
  });

  it('observe advances past a remote value', () => {
    const c = new LamportClock('a', 1);
    c.observe(10);
    expect(c.tick().lamport).toBe(11);
  });

  it('compareLamport orders by lamport then clientId', () => {
    expect(compareLamport({ lamport: 1, clientId: 'a' }, { lamport: 2, clientId: 'a' })).toBeLessThan(0);
    expect(compareLamport({ lamport: 2, clientId: 'a' }, { lamport: 2, clientId: 'b' })).toBeLessThan(0);
    expect(compareLamport({ lamport: 2, clientId: 'b' }, { lamport: 2, clientId: 'b' })).toBe(0);
  });
});
