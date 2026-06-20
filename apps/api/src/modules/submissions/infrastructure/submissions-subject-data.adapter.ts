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
 * Submissions PII adapter (037, store `submissions`). Exports a learner's assessment submissions
 * (answers, scores, feedback) and scrubs the free-text answers/feedback on erasure while leaving the
 * structural attempt record (the score linkage to an already-pseudonymized account is not cleartext PII).
 */
@Injectable()
export class SubmissionsSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'submissions';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const rows = await db().submission.findMany({ where: { tenantId, learnerId: subjectId } });
    return {
      source: 'submissions',
      data: rows.map((r) => ({
        assessmentId: r.assessmentId,
        courseId: r.courseId,
        attemptNumber: r.attemptNumber,
        answers: r.answers,
        status: r.status,
        score: r.score,
        maxScore: r.maxScore,
        feedback: r.feedback,
        submittedAt: r.submittedAt.toISOString(),
      })),
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Scrub the learner-authored answers, file references and feedback (cleartext PII). answers/
    // fileAssetIds are NOT NULL JSON — reset to an empty array rather than NULL.
    await db().submission.updateMany({
      where: { tenantId, learnerId: subjectId },
      data: { answers: [], fileAssetIds: [], feedback: null },
    });
  }
}
