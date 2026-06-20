import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { CourseOwnerLookupPort } from '../domain/ports';

const db = () => getClient('primary');

/** Resolves a course's owning instructor for moderator authority (FR-009/FR-011). Tenant-scoped. */
@Injectable()
export class PrismaCourseOwnerAdapter implements CourseOwnerLookupPort {
  async ownerOf(tenantId: string, courseId: string): Promise<string | null> {
    const course = await db().course.findFirst({
      where: { id: courseId, tenantId, deletedAt: null },
      select: { ownerId: true },
    });
    return course ? course.ownerId : null;
  }
}
