import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { AnnouncementAudiencePort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * 033 — AnnouncementAudience adapter. Resolves the announcement recipients:
 *  - organization: every account in the tenant (whole-org audience).
 *  - course: the active enrolled learners of one course (015's enrollment table).
 * Audience targeting is fixed to these two cohorts this release (per Clarifications).
 */
@Injectable()
export class PrismaAnnouncementAudienceAdapter implements AnnouncementAudiencePort {
  async organizationLearners(tenantId: string): Promise<string[]> {
    const rows = await db().account.findMany({
      where: { tenantId, deletedAt: null, status: 'active' },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  async courseLearners(tenantId: string, courseId: string): Promise<string[]> {
    const rows = await db().enrollment.findMany({
      where: { tenantId, courseId, status: 'active' },
      select: { learnerId: true },
    });
    // Distinct learner ids (a learner has one active enrollment per course via the unique key).
    return [...new Set(rows.map((r) => r.learnerId))];
  }
}
