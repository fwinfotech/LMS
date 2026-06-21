/**
 * T051 — US5 (SC-007, FR-010): the side-effect-free even-distribution helper. N
 * participants over K rooms is balanced (round-robin; sizes differ by <=1); more rooms
 * than participants leaves some empty (no error); zero participants → empty; the
 * assignment is deterministic given a stable input order. No DB.
 */
import { describe, expect, it } from 'vitest';

import { computeEvenDistribution } from '../src/breakout/breakout.resolvers.js';

describe('computeEvenDistribution (T051, SC-007/FR-010)', () => {
  it('balances N participants over K rooms (sizes differ by <= 1)', () => {
    const placements = computeEvenDistribution(['a', 'b', 'c', 'd', 'e'], ['r1', 'r2']);
    expect(placements).toHaveLength(5);
    const byRoom = new Map<string, number>();
    for (const p of placements) byRoom.set(p.roomId, (byRoom.get(p.roomId) ?? 0) + 1);
    const sizes = [...byRoom.values()].sort();
    expect(sizes).toEqual([2, 3]);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });

  it('round-robins in stable input order (deterministic)', () => {
    const placements = computeEvenDistribution(['a', 'b', 'c', 'd'], ['r1', 'r2']);
    expect(placements).toEqual([
      { participantId: 'a', roomId: 'r1' },
      { participantId: 'b', roomId: 'r2' },
      { participantId: 'c', roomId: 'r1' },
      { participantId: 'd', roomId: 'r2' },
    ]);
  });

  it('more rooms than participants leaves some rooms empty without error', () => {
    const placements = computeEvenDistribution(['a', 'b'], ['r1', 'r2', 'r3', 'r4']);
    expect(placements).toHaveLength(2);
    const usedRooms = new Set(placements.map((p) => p.roomId));
    expect(usedRooms.size).toBe(2);
  });

  it('zero participants → empty placement', () => {
    expect(computeEvenDistribution([], ['r1', 'r2'])).toEqual([]);
  });

  it('zero rooms → empty placement (no divide-by-zero)', () => {
    expect(computeEvenDistribution(['a', 'b'], [])).toEqual([]);
  });
});
