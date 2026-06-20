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
 * Progress PII adapter (037, store `progress`). Exports a learner's lesson- and course-completion
 * records and renders them unrecoverable on erasure.
 */
@Injectable()
export class ProgressSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'progress';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const [lessons, courses] = await Promise.all([
      db().lessonCompletion.findMany({ where: { tenantId, learnerId: subjectId } }),
      db().courseCompletion.findMany({ where: { tenantId, learnerId: subjectId } }),
    ]);
    return {
      source: 'progress',
      data: {
        lessonCompletions: lessons.map((l) => ({
          lessonId: l.lessonId,
          courseId: l.courseId,
          completedAt: l.completedAt.toISOString(),
        })),
        courseCompletions: courses.map((c) => ({
          courseId: c.courseId,
          completedAt: c.completedAt.toISOString(),
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    await db().lessonCompletion.deleteMany({ where: { tenantId, learnerId: subjectId } });
    await db().courseCompletion.deleteMany({ where: { tenantId, learnerId: subjectId } });
  }
}
