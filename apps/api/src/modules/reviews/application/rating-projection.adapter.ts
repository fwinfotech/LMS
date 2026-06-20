import { Inject, Injectable } from '@nestjs/common';

import type {
  OrgReviewSettingsPort,
  RatingProjectionPort,
  RatingReadPort,
  RatingSignal,
  RatingSignalPort,
} from '../domain/ports';
import type { CourseRatingAggregate } from '../domain/rating-aggregate';
import { computeAggregate } from '../domain/rating-aggregate';
import { ORG_REVIEW_SETTINGS, RATING_READ } from '../reviews.tokens';

/**
 * Supplies 014 (catalog) the per-course aggregate (FR-005). Tenant-scoped; average suppressed below the
 * org minimum (FR-017). No cross-organization exposure.
 */
@Injectable()
export class RatingProjectionAdapter implements RatingProjectionPort {
  constructor(
    @Inject(RATING_READ) private readonly ratings: RatingReadPort,
    @Inject(ORG_REVIEW_SETTINGS) private readonly settings: OrgReviewSettingsPort,
  ) {}

  async forCourse(tenantId: string, courseId: string): Promise<CourseRatingAggregate> {
    const [tally, min] = await Promise.all([
      this.ratings.tally(tenantId, courseId),
      this.settings.minForAverage(tenantId),
    ]);
    return computeAggregate(tally, min);
  }
}

/**
 * Supplies 047 (search ranking) the per-course rating *signal* (FR-006). The average is reported
 * **neutral (null), not zero**, when the course is unrated or below the org minimum (INV-5, SC-006);
 * 047 owns the blend against relevance and recency.
 */
@Injectable()
export class RatingSignalAdapter implements RatingSignalPort {
  constructor(private readonly projection: RatingProjectionAdapter) {}

  async forCourse(tenantId: string, courseId: string): Promise<RatingSignal> {
    const agg = await this.projection.forCourse(tenantId, courseId);
    return { courseId, average: agg.average, count: agg.count };
  }
}
