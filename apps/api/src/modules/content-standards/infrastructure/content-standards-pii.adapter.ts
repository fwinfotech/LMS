import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = (): ReturnType<typeof getClient> => getClient('primary');

/**
 * 037 manifest coverage for the 052 `content_standards` PII store (Art. VI). PII lives in the learner's
 * run-time tables — `package_session` (completion/score/resume), `learning_record` (xAPI statements), and
 * `tool_launch` (LTI launches the learner performed). The authoring/config tables (content_package,
 * external_tool_registration, tool_placement, gradable_binding, score_line) are NON_PII and not touched.
 *
 * Export: returns the subject's package sessions, learning records and tool launches. Erasure: deletes
 * those rows (the learner's run-time PII) while retaining the imported packages and tool registrations
 * (NON_PII config) so other learners' content is unaffected.
 */
@Injectable()
export class ContentStandardsPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'content_standards';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const sessions = await db().packageSession.findMany({
      where: { tenantId, learnerId: subjectId },
    });
    const sessionIds = sessions.map((s) => s.id);
    const [records, launches] = await Promise.all([
      sessionIds.length > 0
        ? db().learningRecord.findMany({
            where: { tenantId, packageSessionId: { in: sessionIds } },
          })
        : Promise.resolve([]),
      db().toolLaunch.findMany({ where: { tenantId, learnerId: subjectId } }),
    ]);
    return {
      source: 'content_standards',
      data: {
        packageSessions: sessions.map((s) => ({
          packageId: s.packageId,
          lessonId: s.lessonId,
          completionStatus: s.completionStatus,
          successStatus: s.successStatus,
          scoreScaled: s.scoreScaled === null ? null : Number(s.scoreScaled),
          createdAt: s.createdAt.toISOString(),
        })),
        learningRecords: records.map((r) => ({
          verbId: r.verbId,
          storedAt: r.storedAt.toISOString(),
        })),
        toolLaunches: launches.map((l) => ({
          placementId: l.placementId,
          status: l.status,
          createdAt: l.createdAt.toISOString(),
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    const sessions = await db().packageSession.findMany({
      where: { tenantId, learnerId: subjectId },
      select: { id: true },
    });
    const sessionIds = sessions.map((s) => s.id);
    if (sessionIds.length > 0) {
      await db().learningRecord.deleteMany({
        where: { tenantId, packageSessionId: { in: sessionIds } },
      });
    }
    await db().packageSession.deleteMany({ where: { tenantId, learnerId: subjectId } });
    await db().toolLaunch.deleteMany({ where: { tenantId, learnerId: subjectId } });
  }
}
