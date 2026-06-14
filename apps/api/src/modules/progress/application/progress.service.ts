import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import { LessonNotCompletableError, ProgressForbiddenError } from '../domain/errors';
import type { CompletionRepository, PublishedLessonLookup } from '../domain/ports';
import { type CourseProgress, percentage } from '../domain/progress';
import { COMPLETION_REPOSITORY, LESSON_LOOKUP } from '../progress.tokens';

/** Progress tracking (Art. II/III). Records lesson completion (idempotent, enrolled-only) + computes %. */
@Injectable()
export class ProgressService {
  constructor(
    @Inject(COMPLETION_REPOSITORY) private readonly repo: CompletionRepository,
    @Inject(LESSON_LOOKUP) private readonly lessons: PublishedLessonLookup,
    private readonly enrollments: EnrollmentsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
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
    return this.getProgress(actor, courseId);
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
