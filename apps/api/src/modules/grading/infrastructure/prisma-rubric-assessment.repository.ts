import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import { NotFoundError } from '@repo/shared-kernel';

import type {
  FinalizeRubricGradeArgs,
  RubricAssessmentRepository,
  RubricGradeResult,
} from '../../rubrics/domain/ports';

const db = () => getClient('primary');

/**
 * 044 rubric grade persistence. Upserts the RubricAssessment + criterion scores AND applies the grade to
 * the submission in ONE transaction, idempotent on (tenant, submission, rubric) (INV-5): a re-grade
 * overwrites the criterion scores and the submission grade — never appends. Emits RubricGradeFinalized.
 */
@Injectable()
export class PrismaRubricAssessmentRepository implements RubricAssessmentRepository {
  async finalize(args: FinalizeRubricGradeArgs): Promise<RubricGradeResult> {
    return db().$transaction(async (tx) => {
      // 1) upsert the rubric assessment record (one per submission+rubric)
      const existing = await tx.rubricAssessment.findUnique({
        where: {
          tenantId_submissionId_rubricId: {
            tenantId: args.tenantId,
            submissionId: args.submissionId,
            rubricId: args.rubricId,
          },
        },
      });
      const rubricAssessmentId = existing ? existing.id : args.id;
      if (existing) {
        await tx.rubricCriterionScore.deleteMany({
          where: { rubricAssessmentId, tenantId: args.tenantId },
        });
        await tx.rubricAssessment.update({
          where: { id: rubricAssessmentId },
          data: { gradedBy: args.gradedBy, gradedAt: args.now },
        });
      } else {
        await tx.rubricAssessment.create({
          data: {
            id: rubricAssessmentId,
            tenantId: args.tenantId,
            submissionId: args.submissionId,
            rubricId: args.rubricId,
            gradedBy: args.gradedBy,
            gradedAt: args.now,
          },
        });
      }
      if (args.selections.length > 0) {
        await tx.rubricCriterionScore.createMany({
          data: args.selections.map((s) => ({
            tenantId: args.tenantId,
            rubricAssessmentId,
            criterionId: s.criterionId,
            levelId: s.levelId,
            comment: s.comment ?? null,
          })),
        });
      }

      // 2) apply the grade to the submission (must already exist — preserves no-grade-before-submission)
      const updated = await tx.submission.updateMany({
        where: { id: args.submissionId, tenantId: args.tenantId },
        data: {
          score: args.score,
          maxScore: args.maxScore,
          feedback: args.feedback,
          status: 'graded',
          gradedBy: args.gradedBy,
          gradedAt: args.now,
        },
      });
      if (updated.count === 0) throw new NotFoundError('Submission not found');

      // 3) emit the finalize event in the same tx (Art. VII outbox); audit is written by the service
      await appendToOutbox(
        tx,
        {
          name: 'RubricGradeFinalized',
          occurredAt: args.now,
          tenantId: args.tenantId,
          payload: {
            submissionId: args.submissionId,
            rubricId: args.rubricId,
            score: args.score,
            maxScore: args.maxScore,
          },
        },
        {
          aggregateType: 'Submission',
          aggregateId: args.submissionId,
          tenantId: args.tenantId,
        },
      );

      return {
        submissionId: args.submissionId,
        score: args.score,
        maxScore: args.maxScore,
        status: 'graded',
        feedback: args.feedback,
      };
    });
  }
}
