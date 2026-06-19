import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { EntitlementModule } from '../entitlement/entitlement.module';
import { EnrollmentsService } from './application/enrollments.service';
import { COURSE_LOOKUP, ENROLLMENT_REPOSITORY } from './enrollments.tokens';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from './infrastructure/prisma-enrollment.repository';
import { EnrollmentsController } from './presentation/enrollments.controller';

/** Enrollment & access (015). Idempotent, entitlement-gated, one-tenant enrollment (Art. II/IV). */
@Module({
  // AuthModule → PolicyService + JwtAuthGuard; EntitlementModule → the rebound ENTITLEMENT guard (035).
  imports: [AuthModule, EntitlementModule],
  controllers: [EnrollmentsController],
  providers: [
    EnrollmentsService,
    { provide: ENROLLMENT_REPOSITORY, useClass: PrismaEnrollmentRepository },
    { provide: COURSE_LOOKUP, useClass: PrismaCourseLookup },
  ],
  // isEnrolled() is consumed by content/progress features (012/016) to gate access.
  exports: [EnrollmentsService],
})
export class EnrollmentsModule {}
