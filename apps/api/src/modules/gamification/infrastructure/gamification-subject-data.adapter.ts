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
 * Gamification PII adapter (037, store `gamification`). Exports a learner's awards, points and badges
 * and renders them unrecoverable on erasure.
 */
@Injectable()
export class GamificationSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'gamification';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const rows = await db().gamificationAward.findMany({
      where: { tenantId, learnerId: subjectId },
    });
    return {
      source: 'gamification',
      data: rows.map((r) => ({
        sourceType: r.sourceType,
        sourceId: r.sourceId,
        points: r.points,
        badge: r.badge,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    await db().gamificationAward.deleteMany({ where: { tenantId, learnerId: subjectId } });
  }
}
