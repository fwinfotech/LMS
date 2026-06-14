import { Module } from '@nestjs/common';

import { AssessmentsModule } from '../assessments/assessments.module';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { SubmissionsService } from './application/submissions.service';
import {
  PrismaSubmissionRepository,
  SUBMISSION_REPOSITORY,
} from './infrastructure/prisma-submission.repository';
import { SubmissionsController } from './presentation/submissions.controller';

/** Submissions (018). Capture-once-per-attempt, enrolled+within-rules, AV-gated files (Art. II/X/XVIII). */
@Module({
  imports: [AuthModule, AssessmentsModule, MediaModule],
  controllers: [SubmissionsController],
  providers: [
    SubmissionsService,
    { provide: SUBMISSION_REPOSITORY, useClass: PrismaSubmissionRepository },
  ],
  exports: [SubmissionsService], // 019 grading applies grades through it
})
export class SubmissionsModule {}
