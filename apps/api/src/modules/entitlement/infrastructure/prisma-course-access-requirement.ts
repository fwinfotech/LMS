import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import { type AccessRequirement, toAccessRequirement } from '../domain/entitlement-decision';
import type { CourseAccessRequirementPort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * Tenant-scoped read of the 011 course access-requirement marking (035 → 011). Fail-closed: a course
 * not visible in this tenant (wrong org, soft-deleted, or missing) resolves as `'paid'` so it is never
 * granted, and any unknown stored value is coerced to `'paid'` (it is never the raw row, FR-007).
 */
@Injectable()
export class PrismaCourseAccessRequirement implements CourseAccessRequirementPort {
  async accessRequirement(tenantId: string, courseId: string): Promise<AccessRequirement> {
    const row = await db().course.findFirst({
      where: { id: courseId, tenantId, deletedAt: null },
      select: { accessRequirement: true },
    });
    if (!row) return 'paid'; // not in this tenant → fail closed, never granted
    return toAccessRequirement(row.accessRequirement);
  }
}
