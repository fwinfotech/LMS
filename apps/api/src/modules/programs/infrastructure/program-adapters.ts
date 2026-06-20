import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { Principal } from '../../auth/application/policy.service';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import type { CourseCompletionPort, CourseLookupPort, EnrollmentGrantPort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * 051 — member-eligibility lookup over 011 courses (FR-002): a course may only be a member if it exists,
 * is published, and belongs to the program's tenant. Tenant scoping makes "same tenant" implicit.
 */
@Injectable()
export class CourseLookupAdapter implements CourseLookupPort {
  async isPublishedInTenant(tenantId: string, courseId: string): Promise<boolean> {
    const count = await db().course.count({
      where: { id: courseId, tenantId, lifecycleState: 'published', deletedAt: null },
    });
    return count > 0;
  }
}

/**
 * 051 — reads 034's `CourseCompletion` latch as the single source of "course done" (FR-009). Returns the
 * set of course ids the learner has latched in this tenant; never re-derives completion from progress.
 */
@Injectable()
export class CourseCompletionAdapter implements CourseCompletionPort {
  async completedCourseIds(tenantId: string, learnerId: string): Promise<Set<string>> {
    const rows = await db().courseCompletion.findMany({
      where: { tenantId, learnerId },
      select: { courseId: true },
    });
    return new Set(rows.map((r) => r.courseId));
  }
}

/**
 * 051 — routes a per-course grant through 015's authority (FR-007). The program never writes course
 * access directly; it calls `EnrollmentsService.enroll` as a self-enroll for the learner, so the
 * per-course access decision (published + entitlement) always belongs to 015.
 */
@Injectable()
export class EnrollmentGrantAdapter implements EnrollmentGrantPort {
  constructor(private readonly enrollments: EnrollmentsService) {}

  async grant(tenantId: string, learnerId: string, courseId: string): Promise<void> {
    // The learner self-enrolls (role 'learner' → assertCanManage passes for own account).
    const learnerActor: Principal = { accountId: learnerId, tenantId, role: 'learner' };
    await this.enrollments.enroll(learnerActor, courseId, learnerId);
  }
}
