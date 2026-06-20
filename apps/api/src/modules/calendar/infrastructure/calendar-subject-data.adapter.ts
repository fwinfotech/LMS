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
 * Calendar PII adapter (037, store `calendar`). The calendar is a DERIVED view over a learner's
 * enrollments + the assessments' due dates — it owns no personal-data table of its own. The provider
 * exports the learner's current set of upcoming-deadline course ids (the personal slice of the view);
 * the eraser is a no-op because the underlying enrollment rows are rendered unrecoverable by the
 * `enrollments` eraser, after which the derived view yields nothing. The store is still registered so
 * the completeness gate has explicit, reviewed coverage rather than a silent gap (FR-002/014).
 */
@Injectable()
export class CalendarSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'calendar';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const enrollments = await db().enrollment.findMany({
      where: { tenantId, learnerId: subjectId, status: 'active' },
      select: { courseId: true },
    });
    const courseIds = enrollments.map((e) => e.courseId);
    const dueDates =
      courseIds.length === 0
        ? []
        : await db().assessment.findMany({
            where: {
              tenantId,
              courseId: { in: courseIds },
              published: true,
              dueAt: { not: null },
              deletedAt: null,
            },
            select: { courseId: true, title: true, dueAt: true },
          });
    return {
      source: 'calendar',
      data: dueDates.map((d) => ({
        courseId: d.courseId,
        title: d.title,
        dueAt: d.dueAt?.toISOString() ?? null,
      })),
    };
  }

  async erase(): Promise<void> {
    // Intentionally a no-op: the calendar is derived; erasing the `enrollments` store empties this view.
  }
}
