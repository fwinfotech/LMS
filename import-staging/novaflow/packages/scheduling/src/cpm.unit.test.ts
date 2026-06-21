import { describe, expect, it } from 'vitest';

import type { Precedence, Task } from './cpm';
import { criticalPath, fromDependsOn } from './cpm';

describe('criticalPath', () => {
  const tasks: readonly Task[] = [
    { id: 'A', duration: 2 },
    { id: 'B', duration: 3 },
    { id: 'C', duration: 1 },
  ];
  const precedences: readonly Precedence[] = [
    { predecessor: 'A', successor: 'C' },
    { predecessor: 'B', successor: 'C' },
  ];

  it('computes project duration, slack, and the critical path for a DAG', () => {
    const result = criticalPath(tasks, precedences);

    expect(result.duration).toBe(4);

    const scheduleA = result.schedule.A;
    const scheduleB = result.schedule.B;
    expect(scheduleA).toBeDefined();
    expect(scheduleB).toBeDefined();
    // A can slip 1 unit without delaying C.
    expect(scheduleA?.slack).toBe(1);
    expect(scheduleB?.slack).toBe(0);

    expect(result.critical).toContain('B');
    expect(result.critical).toContain('C');
    expect(result.critical).not.toContain('A');
  });
});

describe('fromDependsOn', () => {
  it('maps a depends_on edge to a predecessor/successor precedence', () => {
    expect(fromDependsOn([{ from: 'X', to: 'Y' }])).toEqual([
      { predecessor: 'Y', successor: 'X' },
    ]);
  });
});

describe('criticalPath cycle detection', () => {
  it('throws ValidationFailedError when the precedence graph has a cycle', () => {
    const tasks: readonly Task[] = [
      { id: 'A', duration: 1 },
      { id: 'B', duration: 1 },
    ];
    const precedences: readonly Precedence[] = [
      { predecessor: 'A', successor: 'B' },
      { predecessor: 'B', successor: 'A' },
    ];

    expect(() => criticalPath(tasks, precedences)).toThrow();
  });
});
