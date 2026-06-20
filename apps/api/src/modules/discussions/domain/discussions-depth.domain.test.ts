import { describe, expect, it } from 'vitest';

import { ContentState, ParticipantKey, ReplyDepth } from './value-objects';

describe('049 domain value objects', () => {
  describe('ReplyDepth (INV-3 bounded depth)', () => {
    it('a top-level parent (depth 0) yields a reply at depth 1', () => {
      expect(ReplyDepth.compute(0, 3)).toBe(1);
    });

    it('re-parents at the cap: a reply under the deepest in-bounds parent stays at maxDepth', () => {
      expect(ReplyDepth.compute(3, 3)).toBe(3); // parent at cap → reply pinned to cap
      expect(ReplyDepth.compute(2, 3)).toBe(3); // last legal nesting
      expect(ReplyDepth.compute(5, 3)).toBe(3); // never exceeds the cap
    });

    it('exceedsCap flags a reply whose computed depth would breach the cap', () => {
      expect(ReplyDepth.exceedsCap(2, 3)).toBe(false); // -> depth 3, in bounds
      expect(ReplyDepth.exceedsCap(3, 3)).toBe(true); // -> would be 4, must re-parent
    });

    it('depth never exceeds maxDepth for any parent depth', () => {
      for (let p = 0; p <= 10; p += 1) {
        expect(ReplyDepth.compute(p, 3)).toBeLessThanOrEqual(3);
      }
    });
  });

  describe('ParticipantKey (INV-4 one conversation per pair)', () => {
    it('of(a,b) === of(b,a) (order independent)', () => {
      const a = '11111111-1111-1111-1111-111111111111';
      const b = '22222222-2222-2222-2222-222222222222';
      expect(ParticipantKey.of(a, b)).toBe(ParticipantKey.of(b, a));
    });

    it('different pairs yield different keys', () => {
      expect(ParticipantKey.of('a', 'b')).not.toBe(ParticipantKey.of('a', 'c'));
    });
  });

  describe('ContentState (derived tombstone state)', () => {
    it('maps removedAt -> removed (removed wins over hidden)', () => {
      expect(ContentState.of({ removedAt: new Date(), hiddenAt: new Date() })).toBe('removed');
    });
    it('maps hiddenAt -> hidden', () => {
      expect(ContentState.of({ hiddenAt: new Date() })).toBe('hidden');
    });
    it('maps neither -> visible', () => {
      expect(ContentState.of({})).toBe('visible');
      expect(ContentState.isTombstoned({})).toBe(false);
      expect(ContentState.isTombstoned({ hiddenAt: new Date() })).toBe(true);
    });
  });
});
