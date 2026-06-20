import { Injectable } from '@nestjs/common';

import { RatingSignalAdapter as ReviewsRatingSignalAdapter } from '../../reviews/application/rating-projection.adapter';
import type { RatingSignalPort } from '../domain/ports';

/**
 * 047 — reads 048's per-course rating aggregate as a ranking signal, adapting the reviews module's
 * `RatingSignalPort` (which reports the average as **neutral null** when the course is unrated or below the
 * org minimum, INV-5/FR-008) to this slice's document-building shape (`ratingAvg`/`ratingCount`). All
 * suppression / org-minimum logic stays in 048 — this is a thin shape adapter, tenant-scoped.
 */
@Injectable()
export class RatingSignalAdapter implements RatingSignalPort {
  constructor(private readonly reviews: ReviewsRatingSignalAdapter) {}

  async getRatingSignal(
    tenantId: string,
    courseId: string,
  ): Promise<{ ratingAvg: number | null; ratingCount: number }> {
    const signal = await this.reviews.forCourse(tenantId, courseId);
    return { ratingAvg: signal.average, ratingCount: signal.count };
  }
}
