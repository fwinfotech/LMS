import { Inject, Injectable } from '@nestjs/common';
import { ValidationFailedError } from '@repo/shared-kernel';

import type { Principal } from '../../auth/application/policy.service';
import { SEARCH_ENGINE_CONFIG, type SearchEngineConfig } from '../catalog.config';
import { SEARCH_PORT } from '../catalog.tokens';
import type { FacetCounts, SearchFilters, SearchPort } from '../domain/ports';

export interface CatalogCourseView {
  id: string;
  slug: string;
  title: string;
  description: string;
  publishedAt: string | null;
  level?: string;
  language?: string;
  category?: string;
  priceBand?: string;
  ratingAvg?: number | null;
  ratingCount?: number;
}
export interface CatalogPageView {
  items: CatalogCourseView[];
  total: number;
  page: number;
  limit: number;
  /** 047 — present only when facets were requested (base 014 shape preserved otherwise, FR-004). */
  facets?: FacetCounts;
}

/**
 * Catalog/discovery use cases (014 + 047). Tenant-scoped; learners see published only. Delegates to
 * `SearchPort` exclusively — no HTTP/engine/SQL here (Art. III). 047 adds facet filters/counts and a
 * typeahead `suggest` use case; tenant + locale are derived from the authenticated `Principal`.
 */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(SEARCH_PORT) private readonly search: SearchPort,
    @Inject(SEARCH_ENGINE_CONFIG) private readonly config: SearchEngineConfig,
  ) {}

  async searchCourses(
    actor: Principal,
    opts: {
      q?: string;
      page: number;
      limit: number;
      filters?: SearchFilters;
      facets?: boolean;
    },
  ): Promise<CatalogPageView> {
    // The query analyzer follows the `language` filter when present (the searcher narrows to a locale);
    // otherwise the adapter ranks each document under its own indexed analyzer locale.
    const locale = opts.filters?.language;
    const page = await this.search.searchCourses(actor.tenantId, {
      page: opts.page,
      limit: opts.limit,
      ...(opts.q !== undefined ? { q: opts.q } : {}),
      ...(opts.filters !== undefined ? { filters: opts.filters } : {}),
      ...(opts.facets !== undefined ? { facets: opts.facets } : {}),
      ...(locale !== undefined ? { locale } : {}),
    });
    return {
      items: page.items.map((c) => ({
        id: c.id,
        slug: c.slug,
        title: c.title,
        description: c.description,
        publishedAt: c.publishedAt?.toISOString() ?? null,
        ...(c.level !== undefined ? { level: c.level } : {}),
        ...(c.language !== undefined ? { language: c.language } : {}),
        ...(c.category !== undefined ? { category: c.category } : {}),
        ...(c.priceBand !== undefined ? { priceBand: c.priceBand } : {}),
        ...(c.ratingAvg !== undefined ? { ratingAvg: c.ratingAvg } : {}),
        ...(c.ratingCount !== undefined ? { ratingCount: c.ratingCount } : {}),
      })),
      total: page.total,
      page: opts.page,
      limit: opts.limit,
      ...(page.facets !== undefined ? { facets: page.facets } : {}),
    };
  }

  /** 047 — typeahead. Enforces the minimum-character floor; tenant + locale from the actor (FR-005). */
  async suggest(actor: Principal, q: string): Promise<{ suggestions: string[] }> {
    const trimmed = (q ?? '').trim();
    if (trimmed.length < this.config.suggestMinChars) {
      throw new ValidationFailedError('Query too short for suggestions', [
        { field: 'q', message: `min ${this.config.suggestMinChars} characters` },
      ]);
    }
    return this.search.suggest(actor.tenantId, trimmed, {});
  }
}
