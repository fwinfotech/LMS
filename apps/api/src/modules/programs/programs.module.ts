import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { ProgramsService } from './application/programs.service';
import { VerifyCredentialService } from './application/verify-credential.service';
import { PrismaProgramRepository } from './infrastructure/prisma-program.repository';
import { PrismaProgramCredentialRepository } from './infrastructure/prisma-program-credential.repository';
import { PrismaProgramEnrollmentRepository } from './infrastructure/prisma-program-enrollment.repository';
import {
  CourseCompletionAdapter,
  CourseLookupAdapter,
  EnrollmentGrantAdapter,
} from './infrastructure/program-adapters';
import { ProgramCredentialVerifyController } from './presentation/program-credential-verify.controller';
import { ProgramsController } from './presentation/programs.controller';
import {
  COURSE_COMPLETION,
  COURSE_LOOKUP,
  ENROLLMENT_GRANT,
  PROGRAM_CREDENTIAL_REPOSITORY,
  PROGRAM_ENROLLMENT_REPOSITORY,
  PROGRAM_REPOSITORY,
} from './programs.tokens';

/**
 * 051 — Learning Paths & Programs (higher-order curriculum). Composes 011 courses (member validation),
 * 015 enrollments (the per-course access a program implies, via the grant adapter), and 034's
 * CourseCompletion latch (the single source of "course done"). Exports `ProgramsService` so the worker's
 * CourseCompleted consumer can drive `evaluateCompletion`. AuthModule → PolicyService + JwtAuthGuard;
 * EnrollmentsModule → EnrollmentsService for the grant adapter (FR-007 — access flows through 015).
 */
@Module({
  imports: [AuthModule, EnrollmentsModule],
  controllers: [ProgramsController, ProgramCredentialVerifyController],
  providers: [
    ProgramsService,
    VerifyCredentialService,
    { provide: PROGRAM_REPOSITORY, useClass: PrismaProgramRepository },
    { provide: PROGRAM_ENROLLMENT_REPOSITORY, useClass: PrismaProgramEnrollmentRepository },
    { provide: PROGRAM_CREDENTIAL_REPOSITORY, useClass: PrismaProgramCredentialRepository },
    { provide: COURSE_LOOKUP, useClass: CourseLookupAdapter },
    { provide: COURSE_COMPLETION, useClass: CourseCompletionAdapter },
    { provide: ENROLLMENT_GRANT, useClass: EnrollmentGrantAdapter },
  ],
  exports: [ProgramsService],
})
export class ProgramsModule {}
