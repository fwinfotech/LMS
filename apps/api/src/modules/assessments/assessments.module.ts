import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { CoursesModule } from '../courses/courses.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { ASSESSMENT_REPOSITORY, AssessmentsService } from './application/assessments.service';
import { PrismaAssessmentRepository } from './infrastructure/prisma-assessment.repository';
import { AssessmentsController } from './presentation/assessments.controller';

/** Assessments & quizzes (017). Authoring + attempt rules + enrolled-learner take view (Art. II/XV). */
@Module({
  imports: [AuthModule, CoursesModule, EnrollmentsModule],
  controllers: [AssessmentsController],
  providers: [
    AssessmentsService,
    { provide: ASSESSMENT_REPOSITORY, useClass: PrismaAssessmentRepository },
  ],
  exports: [AssessmentsService],
})
export class AssessmentsModule {}
