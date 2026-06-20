import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { ProgressModule } from '../progress/progress.module';
import {
  RatingProjectionAdapter,
  RatingSignalAdapter,
} from './application/rating-projection.adapter';
import { ReviewsService } from './application/reviews.service';
import { EnrollmentEligibilityAdapter } from './infrastructure/enrollment-eligibility.adapter';
import { OrgReviewSettingsAdapter } from './infrastructure/org-review-settings.adapter';
import { PostgresRatingReadAdapter } from './infrastructure/postgres-rating-read.adapter';
import { PrismaCourseOwnerAdapter } from './infrastructure/prisma-course-owner.adapter';
import { PrismaReviewRepository } from './infrastructure/prisma-review.repository';
import { ReviewsController } from './presentation/reviews.controller';
import {
  ELIGIBILITY_PORT,
  ORG_REVIEW_SETTINGS,
  RATING_READ,
  REVIEW_COURSE_OWNER,
  REVIEW_REPOSITORY,
} from './reviews.tokens';

/**
 * Course ratings & reviews (048). One-per-learner upsert, recompute-on-read aggregate (average
 * suppressed below the org minimum), moderation (report/hide/restore) audited, single instructor
 * response, and `CourseReviewed` on first create. Exports the projection/signal adapters so 014
 * (catalog) and 047 (search) bind `RatingProjectionPort` / `RatingSignalPort` to them.
 */
@Module({
  imports: [AuthModule, EnrollmentsModule, ProgressModule],
  controllers: [ReviewsController],
  providers: [
    ReviewsService,
    RatingProjectionAdapter,
    RatingSignalAdapter,
    { provide: REVIEW_REPOSITORY, useClass: PrismaReviewRepository },
    { provide: RATING_READ, useClass: PostgresRatingReadAdapter },
    { provide: ELIGIBILITY_PORT, useClass: EnrollmentEligibilityAdapter },
    { provide: ORG_REVIEW_SETTINGS, useClass: OrgReviewSettingsAdapter },
    { provide: REVIEW_COURSE_OWNER, useClass: PrismaCourseOwnerAdapter },
  ],
  exports: [ReviewsService, RatingProjectionAdapter, RatingSignalAdapter],
})
export class ReviewsModule {}
