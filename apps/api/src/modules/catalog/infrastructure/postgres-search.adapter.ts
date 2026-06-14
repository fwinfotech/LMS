import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { CatalogPage, SearchPort } from '../domain/ports';

const db = () => getClient('primary');

/** Postgres-backed catalog search — published, non-deleted courses in the tenant, title/description match. */
@Injectable()
export class PostgresSearchAdapter implements SearchPort {
  async searchCourses(
    tenantId: string,
    opts: { q?: string; page: number; limit: number },
  ): Promise<CatalogPage> {
    const where = {
      tenantId,
      lifecycleState: 'published',
      deletedAt: null,
      ...(opts.q !== undefined && opts.q.length > 0
        ? {
            OR: [
              { title: { contains: opts.q, mode: 'insensitive' as const } },
              { description: { contains: opts.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      db().course.findMany({
        where,
        orderBy: { publishedAt: 'desc' },
        skip: (opts.page - 1) * opts.limit,
        take: opts.limit,
        select: { id: true, slug: true, title: true, description: true, publishedAt: true },
      }),
      db().course.count({ where }),
    ]);
    return { items: rows, total };
  }
}
