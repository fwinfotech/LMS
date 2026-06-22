import { describe, expect, it } from 'vitest';

import { buildGoalProgress } from './goal-progress';

describe('buildGoalProgress', () => {
  it('renders a whole-percent bar and a done label', () => {
    const v = buildGoalProgress({
      goalId: 'G',
      fraction: 0.5,
      completeCount: 2,
      totalCount: 4,
      contributingNodeIds: ['a', 'b'],
    });
    expect(v.percent).toBe(50);
    expect(v.label).toBe('2 / 4 done');
    expect(v.empty).toBe(false);
  });

  it('flags the empty (no-children) state', () => {
    const v = buildGoalProgress({
      goalId: 'G',
      fraction: 0,
      completeCount: 0,
      totalCount: 0,
      contributingNodeIds: [],
    });
    expect(v.empty).toBe(true);
    expect(v.percent).toBe(0);
  });

  it('clamps an out-of-range fraction', () => {
    expect(buildGoalProgress({ goalId: 'G', fraction: 1.5, completeCount: 3, totalCount: 2, contributingNodeIds: [] }).percent).toBe(100);
    expect(buildGoalProgress({ goalId: 'G', fraction: -0.2, completeCount: 0, totalCount: 2, contributingNodeIds: [] }).percent).toBe(0);
  });

  it('rounds to a whole percent', () => {
    const v = buildGoalProgress({ goalId: 'G', fraction: 1 / 3, completeCount: 1, totalCount: 3, contributingNodeIds: [] });
    expect(v.percent).toBe(33);
  });
});
