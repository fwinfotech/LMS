import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

/**
 * Reviews PII adapter (048 → 037 manifest store `reviews`). A subject can appear as the author of a
 * course review (learnerId + free-text comment), the reporter of a review (reporterId + free-text
 * reason), or the responder to a review (responderId + free-text body). The subject's account id is the
 * link and is pseudonymized account-side on erasure; here we redact the FREE-TEXT fields so nothing the
 * subject wrote survives in cleartext, keeping the rows so aggregate rating counts stay consistent.
 * The provider includes all three in the subject's export.
 */
@Injectable()
export class ReviewsPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'reviews';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const [reviews, reports, responses] = await Promise.all([
      db().courseReview.findMany({ where: { tenantId, learnerId: subjectId } }),
      db().reviewReport.findMany({ where: { tenantId, reporterId: subjectId } }),
      db().reviewResponse.findMany({ where: { tenantId, responderId: subjectId } }),
    ]);
    return {
      source: 'reviews',
      data: {
        authored: reviews.map((r) => ({
          id: r.id,
          courseId: r.courseId,
          stars: r.stars,
          comment: r.comment,
          state: r.state,
          createdAt: r.createdAt.toISOString(),
        })),
        reported: reports.map((r) => ({ id: r.id, reviewId: r.reviewId, reason: r.reason })),
        responses: responses.map((r) => ({ id: r.id, reviewId: r.reviewId, body: r.body })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Redact free-text the subject authored (FR-008); rows survive so visible-review counts stay stable.
    await Promise.all([
      db().courseReview.updateMany({
        where: { tenantId, learnerId: subjectId },
        data: { comment: null },
      }),
      db().reviewReport.updateMany({
        where: { tenantId, reporterId: subjectId },
        data: { reason: '' },
      }),
      db().reviewResponse.updateMany({
        where: { tenantId, responderId: subjectId },
        data: { body: '' },
      }),
    ]);
  }
}
