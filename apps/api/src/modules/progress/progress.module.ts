import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { ProgressService } from './application/progress.service';
import {
  CourseCompletionAdapter,
  PrismaCourseCompletionRepository,
} from './infrastructure/prisma-course-completion.repository';
import {
  CompletionAdapter,
  PrismaCompletionRepository,
  PrismaPublishedLessonLookup,
} from './infrastructure/prisma-progress.repository';
import { ProgressController } from './presentation/progress.controller';
import {
  COMPLETION_REPOSITORY,
  COURSE_COMPLETION_PORT,
  COURSE_COMPLETION_REPOSITORY,
  LESSON_LOOKUP,
} from './progress.tokens';

/**
 * Progress tracking (016) + course-completion latch (034). Idempotent lesson completion + course %,
 * supplies 012's CompletionPort; the 034 latch emits one CourseCompleted event and exposes the durable
 * completion fact (CourseCompletionPort) consumed in-process by certificates (020) and gating (012).
 */
@Module({
  imports: [AuthModule, EnrollmentsModule],
  controllers: [ProgressController],
  providers: [
    ProgressService,
    CompletionAdapter,
    CourseCompletionAdapter,
    { provide: COMPLETION_REPOSITORY, useClass: PrismaCompletionRepository },
    { provide: LESSON_LOOKUP, useClass: PrismaPublishedLessonLookup },
    { provide: COURSE_COMPLETION_REPOSITORY, useClass: PrismaCourseCompletionRepository },
    { provide: COURSE_COMPLETION_PORT, useExisting: CourseCompletionAdapter },
  ],
  exports: [ProgressService, CompletionAdapter, CourseCompletionAdapter, COURSE_COMPLETION_PORT],
})
export class ProgressModule {}
