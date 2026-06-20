import { Module, type OnModuleInit } from '@nestjs/common';

import { AssessmentsModule } from '../assessments/assessments.module';
import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { MediaModule } from '../media/media.module';
import { SubmissionsService } from './application/submissions.service';
import {
  PrismaSubmissionRepository,
  SUBMISSION_REPOSITORY,
} from './infrastructure/prisma-submission.repository';
import { SubmissionsSubjectDataAdapter } from './infrastructure/submissions-subject-data.adapter';
import { SubmissionsController } from './presentation/submissions.controller';

/** Submissions (018). Capture-once-per-attempt, enrolled+within-rules, AV-gated files (Art. II/X/XVIII). */
@Module({
  imports: [AuthModule, AssessmentsModule, MediaModule, ConsentModule],
  controllers: [SubmissionsController],
  providers: [
    SubmissionsService,
    SubmissionsSubjectDataAdapter,
    { provide: SUBMISSION_REPOSITORY, useClass: PrismaSubmissionRepository },
  ],
  exports: [SubmissionsService], // 019 grading applies grades through it
})
export class SubmissionsModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly adapter: SubmissionsSubjectDataAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.adapter);
    this.registry.registerEraser(this.adapter);
  }
}
