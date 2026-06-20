import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { DomainEvent } from '@repo/shared-kernel';

import { ResponseAlreadyExistsError } from '../domain/errors';
import type {
  ListReviewsQuery,
  ResponseRecord,
  ReviewPage,
  ReviewRecord,
  ReviewRepository,
  ReviewWithResponse,
  UpsertReviewInput,
  UpsertReviewResult,
} from '../domain/ports';
import type { ReviewState } from '../domain/rating-aggregate';

const db = () => getClient('primary');

interface ReviewRow {
  id: string;
  tenantId: string;
  courseId: string;
  learnerId: string;
  stars: number;
  comment: string | null;
  state: string;
  editedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

const toRecord = (r: ReviewRow): ReviewRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  courseId: r.courseId,
  learnerId: r.learnerId,
  stars: r.stars,
  comment: r.comment,
  state: r.state as ReviewState,
  editedAt: r.editedAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  deletedAt: r.deletedAt,
});

const courseReviewedEvent = (
  occurredAt: Date,
  tenantId: string,
  payload: { reviewId: string; courseId: string; learnerId: string; stars: number },
): DomainEvent => ({
  name: 'CourseReviewed',
  occurredAt,
  tenantId,
  payload,
});

@Injectable()
export class PrismaReviewRepository implements ReviewRepository {
  async upsert(input: UpsertReviewInput): Promise<UpsertReviewResult> {
    return db().$transaction(async (tx) => {
      const existing = await tx.courseReview.findUnique({
        where: {
          tenantId_courseId_learnerId: {
            tenantId: input.tenantId,
            courseId: input.courseId,
            learnerId: input.learnerId,
          },
        },
      });

      if (existing) {
        const updated = await tx.courseReview.update({
          where: { id: existing.id },
          data: { stars: input.stars, comment: input.comment, editedAt: input.now },
        });
        return { review: toRecord(updated), created: false };
      }

      const created = await tx.courseReview.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          courseId: input.courseId,
          learnerId: input.learnerId,
          stars: input.stars,
          comment: input.comment,
          state: 'visible',
        },
      });
      // Emit CourseReviewed only on first create (FR-015, single owner).
      await appendToOutbox(
        tx,
        courseReviewedEvent(input.now, input.tenantId, {
          reviewId: created.id,
          courseId: input.courseId,
          learnerId: input.learnerId,
          stars: input.stars,
        }),
        { aggregateType: 'CourseReview', aggregateId: created.id, tenantId: input.tenantId },
      );
      return { review: toRecord(created), created: true };
    });
  }

  async findById(tenantId: string, reviewId: string): Promise<ReviewRecord | null> {
    const r = await db().courseReview.findFirst({ where: { id: reviewId, tenantId } });
    return r ? toRecord(r) : null;
  }

  async findOwn(
    tenantId: string,
    courseId: string,
    learnerId: string,
  ): Promise<ReviewRecord | null> {
    const r = await db().courseReview.findFirst({ where: { tenantId, courseId, learnerId } });
    return r ? toRecord(r) : null;
  }

  async softDelete(tenantId: string, reviewId: string, now: Date): Promise<void> {
    await db().courseReview.updateMany({
      where: { id: reviewId, tenantId },
      data: { deletedAt: now },
    });
  }

  async setState(tenantId: string, reviewId: string, state: ReviewState, now: Date): Promise<void> {
    await db().courseReview.updateMany({
      where: { id: reviewId, tenantId },
      data: { state, updatedAt: now },
    });
  }

  async list(query: ListReviewsQuery): Promise<ReviewPage> {
    const where = {
      tenantId: query.tenantId,
      courseId: query.courseId,
      deletedAt: null,
      ...(query.includeHidden ? {} : { state: 'visible' }),
    };
    const [rows, total] = await Promise.all([
      db().courseReview.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      db().courseReview.count({ where }),
    ]);
    const reviewIds = rows.map((r) => r.id);
    const responses =
      reviewIds.length > 0
        ? await db().reviewResponse.findMany({
            where: { tenantId: query.tenantId, reviewId: { in: reviewIds } },
          })
        : [];
    const byReview = new Map<string, ResponseRecord>();
    for (const resp of responses) {
      byReview.set(resp.reviewId, {
        id: resp.id,
        tenantId: resp.tenantId,
        reviewId: resp.reviewId,
        responderId: resp.responderId,
        body: resp.body,
        createdAt: resp.createdAt,
      });
    }
    const items: ReviewWithResponse[] = rows.map((r) => ({
      ...toRecord(r),
      response: byReview.get(r.id) ?? null,
    }));
    return { items, total, page: query.page, limit: query.limit };
  }

  async createReport(input: {
    id: string;
    tenantId: string;
    reviewId: string;
    reporterId: string;
    reason: string;
  }): Promise<void> {
    await db().reviewReport.create({ data: input });
  }

  async createResponse(input: {
    id: string;
    tenantId: string;
    reviewId: string;
    responderId: string;
    body: string;
  }): Promise<ResponseRecord> {
    const existing = await db().reviewResponse.findUnique({
      where: { reviewId: input.reviewId },
    });
    if (existing) throw new ResponseAlreadyExistsError();
    try {
      const r = await db().reviewResponse.create({ data: input });
      return {
        id: r.id,
        tenantId: r.tenantId,
        reviewId: r.reviewId,
        responderId: r.responderId,
        body: r.body,
        createdAt: r.createdAt,
      };
    } catch {
      // Lost the unique(reviewId) race — surface the conflict (INV-3).
      throw new ResponseAlreadyExistsError();
    }
  }
}
