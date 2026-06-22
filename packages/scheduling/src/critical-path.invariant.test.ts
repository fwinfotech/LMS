import { describe, expect, it } from 'vitest';

import type { Precedence, Task } from './cpm';
import { slipImpact } from './cpm';

describe('CRITICAL-PATH: estimate changes move milestones only when on the path', () => {
  const tasks: readonly Task[] = [
    { id: 'A', duration: 2 },
    { id: 'B', duration: 3 },
    { id: 'C', duration: 1 },
  ];
  const precedences: readonly Precedence[] = [
    { predecessor: 'A', successor: 'C' },
    { predecessor: 'B', successor: 'C' },
  ];

  it('moves the milestone when a critical task slips', () => {
    const impact = slipImpact(tasks, precedences, 'B', 5);
    expect(impact.movedMilestone).toBe(true);
    expect(impact.newDuration).toBe(6);
  });

  it('does not move the milestone when slip stays within slack', () => {
    const impact = slipImpact(tasks, precedences, 'A', 3);
    expect(impact.movedMilestone).toBe(false);
    expect(impact.newDuration).toBe(4);
  });

  it('throws ValidationFailedError on a cycle instead of looping forever', () => {
    const cyclicTasks: readonly Task[] = [
      { id: 'A', duration: 1 },
      { id: 'B', duration: 1 },
    ];
    const cyclicPrecedences: readonly Precedence[] = [
      { predecessor: 'A', successor: 'B' },
      { predecessor: 'B', successor: 'A' },
    ];

    expect(() => slipImpact(cyclicTasks, cyclicPrecedences, 'A', 2)).toThrow();
  });
});
