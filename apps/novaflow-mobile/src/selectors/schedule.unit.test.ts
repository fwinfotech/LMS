import { describe, expect, it } from 'vitest';

import { buildScheduleView, type ScheduleResultInput } from './schedule';

/**
 * The mobile schedule surface reuses the shared view selector (047, T040) — this asserts the
 * re-export wiring is intact and produces the same view model as web (Principle X).
 */
const result: ScheduleResultInput = {
  duration: 6,
  criticalPath: ['A', 'B'],
  tasks: [
    { id: 'B', es: 2, ef: 6, ls: 2, lf: 6, slack: 0, slipRisk: 'critical', usedDefaultDuration: false },
    { id: 'A', es: 0, ef: 2, ls: 0, lf: 2, slack: 0, slipRisk: 'critical', usedDefaultDuration: false },
    { id: 'C', es: 0, ef: 1, ls: 4, lf: 5, slack: 4, slipRisk: 'safe', usedDefaultDuration: false },
  ],
};

describe('mobile schedule selector (shared with web)', () => {
  it('buildScheduleView orders critical-first and carries the duration', () => {
    const v = buildScheduleView(result);
    expect(v.duration).toBe(6);
    expect(v.rows.map((r) => r.id)).toEqual(['A', 'B', 'C']);
    expect(v.rows[0]!.critical).toBe(true);
  });

  it('filter risky hides safe rows', () => {
    const v = buildScheduleView(result, { filter: 'risky' });
    expect(v.rows.map((r) => r.id)).toEqual(['A', 'B']);
  });
});
