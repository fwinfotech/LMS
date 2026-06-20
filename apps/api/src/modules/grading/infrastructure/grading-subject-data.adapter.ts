import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

/**
 * Grading PII adapter (037, store `grading`). Grading lives on the `submission` row (score/feedback/
 * gradedBy). Exports the submissions a person GRADED (the grading activity attributed to them) and,
 * on erasure, removes their identity as grader so the subject is unrecoverable as an actor.
 */
@Injectable()
export class GradingSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'grading';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const graded = await db().submission.findMany({ where: { tenantId, gradedBy: subjectId } });
    return {
      source: 'grading',
      data: graded.map((r) => ({
        submissionId: r.id,
        assessmentId: r.assessmentId,
        learnerId: r.learnerId,
        score: r.score,
        gradedAt: r.gradedAt?.toISOString() ?? null,
      })),
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Detach the erased subject's identity as the grader (the score itself is the learner's, not PII
    // about the grader); the grader reference is cleared.
    await db().submission.updateMany({
      where: { tenantId, gradedBy: subjectId },
      data: { gradedBy: null },
    });
  }
}
