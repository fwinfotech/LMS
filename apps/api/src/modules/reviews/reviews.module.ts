import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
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
import { ReviewsPiiAdapter } from './infrastructure/reviews-pii.adapter';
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
  imports: [AuthModule, EnrollmentsModule, ProgressModule, ConsentModule],
  controllers: [ReviewsController],
  providers: [
    ReviewsService,
    RatingProjectionAdapter,
    RatingSignalAdapter,
    ReviewsPiiAdapter,
    { provide: REVIEW_REPOSITORY, useClass: PrismaReviewRepository },
    { provide: RATING_READ, useClass: PostgresRatingReadAdapter },
    { provide: ELIGIBILITY_PORT, useClass: EnrollmentEligibilityAdapter },
    { provide: ORG_REVIEW_SETTINGS, useClass: OrgReviewSettingsAdapter },
    { provide: REVIEW_COURSE_OWNER, useClass: PrismaCourseOwnerAdapter },
  ],
  exports: [ReviewsService, RatingProjectionAdapter, RatingSignalAdapter],
})
export class ReviewsModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly reviewsPii: ReviewsPiiAdapter,
  ) {}

  // 048→037: register the reviews PII provider/eraser so export + erasure cover course reviews.
  onModuleInit(): void {
    this.registry.registerProvider(this.reviewsPii);
    this.registry.registerEraser(this.reviewsPii);
  }
}
