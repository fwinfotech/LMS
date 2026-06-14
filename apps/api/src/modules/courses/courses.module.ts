import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { CoursesService } from './application/courses.service';
import { COURSE_REPOSITORY } from './courses.tokens';
import { PrismaCourseRepository } from './infrastructure/prisma-courses.repository';
import { CoursesController } from './presentation/courses.controller';

/** Courses management (011). Course shell + draft→published lifecycle, no-publish-without-content (Art. II). */
@Module({
  imports: [AuthModule],
  controllers: [CoursesController],
  providers: [CoursesService, { provide: COURSE_REPOSITORY, useClass: PrismaCourseRepository }],
  exports: [CoursesService],
})
export class CoursesModule {}
