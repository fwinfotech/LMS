import { Inject, Injectable } from '@nestjs/common';

import type { Principal } from '../../auth/application/policy.service';
import { SEARCH_PORT } from '../catalog.tokens';
import type { SearchPort } from '../domain/ports';

export interface CatalogCourseView {
  id: string;
  slug: string;
  title: string;
  description: string;
  publishedAt: string | null;
}
export interface CatalogPageView {
  items: CatalogCourseView[];
  total: number;
  page: number;
  limit: number;
}

/** Catalog/discovery use cases (FR: find published courses). Tenant-scoped; learners see published only. */
@Injectable()
export class CatalogService {
  constructor(@Inject(SEARCH_PORT) private readonly search: SearchPort) {}

  async searchCourses(
    actor: Principal,
    opts: { q?: string; page: number; limit: number },
  ): Promise<CatalogPageView> {
    const { items, total } = await this.search.searchCourses(actor.tenantId, opts);
    return {
      items: items.map((c) => ({
        id: c.id,
        slug: c.slug,
        title: c.title,
        description: c.description,
        publishedAt: c.publishedAt?.toISOString() ?? null,
      })),
      total,
      page: opts.page,
      limit: opts.limit,
    };
  }
}
