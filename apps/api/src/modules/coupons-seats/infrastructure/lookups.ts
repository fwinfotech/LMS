import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { CourseCategoryLookup, MemberLookup } from '../domain/ports';

const db = () => getClient('primary');

/** FR-018 membership gate — an active Account whose tenant equals the pool's tenant. */
@Injectable()
export class PrismaMemberLookup implements MemberLookup {
  async isActiveMember(tenantId: string, accountId: string): Promise<boolean> {
    const account = await db().account.findFirst({
      where: { id: accountId, tenantId, status: 'active', deletedAt: null },
      select: { id: true },
    });
    return account !== null;
  }
}

/**
 * Resolves a course's category for matching scope='category' coupons. Categories are not a first-class
 * catalog entity in this release; a course's category is read from its `metadata.category` string (or null
 * when absent). This is the deliberate minimal lookup — a richer taxonomy is a later catalog concern.
 */
@Injectable()
export class PrismaCourseCategoryLookup implements CourseCategoryLookup {
  async categoryOf(tenantId: string, courseId: string): Promise<string | null> {
    const course = await db().course.findFirst({
      where: { id: courseId, tenantId, deletedAt: null },
      select: { metadata: true },
    });
    if (!course) return null;
    const meta = course.metadata as Record<string, unknown> | null;
    const category = meta?.['category'];
    return typeof category === 'string' && category.length > 0 ? category : null;
  }
}
