import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { CourseSourcePort, CourseSourceRow } from '../domain/ports';

const db = () => getClient('primary');

const toRow = (c: {
  id: string;
  tenantId: string;
  slug: string;
  title: string;
  description: string;
  metadata: unknown;
  publishedAt: Date | null;
}): CourseSourceRow => ({
  courseId: c.id,
  tenantId: c.tenantId,
  slug: c.slug,
  title: c.title,
  description: c.description,
  metadata:
    c.metadata !== null && typeof c.metadata === 'object'
      ? (c.metadata as Record<string, unknown>)
      : {},
  // publishedAt is non-null for published courses; fall back to now defensively (never reached in practice).
  publishedAt: c.publishedAt ?? new Date(),
});

/**
 * 047 — reads the authoritative `course` table (011) when (re)building a search document. Only PUBLISHED,
 * non-removed courses are returned (INV-2): `getPublished` returns null for an unpublished/removed/absent
 * course (so the indexer removes it from the index), and `listPublished` seeds a full reindex.
 */
@Injectable()
export class PrismaCourseSourceAdapter implements CourseSourcePort {
  async getPublished(tenantId: string, courseId: string): Promise<CourseSourceRow | null> {
    const c = await db().course.findFirst({
      where: { id: courseId, tenantId, lifecycleState: 'published', deletedAt: null },
      select: {
        id: true,
        tenantId: true,
        slug: true,
        title: true,
        description: true,
        metadata: true,
        publishedAt: true,
      },
    });
    return c === null ? null : toRow(c);
  }

  async listPublished(): Promise<CourseSourceRow[]> {
    const rows = await db().course.findMany({
      where: { lifecycleState: 'published', deletedAt: null },
      select: {
        id: true,
        tenantId: true,
        slug: true,
        title: true,
        description: true,
        metadata: true,
        publishedAt: true,
      },
    });
    return rows.map(toRow);
  }
}
