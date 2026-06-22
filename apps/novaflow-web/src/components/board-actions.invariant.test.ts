import { describe, expect, it } from 'vitest';

import { canMove, dropTarget, moveTarget, type RankedCard } from './board-actions';

const S = ['open', 'in_progress', 'blocked', 'done'];

/**
 * BOARD-MOVE: a board move resolves to EXACTLY ONE adjacent status, or null at a boundary / for an
 * off-board card. A card can never be sent to two columns or slid off the ends — the move handler
 * issues a single, well-defined status update.
 */
describe('INVARIANT BOARD-MOVE', () => {
  it('moves to exactly one adjacent status', () => {
    expect(moveTarget('open', 1, S)).toBe('in_progress');
    expect(moveTarget('in_progress', 1, S)).toBe('blocked');
    expect(moveTarget('in_progress', -1, S)).toBe('open');
  });

  it('returns null at the boundaries', () => {
    expect(moveTarget('open', -1, S)).toBeNull();
    expect(moveTarget('done', 1, S)).toBeNull();
  });

  it('returns null for an off-board status (unknown / unassigned)', () => {
    expect(moveTarget('weird', 1, S)).toBeNull();
    expect(moveTarget('__unassigned__', -1, S)).toBeNull();
  });

  it('canMove mirrors moveTarget', () => {
    expect(canMove('open', 1, S)).toBe(true);
    expect(canMove('open', -1, S)).toBe(false);
    expect(canMove('done', 1, S)).toBe(false);
  });
});

/**
 * DROP-SINGLE-TARGET: a drag-and-drop resolves to EXACTLY ONE { status, rank } (board, list, calendar
 * paths all funnel through dropTarget). No card lands in two columns and no double-effect: a drop on a
 * declared column yields one status and one rank strictly between its neighbors; a drop on an
 * undeclared column yields null (the card reverts to origin instead of going off-board).
 */
describe('INVARIANT DROP-SINGLE-TARGET', () => {
  const cards = (...ranks: string[]): RankedCard[] => ranks.map((r, i) => ({ id: `c${i}`, rank: r }));

  it('a drop resolves to exactly one status and one rank', () => {
    const r = dropTarget('in_progress', cards('A', 'C'), 1, S);
    expect(r).not.toBeNull();
    expect(r!.status).toBe('in_progress');
    expect('A' < r!.rank && r!.rank < 'C').toBe(true);
  });

  it('dropping into an empty column yields a single anchor rank', () => {
    const r = dropTarget('done', [], 0, S);
    expect(r).not.toBeNull();
    expect(r!.status).toBe('done');
    expect(r!.rank.length).toBeGreaterThan(0);
  });

  it('head and tail inserts stay strictly outside the existing neighbors', () => {
    const head = dropTarget('open', cards('M', 'T'), 0, S)!;
    expect(head.rank < 'M').toBe(true);
    const tail = dropTarget('open', cards('M', 'T'), 2, S)!;
    expect(tail.rank > 'T').toBe(true);
  });

  it('an out-of-bounds drop index clamps into the column (never off-board)', () => {
    const r = dropTarget('blocked', cards('A', 'B'), 99, S)!;
    expect(r.status).toBe('blocked');
    expect(r.rank > 'B').toBe(true);
  });

  it('a drop on an undeclared column resolves to null (reverts, never two columns)', () => {
    expect(dropTarget('weird', cards('A'), 0, S)).toBeNull();
    expect(dropTarget('__unassigned__', [], 0, S)).toBeNull();
  });

  it('a single drop never produces two distinct targets', () => {
    const r1 = dropTarget('in_progress', cards('A', 'C'), 1, S);
    const r2 = dropTarget('in_progress', cards('A', 'C'), 1, S);
    // Deterministic: identical inputs → identical single result.
    expect(r1).toEqual(r2);
  });
});
