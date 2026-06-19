import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import {
  type CourseCompletionFact,
  type CourseCompletionRepository,
  shouldLatch,
} from '../domain/course-completion';
import { LessonNotCompletableError, ProgressForbiddenError } from '../domain/errors';
import type { CompletionRepository, PublishedLessonLookup } from '../domain/ports';
import { type CourseProgress, percentage } from '../domain/progress';
import {
  COMPLETION_REPOSITORY,
  COURSE_COMPLETION_REPOSITORY,
  LESSON_LOOKUP,
} from '../progress.tokens';

/** Progress tracking (Art. II/III). Records lesson completion (idempotent, enrolled-only) + computes %. */
@Injectable()
export class ProgressService {
  constructor(
    @Inject(COMPLETION_REPOSITORY) private readonly repo: CompletionRepository,
    @Inject(LESSON_LOOKUP) private readonly lessons: PublishedLessonLookup,
    private readonly enrollments: EnrollmentsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(COURSE_COMPLETION_REPOSITORY)
    private readonly completions: CourseCompletionRepository,
  ) {}

  /** Record (idempotently) that the learner completed a lesson. Safe to call from offline replay. */
  async recordCompletion(
    actor: Principal,
    courseId: string,
    lessonId: string,
  ): Promise<CourseProgress> {
    if (!(await this.enrollments.isEnrolled(actor.tenantId, actor.accountId, courseId))) {
      throw new ProgressForbiddenError();
    }
    if (!(await this.lessons.isPublishedInCourse(actor.tenantId, courseId, lessonId))) {
      throw new LessonNotCompletableError();
    }
    await this.repo.record({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      learnerId: actor.accountId,
      courseId,
      lessonId,
      occurredAt: this.clock.now(),
    });
    const progress = await this.getProgress(actor, courseId);
    await this.maybeLatchCourseCompletion(actor, courseId, progress);
    return progress;
  }

  /**
   * Establish the durable course-completion latch (and emit one CourseCompleted event) the first time
   * progress reaches 100%. The latch decision is pure; the idempotent insert + outbox write live in the
   * repository (no SQL here, Art. III). A repeat/concurrent latch is a swallowed P2002 no-op — no second
   * row, no second event (one-time-latch policy).
   */
  private async maybeLatchCourseCompletion(
    actor: Principal,
    courseId: string,
    progress: CourseProgress,
  ): Promise<void> {
    const fact = await this.completions.findFact(actor.tenantId, actor.accountId, courseId);
    if (!shouldLatch(progress.percentage, fact.completed)) return;
    await this.completions.latch({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      learnerId: actor.accountId,
      courseId,
      completedAt: this.clock.now(),
    });
  }

  /** The authoritative completion fact for the actor's own (tenant, learner, course). */
  async getCompletion(actor: Principal, courseId: string): Promise<CourseCompletionFact> {
    return this.completions.findFact(actor.tenantId, actor.accountId, courseId);
  }

  async getProgress(actor: Principal, courseId: string): Promise<CourseProgress> {
    return this.computeFor(actor.tenantId, actor.accountId, courseId);
  }

  /** Progress for an explicit (tenant, learner) — used by 020 to check completion before issuing a cert. */
  async computeFor(tenantId: string, learnerId: string, courseId: string): Promise<CourseProgress> {
    const [completedLessonIds, total] = await Promise.all([
      this.repo.completedLessonIds(tenantId, learnerId, courseId),
      this.lessons.publishedCount(tenantId, courseId),
    ]);
    return {
      completed: completedLessonIds.length,
      total,
      percentage: percentage(completedLessonIds.length, total),
      completedLessonIds,
    };
  }
}
