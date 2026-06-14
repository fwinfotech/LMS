import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesModule } from '../courses/courses.module';
import { MediaAvailabilityAdapter } from '../media/infrastructure/default-adapters';
import { MediaModule } from '../media/media.module';
import { LessonsService } from './application/lessons.service';
import { CourseReader } from './infrastructure/course-reader';
import { NoCompletions } from './infrastructure/default-adapters';
import { LessonContentCheck } from './infrastructure/lesson-content-check';
import { PrismaLessonRepository } from './infrastructure/prisma-lessons.repository';
import { COMPLETION_PORT, LESSON_REPOSITORY, MEDIA_AVAILABILITY } from './lessons.tokens';
import { LessonsController } from './presentation/lessons.controller';

/** Lessons & content (012). Lessons + content blocks beneath 011's sections; extends the publish rule. */
@Module({
  imports: [AuthModule, CoursesModule, MediaModule],
  controllers: [LessonsController],
  providers: [
    LessonsService,
    CourseReader,
    LessonContentCheck,
    { provide: LESSON_REPOSITORY, useClass: PrismaLessonRepository },
    // Real media availability now comes from 013; AllAssetsAvailable remains the test/standalone default.
    { provide: MEDIA_AVAILABILITY, useExisting: MediaAvailabilityAdapter },
    { provide: COMPLETION_PORT, useClass: NoCompletions },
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
