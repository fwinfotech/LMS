import { describe, expect, it } from 'vitest';

import { evaluateWip, mobileProductivityView, totalTrackedSeconds, validateTimeEntry } from './productivity';

/**
 * 054 T043: the mobile productivity surface reuses the shared derivations unchanged (FR-024). These
 * assertions prove the bare-RN shell imports view-blocks' WIP / time-tracking core and produces the same
 * results as web — no per-platform duplication.
 */
describe('mobile productivity selector (shared-core reuse)', () => {
  const te = (id: string, durationSeconds: number) => ({ id, type: 'TimeEntry', properties: { durationSeconds } });
  const task = (id: string, status: string) => ({ id, type: 'Task', properties: { status, assignee: 'me' } });

  it('re-exports the shared WIP + time-tracking derivations', () => {
    expect(evaluateWip([task('t1', 'in_progress'), task('t2', 'in_progress')], 'me', { limits: { in_progress: 1 } })).toEqual([
      { status: 'in_progress', count: 2, limit: 1 },
    ]);
    expect(totalTrackedSeconds([te('a', 1500), te('b', 900)])).toBe(2400);
    expect(() => validateTimeEntry({ startedAt: '2026-06-20T10:00:00Z', endedAt: '2026-06-20T09:00:00Z', durationSeconds: 0 })).toThrow();
  });

  it('mobileProductivityView composes warnings + tracked total from the shared core', () => {
    const view = mobileProductivityView({
      tasks: [task('t1', 'in_progress'), task('t2', 'in_progress'), task('t3', 'in_progress')],
      ownerId: 'me',
      wipLimits: { in_progress: 2 },
      timeEntries: [te('a', 1500), te('b', 900)],
    });
    expect(view.warnings).toEqual([{ status: 'in_progress', count: 3, limit: 2 }]);
    expect(view.totalTrackedSeconds).toBe(2400);
  });
});
