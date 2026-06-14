import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type { CompletionPort } from '../../lessons/domain/ports';
import type { CompletionRepository, PublishedLessonLookup } from '../domain/ports';

const db = () => getClient('primary');

@Injectable()
export class PrismaCompletionRepository implements CompletionRepository {
  async record(input: {
    id: string;
    tenantId: string;
    learnerId: string;
    courseId: string;
    lessonId: string;
    occurredAt: Date;
  }): Promise<void> {
    try {
      await db().$transaction(async (tx) => {
        await tx.lessonCompletion.create({
          data: {
            id: input.id,
            tenantId: input.tenantId,
            learnerId: input.learnerId,
            courseId: input.courseId,
            lessonId: input.lessonId,
            completedAt: input.occurredAt,
          },
        });
        await appendToOutbox(
          tx,
          {
            name: 'LessonCompleted',
            occurredAt: input.occurredAt,
            tenantId: input.tenantId,
            payload: {
              learnerId: input.learnerId,
              courseId: input.courseId,
              lessonId: input.lessonId,
            },
          },
          { aggregateType: 'LessonCompletion', aggregateId: input.id, tenantId: input.tenantId },
        );
      });
    } catch (e) {
      // already completed — idempotent no-op (no duplicate event)
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return;
      throw e;
    }
  }

  async completedLessonIds(
    tenantId: string,
    learnerId: string,
    courseId: string,
  ): Promise<string[]> {
    const rows = await db().lessonCompletion.findMany({
      where: { tenantId, learnerId, courseId },
      select: { lessonId: true },
    });
    return rows.map((r) => r.lessonId);
  }
}

@Injectable()
export class PrismaPublishedLessonLookup implements PublishedLessonLookup {
  async isPublishedInCourse(
    tenantId: string,
    courseId: string,
    lessonId: string,
  ): Promise<boolean> {
    const count = await db().lesson.count({
      where: { id: lessonId, tenantId, courseId, published: true, deletedAt: null },
    });
    return count > 0;
  }
  async publishedCount(tenantId: string, courseId: string): Promise<number> {
    return db().lesson.count({ where: { tenantId, courseId, published: true, deletedAt: null } });
  }
}

/** Implements 012's CompletionPort so lesson prerequisite gating uses real completions (016 integration). */
@Injectable()
export class CompletionAdapter implements CompletionPort {
  async completedLessonIds(
    tenantId: string,
    learnerId: string,
    courseId: string,
  ): Promise<Set<string>> {
    const rows = await db().lessonCompletion.findMany({
      where: { tenantId, learnerId, courseId },
      select: { lessonId: true },
    });
    return new Set(rows.map((r) => r.lessonId));
  }
}
