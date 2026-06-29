import { describe, expect, it } from 'vitest';

import {
  flattenLessons,
  mapCurriculum,
  mapEnrollments,
  mapProgress,
  selectContinueLearning,
} from './mappers';
import type { CourseProgressView, EnrollmentSummary } from './types';

describe('mapEnrollments', () => {
  it('unwraps the envelope and keeps active rows with ids', () => {
    const body = {
      data: [
        { id: 'e1', courseId: 'c1', status: 'active', enrolledAt: '2026-01-01' },
        { id: '', courseId: 'c2', status: 'active', enrolledAt: '2026-01-02' }, // dropped (no id)
      ],
    };
    expect(mapEnrollments(body)).toEqual([
      { id: 'e1', courseId: 'c1', status: 'active', enrolledAt: '2026-01-01' },
    ]);
  });

  it('accepts a bare array (no envelope)', () => {
    expect(mapEnrollments([{ id: 'e1', courseId: 'c1', enrolledAt: 'x' }])).toHaveLength(1);
  });
});

describe('mapCurriculum', () => {
  it('maps sections and lessons with reasons and blocks', () => {
    const body = {
      data: {
        courseId: 'c1',
        sections: [
          {
            sectionId: 's1',
            title: 'Intro',
            position: 0,
            lessons: [
              {
                id: 'l1',
                position: 0,
                title: 'Welcome',
                durationMinutes: 5,
                available: true,
                reason: 'available',
                blocks: [{ id: 'b1', kind: 'text', text: 'hi', position: 0 }],
              },
              { id: 'l2', position: 1, title: 'Locked', available: false, reason: 'locked' },
            ],
          },
        ],
      },
    };
    const curriculum = mapCurriculum(body);
    expect(curriculum.courseId).toBe('c1');
    expect(curriculum.sections[0]?.lessons).toHaveLength(2);
    expect(curriculum.sections[0]?.lessons[0]?.blocks[0]?.text).toBe('hi');
    expect(curriculum.sections[0]?.lessons[1]?.reason).toBe('locked');
    expect(curriculum.sections[0]?.lessons[1]?.durationMinutes).toBeNull();
  });

  it('flattenLessons orders by section then lesson position', () => {
    const curriculum = mapCurriculum({
      data: {
        courseId: 'c',
        sections: [
          {
            sectionId: 's2',
            title: 'B',
            position: 1,
            lessons: [{ id: 'l3', position: 0, title: 'c' }],
          },
          {
            sectionId: 's1',
            title: 'A',
            position: 0,
            lessons: [{ id: 'l1', position: 0, title: 'a' }],
          },
        ],
      },
    });
    expect(flattenLessons(curriculum).map((l) => l.id)).toEqual(['l1', 'l3']);
  });
});

describe('mapProgress', () => {
  it('passes through a server percentage clamped to 0..100', () => {
    expect(
      mapProgress({ data: { completed: 2, total: 4, percentage: 50, completedLessonIds: ['a'] } }),
    ).toEqual({ completed: 2, total: 4, percentage: 50, completedLessonIds: ['a'] });
    expect(mapProgress({ data: { completed: 9, total: 4, percentage: 225 } }).percentage).toBe(100);
  });

  it('derives percentage when the server omits it', () => {
    expect(mapProgress({ data: { completed: 1, total: 4 } }).percentage).toBe(25);
    expect(mapProgress({ data: { completed: 0, total: 0 } }).percentage).toBe(0);
  });
});

describe('selectContinueLearning', () => {
  const enr = (courseId: string, enrolledAt: string): EnrollmentSummary => ({
    id: `e-${courseId}`,
    courseId,
    status: 'active',
    enrolledAt,
  });
  const prog = (percentage: number): CourseProgressView => ({
    completed: 1,
    total: 4,
    percentage,
    completedLessonIds: [],
  });

  it('prefers the most recently enrolled in-progress course', () => {
    const enrollments = [enr('c1', '2026-01-01'), enr('c2', '2026-02-01'), enr('c3', '2026-03-01')];
    const progress = { c1: prog(40), c2: prog(60), c3: prog(100) }; // c3 complete → excluded
    expect(selectContinueLearning(enrollments, progress)?.courseId).toBe('c2');
  });

  it('falls back to the most recent enrollment when none are in progress', () => {
    const enrollments = [enr('c1', '2026-01-01'), enr('c2', '2026-02-01')];
    expect(selectContinueLearning(enrollments, {})?.courseId).toBe('c2');
  });

  it('returns null with no enrollments', () => {
    expect(selectContinueLearning([], {})).toBeNull();
  });
});
