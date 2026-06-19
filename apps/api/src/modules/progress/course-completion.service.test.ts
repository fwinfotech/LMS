import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import type { EnrollmentsService } from '../enrollments/application/enrollments.service';
import { ProgressService } from './application/progress.service';
import type {
  CourseCompletionFact,
  CourseCompletionLatchInput,
  CourseCompletionRepository,
} from './domain/course-completion';
import type { CompletionRepository, PublishedLessonLookup } from './domain/ports';

const FIXED = new Date('2026-06-20T10:15:00.000Z');
const clock = { now: () => FIXED };
const ids = { uuid: () => 'fixed-id' };
const actor: Principal = { accountId: 'learner-1', tenantId: 'tenant-1', role: 'learner' };
const COURSE = 'course-1';

/**
 * A fake course-completion repository: tracks latch calls and answers findFact from an in-memory latch.
 * `latched` is toggled on the first `latch`, so a second record sees `alreadyLatched: true`.
 */
const makeCompletions = (initiallyLatched = false) => {
  let latched = initiallyLatched;
  const latch = vi.fn(async (_input: CourseCompletionLatchInput) => {
    latched = true;
  });
  const repo: CourseCompletionRepository = {
    latch,
    findFact: async (): Promise<CourseCompletionFact> =>
      latched
        ? { completed: true, completedAt: FIXED.toISOString() }
        : { completed: false, completedAt: null },
  };
  return { repo, latch };
};

/** A lesson lookup with a fixed published count and always-publishable lessons. */
const makeLessons = (publishedCount: number): PublishedLessonLookup => ({
  isPublishedInCourse: async () => true,
  publishedCount: async () => publishedCount,
});

/** A completion repository whose recorded lessons drive `completedLessonIds`. */
const makeRecorder = (completedIds: string[]): CompletionRepository => ({
  record: async () => {},
  completedLessonIds: async () => completedIds,
});

const enrolled = { isEnrolled: async () => true } as unknown as EnrollmentsService;

describe('ProgressService course-completion latch (034)', () => {
  it('latches exactly once when the final completion brings progress to 100%', async () => {
    const { repo, latch } = makeCompletions();
    const svc = new ProgressService(
      makeRecorder(['l1', 'l2']), // 2 of 2 → 100%
      makeLessons(2),
      enrolled,
      ids,
      clock,
      repo,
    );
    const result = await svc.recordCompletion(actor, COURSE, 'l2');
    expect(result.percentage).toBe(100);
    expect(latch).toHaveBeenCalledTimes(1);
    expect(latch).toHaveBeenCalledWith({
      id: 'fixed-id',
      tenantId: 'tenant-1',
      learnerId: 'learner-1',
      courseId: COURSE,
      completedAt: FIXED,
    });
  });

  it('does NOT latch when progress is below 100%', async () => {
    const { repo, latch } = makeCompletions();
    const svc = new ProgressService(
      makeRecorder(['l1']), // 1 of 2 → 50%
      makeLessons(2),
      enrolled,
      ids,
      clock,
      repo,
    );
    const result = await svc.recordCompletion(actor, COURSE, 'l1');
    expect(result.percentage).toBe(50);
    expect(latch).not.toHaveBeenCalled();
  });

  it('does NOT latch a second time on a re-record once already complete (one-time latch)', async () => {
    const { repo, latch } = makeCompletions(true); // already latched
    const svc = new ProgressService(
      makeRecorder(['l1']), // 1 of 1 → 100% but already latched
      makeLessons(1),
      enrolled,
      ids,
      clock,
      repo,
    );
    await svc.recordCompletion(actor, COURSE, 'l1');
    expect(latch).not.toHaveBeenCalled();
  });

  it('getCompletion maps a present latch to completed:true with the moment', async () => {
    const { repo } = makeCompletions(true);
    const svc = new ProgressService(makeRecorder([]), makeLessons(1), enrolled, ids, clock, repo);
    expect(await svc.getCompletion(actor, COURSE)).toEqual({
      completed: true,
      completedAt: FIXED.toISOString(),
    });
  });

  it('getCompletion maps an absent latch to completed:false with null moment', async () => {
    const { repo } = makeCompletions(false);
    const svc = new ProgressService(makeRecorder([]), makeLessons(1), enrolled, ids, clock, repo);
    expect(await svc.getCompletion(actor, COURSE)).toEqual({
      completed: false,
      completedAt: null,
    });
  });
});
