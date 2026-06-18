import { describe, expect, it } from 'vitest';

import { canMove, moveTarget } from './board-actions';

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
