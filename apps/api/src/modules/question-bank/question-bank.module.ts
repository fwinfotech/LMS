import { Module } from '@nestjs/common';

import { AssessmentsModule } from '../assessments/assessments.module';
import { AuthModule } from '../auth/auth.module';
import { CoursesModule } from '../courses/courses.module';
import { PoolService } from './application/pool.service';
import { QuestionBankService } from './application/question-bank.service';
import { PrismaBankItemRepository } from './infrastructure/prisma-bank-item.repository';
import {
  PrismaAttemptSelectionRepository,
  PrismaPoolRepository,
} from './infrastructure/prisma-pool.repository';
import { AssessmentExtensionsController } from './presentation/assessment-extensions.controller';
import { QuestionBankController } from './presentation/question-bank.controller';
import {
  ATTEMPT_SELECTION_REPOSITORY,
  BANK_ITEM_REPOSITORY,
  POOL_REPOSITORY,
} from './question-bank.tokens';

/**
 * 044 question bank + pools (ASSESS-DEPTH). Org-scoped reusable item library (versioned), pools with a
 * fixed-per-attempt random draw, and snapshot-on-add into a draft assessment. Imports AssessmentsModule to
 * apply snapshots / pool sections (no cycle — assessments do not import this module).
 */
@Module({
  imports: [AuthModule, CoursesModule, AssessmentsModule],
  controllers: [QuestionBankController, AssessmentExtensionsController],
  providers: [
    QuestionBankService,
    PoolService,
    { provide: BANK_ITEM_REPOSITORY, useClass: PrismaBankItemRepository },
    { provide: POOL_REPOSITORY, useClass: PrismaPoolRepository },
    { provide: ATTEMPT_SELECTION_REPOSITORY, useClass: PrismaAttemptSelectionRepository },
  ],
  exports: [QuestionBankService, PoolService],
})
export class QuestionBankModule {}
