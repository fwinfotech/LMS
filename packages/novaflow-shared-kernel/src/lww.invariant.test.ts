import { describe, expect, it } from 'vitest';

import { type LwwWrite, resolveLww } from './lamport';

/**
 * CONVERGENCE (Art. IV): last-write-wins scalar resolution is deterministic and
 * independent of the order writes arrive in. This is the property CRDT scalars
 * (status/assignee/due) rely on so two replicas reach the same value after sync.
 */
describe('CONVERGENCE: LWW resolution is order-independent', () => {
  const writes: LwwWrite<string>[] = [
    { value: 'open', ts: { lamport: 1, clientId: 'a' } },
    { value: 'in_progress', ts: { lamport: 3, clientId: 'b' } },
    { value: 'blocked', ts: { lamport: 3, clientId: 'a' } }, // same lamport as b, lower clientId
    { value: 'done', ts: { lamport: 2, clientId: 'c' } },
  ];

  // Highest lamport is 3, tie between 'b' and 'a'; clientId 'b' > 'a' so 'b' wins.
  const expected = 'in_progress';

  function permutations<T>(arr: T[]): T[][] {
    if (arr.length <= 1) return [arr];
    const out: T[][] = [];
    arr.forEach((item, i) => {
      const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
      for (const p of permutations(rest)) out.push([item, ...p]);
    });
    return out;
  }

  it('resolves to the same winner for every arrival order (24 permutations)', () => {
    const perms = permutations(writes);
    expect(perms).toHaveLength(24);
    for (const perm of perms) {
      expect(resolveLww(perm)).toBe(expected);
    }
  });

  it('returns undefined for no writes', () => {
    expect(resolveLww([])).toBeUndefined();
  });
});
