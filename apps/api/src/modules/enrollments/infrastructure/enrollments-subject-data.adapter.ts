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
 * Enrollments PII adapter (037, store `enrollments`). Exports a learner's course enrollments and renders
 * them unrecoverable on erasure. Registered against 009's SubjectDataRegistry at module init.
 */
@Injectable()
export class EnrollmentsSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'enrollments';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const rows = await db().enrollment.findMany({ where: { tenantId, learnerId: subjectId } });
    return {
      source: 'enrollments',
      data: rows.map((r) => ({
        courseId: r.courseId,
        status: r.status,
        enrolledAt: r.enrolledAt.toISOString(),
        withdrawnAt: r.withdrawnAt?.toISOString() ?? null,
      })),
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    await db().enrollment.deleteMany({ where: { tenantId, learnerId: subjectId } });
  }
}
