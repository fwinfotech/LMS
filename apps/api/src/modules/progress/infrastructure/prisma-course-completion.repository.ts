import { Inject, Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  CourseCompletionFact,
  CourseCompletionLatchInput,
  CourseCompletionPort,
  CourseCompletionRepository,
} from '../domain/course-completion';
import { COURSE_COMPLETION_REPOSITORY } from '../progress.tokens';

const db = () => getClient('primary');

/**
 * The durable one-time latch (034). `latch` inserts the `CourseCompletion` row and appends the
 * `CourseCompleted` event to the 003 outbox in ONE transaction, on first latch only. A duplicate insert
 * raises P2002 on the `(tenant, learner, course)` unique index — swallowed as an idempotent no-op so a
 * concurrent/repeat latch inserts no second row and emits no second event (Art. II/VII/XIV).
 */
@Injectable()
export class PrismaCourseCompletionRepository implements CourseCompletionRepository {
  async latch(input: CourseCompletionLatchInput): Promise<void> {
    try {
      await db().$transaction(async (tx) => {
        await tx.courseCompletion.create({
          data: {
            id: input.id,
            tenantId: input.tenantId,
            learnerId: input.learnerId,
            courseId: input.courseId,
            completedAt: input.completedAt,
          },
        });
        await appendToOutbox(
          tx,
          {
            name: 'CourseCompleted',
            occurredAt: input.completedAt,
            tenantId: input.tenantId,
            payload: {
              learnerId: input.learnerId,
              courseId: input.courseId,
              completedAt: input.completedAt.toISOString(),
            },
          },
          { aggregateType: 'CourseCompletion', aggregateId: input.id, tenantId: input.tenantId },
        );
      });
    } catch (e) {
      // already latched — idempotent no-op (no duplicate row, no duplicate event).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return;
      throw e;
    }
  }

  async findFact(
    tenantId: string,
    learnerId: string,
    courseId: string,
  ): Promise<CourseCompletionFact> {
    const row = await db().courseCompletion.findUnique({
      where: { tenantId_learnerId_courseId: { tenantId, learnerId, courseId } },
      select: { completedAt: true },
    });
    return row
      ? { completed: true, completedAt: row.completedAt.toISOString() }
      : { completed: false, completedAt: null };
  }
}

/**
 * In-process adapter over the latch table (034). Certificates (020) and path gating (012) consume this to
 * read the durable completion fact instead of re-deriving `percentage === 100`. `isCompleted` reflects the
 * latch presence and stays `true` even after the live percentage drops below 100 (FR-005).
 */
@Injectable()
export class CourseCompletionAdapter implements CourseCompletionPort {
  constructor(
    @Inject(COURSE_COMPLETION_REPOSITORY)
    private readonly repo: CourseCompletionRepository,
  ) {}

  async isCompleted(tenantId: string, learnerId: string, courseId: string): Promise<boolean> {
    return (await this.repo.findFact(tenantId, learnerId, courseId)).completed;
  }

  async completedAt(tenantId: string, learnerId: string, courseId: string): Promise<Date | null> {
    const fact = await this.repo.findFact(tenantId, learnerId, courseId);
    return fact.completedAt !== null ? new Date(fact.completedAt) : null;
  }
}
