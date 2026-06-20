import { Module } from '@nestjs/common';

import { AssessmentsModule } from '../assessments/assessments.module';
import { AuthModule } from '../auth/auth.module';
import { CoursesModule } from '../courses/courses.module';
import { RubricsService } from './application/rubrics.service';
import { PrismaRubricRepository } from './infrastructure/prisma-rubric.repository';
import { RubricsController } from './presentation/rubrics.controller';
import { RUBRIC_REPOSITORY } from './rubrics.tokens';

/**
 * 044 rubrics (ASSESS-DEPTH). Reusable criteria × levels grids, attachable to an assessment. Exports
 * RubricsService for GradingModule (rubric grading). Imports AssessmentsModule for attach + owner authz.
 */
@Module({
  imports: [AuthModule, CoursesModule, AssessmentsModule],
  controllers: [RubricsController],
  providers: [RubricsService, { provide: RUBRIC_REPOSITORY, useClass: PrismaRubricRepository }],
  exports: [RubricsService],
})
export class RubricsModule {}
