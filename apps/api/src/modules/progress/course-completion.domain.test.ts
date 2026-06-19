import { describe, expect, it } from 'vitest';

import { shouldLatch } from './domain/course-completion';

/** Pure latch decision (034): attempt the latch iff just reached 100% and not already latched. */
describe('shouldLatch (course-completion latch decision)', () => {
  it('latches at exactly 100% when not already latched', () => {
    expect(shouldLatch(100, false)).toBe(true);
  });

  it('does NOT latch below 100%', () => {
    expect(shouldLatch(0, false)).toBe(false);
    expect(shouldLatch(50, false)).toBe(false);
    expect(shouldLatch(99, false)).toBe(false);
  });

  it('does NOT re-latch when already latched (one-time latch)', () => {
    expect(shouldLatch(100, true)).toBe(false);
    expect(shouldLatch(99, true)).toBe(false);
    expect(shouldLatch(0, true)).toBe(false);
  });

  it('treats any >100 input defensively as latchable only if not already latched (never occurs in 016)', () => {
    // 016 clamps to 0..100, so >100 cannot occur; the decision only fires on exact 100.
    expect(shouldLatch(150, false)).toBe(false);
    expect(shouldLatch(150, true)).toBe(false);
  });
});
