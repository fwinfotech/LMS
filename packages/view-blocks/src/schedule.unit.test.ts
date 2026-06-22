import { describe, expect, it } from 'vitest';

import { buildScheduleView, type ScheduledTaskInput, type ScheduleResultInput } from './schedule';

const task = (
  id: string,
  slack: number,
  slipRisk: ScheduledTaskInput['slipRisk'],
  usedDefaultDuration = false,
): ScheduledTaskInput => ({
  id,
  es: 0,
  ef: 1,
  ls: slack,
  lf: 1 + slack,
  slack,
  slipRisk,
  usedDefaultDuration,
});

const result: ScheduleResultInput = {
  duration: 6,
  criticalPath: ['A', 'B', 'C'],
  tasks: [task('D', 5, 'safe'), task('A', 0, 'critical'), task('B', 0, 'critical'), task('E', 1, 'at-risk'), task('C', 0, 'critical')],
};

describe('buildScheduleView', () => {
  it('orders critical-first then by ascending slack (FR-013)', () => {
    const v = buildScheduleView(result);
    const ids = v.rows.map((r) => r.id);
    // A,B,C critical (slack 0), then E (at-risk slack 1), then D (safe slack 5)
    expect(ids).toEqual(['A', 'B', 'C', 'E', 'D']);
    expect(v.rows[0]!.critical).toBe(true);
    expect(v.rows.find((r) => r.id === 'D')!.critical).toBe(false);
  });

  it('carries the project duration + critical path view model', () => {
    const v = buildScheduleView(result);
    expect(v.duration).toBe(6);
    expect(v.criticalPath).toEqual(['A', 'B', 'C']);
  });

  it('flags an empty schedule as a zero state', () => {
    const v = buildScheduleView({ duration: 0, criticalPath: [], tasks: [] });
    expect(v.empty).toBe(true);
    expect(v.rows).toEqual([]);
  });

  it('flags a computable but zero-duration schedule', () => {
    const v = buildScheduleView({ duration: 0, criticalPath: ['A'], tasks: [task('A', 0, 'critical', true)] });
    expect(v.empty).toBe(false);
    expect(v.zeroDuration).toBe(true);
    expect(v.hasDefaultedDurations).toBe(true);
  });

  // T023: filter risky-only returns only at-risk + critical, excludes safe (FR-012, US2 AS-4).
  it('filter "risky" returns only at-risk + critical rows and excludes safe', () => {
    const v = buildScheduleView(result, { filter: 'risky' });
    const ids = v.rows.map((r) => r.id);
    expect(ids).toEqual(['A', 'B', 'C', 'E']);
    expect(ids).not.toContain('D');
    expect(v.rows.every((r) => r.slipRisk !== 'safe')).toBe(true);
  });
});
