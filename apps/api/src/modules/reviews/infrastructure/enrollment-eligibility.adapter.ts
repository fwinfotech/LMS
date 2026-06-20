import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import { ProgressService } from '../../progress/application/progress.service';
import type { EligibilityPort, EligibilityResult } from '../domain/ports';

const db = () => getClient('primary');

/**
 * Resolves review eligibility (FR-003). Default = any active enrollment in the course within the org;
 * when the org's `reviews.require_completion` toggle is on, the learner must also have 100% progress
 * (read from 016). A course not in the actor's org is refused with `course_not_in_org`.
 */
@Injectable()
export class EnrollmentEligibilityAdapter implements EligibilityPort {
  constructor(
    private readonly enrollments: EnrollmentsService,
    private readonly progress: ProgressService,
  ) {}

  async check(tenantId: string, learnerId: string, courseId: string): Promise<EligibilityResult> {
    const course = await db().course.findFirst({
      where: { id: courseId, tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!course) return { eligible: false, reason: 'course_not_in_org' };

    if (!(await this.enrollments.isEnrolled(tenantId, learnerId, courseId))) {
      return { eligible: false, reason: 'not_enrolled' };
    }

    if (await this.requiresCompletion(tenantId)) {
      const progress = await this.progress.computeFor(tenantId, learnerId, courseId);
      if (progress.percentage < 100) {
        return { eligible: false, reason: 'completion_required' };
      }
    }
    return { eligible: true, reason: null };
  }

  private async requiresCompletion(tenantId: string): Promise<boolean> {
    const setting = await db().organizationPolicySetting.findUnique({
      where: { tenantId_key: { tenantId, key: 'reviews.require_completion' } },
    });
    return setting?.value === 'true';
  }
}
