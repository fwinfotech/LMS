import { describe, expect, it } from 'vitest';

import { buildBurndown, buildCapacity, buildGoalProgress } from './rollups';

/**
 * The mobile read surfaces reuse the shared roll-up selectors (046, T049) — this asserts the
 * re-export wiring is intact and produces the same view models as web.
 */
describe('mobile roll-up selectors (shared with web)', () => {
  it('buildGoalProgress yields a percent + done label', () => {
    const v = buildGoalProgress({ goalId: 'G', fraction: 0.25, completeCount: 1, totalCount: 4, contributingNodeIds: ['a'] });
    expect(v.percent).toBe(25);
    expect(v.label).toBe('1 / 4 done');
  });

  it('buildCapacity sorts by total descending', () => {
    const v = buildCapacity([
      { groupId: 'a', totalEstimate: 2, itemCount: 1 },
      { groupId: 'b', totalEstimate: 9, itemCount: 1 },
    ]);
    expect(v.rows.map((r) => r.groupId)).toEqual(['b', 'a']);
  });

  it('buildBurndown overlays the ideal line', () => {
    const v = buildBurndown({
      sprintId: 'S',
      points: [
        { date: '2026-06-01', remaining: 2 },
        { date: '2026-06-02', remaining: 0 },
      ],
    });
    expect(v.points.map((p) => p.ideal)).toEqual([2, 0]);
  });
});
