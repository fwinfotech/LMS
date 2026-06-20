import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { EntitlementModule } from '../entitlement/entitlement.module';
import { EnrollmentsService } from './application/enrollments.service';
import { COURSE_LOOKUP, ENROLLMENT_REPOSITORY } from './enrollments.tokens';
import { EnrollmentsSubjectDataAdapter } from './infrastructure/enrollments-subject-data.adapter';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from './infrastructure/prisma-enrollment.repository';
import { EnrollmentsController } from './presentation/enrollments.controller';

/** Enrollment & access (015). Idempotent, entitlement-gated, one-tenant enrollment (Art. II/IV). */
@Module({
  // AuthModule → PolicyService + JwtAuthGuard; EntitlementModule → the rebound ENTITLEMENT guard (035).
  // ConsentModule → SubjectDataRegistry (037: register the enrollments PII provider/eraser).
  imports: [AuthModule, EntitlementModule, ConsentModule],
  controllers: [EnrollmentsController],
  providers: [
    EnrollmentsService,
    EnrollmentsSubjectDataAdapter,
    { provide: ENROLLMENT_REPOSITORY, useClass: PrismaEnrollmentRepository },
    { provide: COURSE_LOOKUP, useClass: PrismaCourseLookup },
  ],
  // isEnrolled() is consumed by content/progress features (012/016) to gate access.
  exports: [EnrollmentsService],
})
export class EnrollmentsModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly adapter: EnrollmentsSubjectDataAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.adapter);
    this.registry.registerEraser(this.adapter);
  }
}
