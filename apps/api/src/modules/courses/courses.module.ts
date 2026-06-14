import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { CourseContentRegistry } from './application/course-content.registry';
import { CoursesService } from './application/courses.service';
import { COURSE_REPOSITORY } from './courses.tokens';
import { PrismaCourseRepository } from './infrastructure/prisma-courses.repository';
import { CoursesController } from './presentation/courses.controller';

/** Courses management (011). Course shell + draft→published lifecycle, no-publish-without-content (Art. II). */
@Module({
  imports: [AuthModule],
  controllers: [CoursesController],
  providers: [
    CoursesService,
    CourseContentRegistry,
    { provide: COURSE_REPOSITORY, useClass: PrismaCourseRepository },
  ],
  // CourseContentRegistry lets 012 extend the publish rule (each section needs a published lesson).
  exports: [CoursesService, CourseContentRegistry],
})
export class CoursesModule {}
