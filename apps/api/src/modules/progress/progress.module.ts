import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { ProgressService } from './application/progress.service';
import {
  CompletionAdapter,
  PrismaCompletionRepository,
  PrismaPublishedLessonLookup,
} from './infrastructure/prisma-progress.repository';
import { ProgressController } from './presentation/progress.controller';
import { COMPLETION_REPOSITORY, LESSON_LOOKUP } from './progress.tokens';

/** Progress tracking (016). Idempotent lesson completion + course %, supplies 012's CompletionPort. */
@Module({
  imports: [AuthModule, EnrollmentsModule],
  controllers: [ProgressController],
  providers: [
    ProgressService,
    CompletionAdapter,
    { provide: COMPLETION_REPOSITORY, useClass: PrismaCompletionRepository },
    { provide: LESSON_LOOKUP, useClass: PrismaPublishedLessonLookup },
  ],
  exports: [ProgressService, CompletionAdapter],
})
export class ProgressModule {}
