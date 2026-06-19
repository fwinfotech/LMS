import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesModule } from '../courses/courses.module';
import { EntitlementModule } from '../entitlement/entitlement.module';
import { MediaAvailabilityAdapter } from '../media/infrastructure/default-adapters';
import { MediaModule } from '../media/media.module';
import { CompletionAdapter } from '../progress/infrastructure/prisma-progress.repository';
import { ProgressModule } from '../progress/progress.module';
import { LessonsService } from './application/lessons.service';
import { CourseReader } from './infrastructure/course-reader';
import { LessonContentCheck } from './infrastructure/lesson-content-check';
import { PrismaLessonRepository } from './infrastructure/prisma-lessons.repository';
import { COMPLETION_PORT, LESSON_REPOSITORY, MEDIA_AVAILABILITY } from './lessons.tokens';
import { LessonsController } from './presentation/lessons.controller';

/** Lessons & content (012). Lessons + content blocks beneath 011's sections; extends the publish rule. */
@Module({
  // EntitlementModule supplies the rebound ENTITLEMENT guard (035) consulted on content access.
  imports: [AuthModule, CoursesModule, MediaModule, ProgressModule, EntitlementModule],
  controllers: [LessonsController],
  providers: [
    LessonsService,
    CourseReader,
    LessonContentCheck,
    { provide: LESSON_REPOSITORY, useClass: PrismaLessonRepository },
    // Real media availability (013) + real completions (016); test/standalone defaults stay in tests.
    { provide: MEDIA_AVAILABILITY, useExisting: MediaAvailabilityAdapter },
    { provide: COMPLETION_PORT, useExisting: CompletionAdapter },
  ],
  exports: [LessonsService],
})
export class LessonsModule implements OnModuleInit {
  constructor(
    private readonly registry: CourseContentRegistry,
    private readonly check: LessonContentCheck,
  ) {}

  // Extend 011's course-publish rule: every section must have a published lesson.
  onModuleInit(): void {
    this.registry.register(this.check);
  }
}
