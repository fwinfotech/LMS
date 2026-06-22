import { fixedClock } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { MemoryAttemptCounter } from './rate-limit';

/** A mutable clock for windowing tests. */
class TickClock {
  constructor(private ms: number) {}
  now = (): Date => new Date(this.ms);
  advance(ms: number): void {
    this.ms += ms;
  }
}

describe('rate-limit attempt counter', () => {
  it('increments per subject and trips the threshold', async () => {
    const c = new MemoryAttemptCounter({ threshold: 3, windowMs: 1000 }, fixedClock(new Date(0)));
    expect((await c.record('a')).limited).toBe(false); // 1
    expect((await c.record('a')).limited).toBe(false); // 2
    expect((await c.record('a')).limited).toBe(false); // 3 (== threshold, still allowed)
    expect((await c.record('a')).limited).toBe(true); // 4 (> threshold → limited)
  });

  it('counts subjects independently', async () => {
    const c = new MemoryAttemptCounter({ threshold: 1, windowMs: 1000 }, fixedClock(new Date(0)));
    await c.record('a');
    expect((await c.record('a')).limited).toBe(true);
    expect((await c.peek('b')).limited).toBe(false);
  });

  it('rolls the window: attempts reset after the window elapses', async () => {
    const clock = new TickClock(0);
    const c = new MemoryAttemptCounter({ threshold: 2, windowMs: 1000 }, clock);
    await c.record('a');
    await c.record('a');
    expect((await c.record('a')).limited).toBe(true);
    clock.advance(1001); // window elapsed
    const after = await c.record('a');
    expect(after.attempts).toBe(1);
    expect(after.limited).toBe(false);
  });

  it('reset clears the counter', async () => {
    const c = new MemoryAttemptCounter({ threshold: 1, windowMs: 1000 }, fixedClock(new Date(0)));
    await c.record('a');
    await c.record('a');
    expect((await c.peek('a')).limited).toBe(true);
    await c.reset('a');
    expect((await c.peek('a')).attempts).toBe(0);
  });
});
