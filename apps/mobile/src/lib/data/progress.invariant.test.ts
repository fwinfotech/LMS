import { describe, expect, it } from 'vitest';

import { mapCourse, mergeProgress } from './mappers';
import type { CourseProgressView } from './types';

const server = (completedLessonIds: string[], total: number): CourseProgressView => ({
  completed: completedLessonIds.length,
  total,
  percentage: total === 0 ? 0 : Math.round((completedLessonIds.length / total) * 100),
  completedLessonIds,
});

describe('mapCourse', () => {
  it('maps the course summary defensively', () => {
    expect(
      mapCourse({
        data: { id: 'c1', title: 'Intro', description: 'd', accessRequirement: 'paid' },
      }),
    ).toEqual({
      id: 'c1',
      title: 'Intro',
      description: 'd',
      accessRequirement: 'paid',
      lifecycleState: '',
    });
    expect(mapCourse(null).accessRequirement).toBe('free');
  });
});

/**
 * PROGRESS-REFLECTS-OFFLINE: a completion captured offline (queued, not yet replayed) is reflected in
 * the course player's progress immediately and is de-duped against the server's recorded completions —
 * so the learner never sees their finished lesson "un-complete" while the queue is pending.
 */
describe('mergeProgress invariant', () => {
  it('PROGRESS-REFLECTS-OFFLINE: queued completions count toward progress right away', () => {
    const merged = mergeProgress(server(['l1'], 4), ['l2'], 4);
    expect(merged.doneIds.has('l2')).toBe(true);
    expect(merged.percentage).toBe(50); // 2 of 4
  });

  it('PROGRESS-REFLECTS-OFFLINE: a queued completion the server already has is not double-counted', () => {
    const merged = mergeProgress(server(['l1'], 4), ['l1'], 4);
    expect(merged.doneIds.size).toBe(1);
    expect(merged.percentage).toBe(25);
  });

  it('clamps to 100 and uses the curriculum lesson count as the total', () => {
    const merged = mergeProgress(server(['l1', 'l2'], 0), ['l3', 'l4', 'l5'], 4);
    expect(merged.percentage).toBe(100);
  });
});
