import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import { SEARCH_ENGINE_CONFIG, type SearchEngineConfig } from '../catalog.config';
import { tsConfigFor } from '../domain/analyzer';
import type {
  CatalogCourse,
  CatalogPage,
  FacetCounts,
  FacetOption,
  SearchOpts,
  SearchPort,
} from '../domain/ports';
import { DEFAULT_RATING_BOOST_CAP } from '../domain/relevance-policy';

const db = () => getClient('primary');

/** Facet columns whitelisted for GROUP BY — NEVER interpolated from user input (only these literals). */
const FACET_FIELDS = ['level', 'language', 'price_band', 'category'] as const;
type FacetField = (typeof FACET_FIELDS)[number];

interface SearchRow {
  course_id: string;
  slug: string;
  title: string;
  description: string;
  level: string;
  language: string;
  category: string;
  price_band: string;
  rating_avg: number | null;
  rating_count: number;
  published_at: Date;
}

/**
 * 047 — the real ranked/fuzzy/faceted catalog search engine, implemented entirely on local Postgres and
 * bound behind 014's `SearchPort` (no external engine; a real OpenSearch/Meilisearch binding can replace
 * this behind the same port). Reads ONLY the denormalized `search_document` table the indexer maintains —
 * never the request path's job to (re)index, so searches keep serving while indexing lags (INV-8).
 *
 * Capabilities, all native:
 *  - RELEVANCE RANKING: `ts_rank` over the weighted (A/B/C) `search_vector`, blended with a BOUNDED rating
 *    boost (`* (1 + cap * rating/5)`, Clarification 2) so a low-rated exact match outranks a high-rated weak
 *    one; deterministic tie-break relevance → boost → published_at → course_id for stable paging (INV-6).
 *  - FUZZY / TYPO TOLERANCE: pg_trgm `%`/`similarity` over the title (typeahead + typo'd queries), unioned
 *    with the FTS match so a single-character typo still finds and ranks the intended course.
 *  - FACETS: `GROUP BY` over the whitelisted facet columns → per-option live counts (FR-004).
 *  - TYPEAHEAD: trigram + prefix over titles, tenant-scoped.
 *
 * EVERY query carries the mandatory `tenant_id` filter (INV-1) and reads only the index of published,
 * non-removed courses (INV-2). All values are bound as `$n` params; only fixed identifier literals from the
 * FACET_FIELDS allow-list are ever interpolated.
 */
@Injectable()
export class PostgresFtsSearchAdapter implements SearchPort {
  constructor(@Inject(SEARCH_ENGINE_CONFIG) private readonly config: SearchEngineConfig) {}

  private get cap(): number {
    return this.config.ratingBoostCap ?? DEFAULT_RATING_BOOST_CAP;
  }

  /** Build the WHERE clause + bound params shared by search, count and facets. Returns 1-based `$n`. */
  private buildFilter(
    tenantId: string,
    opts: Pick<SearchOpts, 'q' | 'filters'>,
  ): { sql: string; params: unknown[]; tsConfig: 'english' | 'simple'; hasQuery: boolean } {
    const params: unknown[] = [tenantId];
    const clauses: string[] = ['tenant_id = $1::uuid'];

    const f = opts.filters ?? {};
    const addEq = (column: FacetField, value: string | undefined): void => {
      if (value === undefined || value === '') return;
      params.push(value);
      clauses.push(`${column} = $${params.length}`);
    };
    addEq('level', f.level);
    addEq('language', f.language);
    addEq('price_band', f.priceBand);
    addEq('category', f.category);

    const tsConfig = tsConfigFor(
      opts.filters?.language !== undefined &&
        this.config.dedicatedAnalyzers.includes(opts.filters.language)
        ? opts.filters.language
        : 'neutral',
    );

    const q = (opts.q ?? '').trim();
    const hasQuery = q.length > 0;
    if (hasQuery) {
      params.push(q); // $tsParam — bound, never interpolated
      const tsParam = `$${params.length}`;
      // Match by FTS (websearch query) OR by trigram WORD similarity on the title (typo tolerance). `<%`
      // (word_similarity) finds the best-matching word inside the title — so a single-character typo in one
      // word of a multi-word title still matches — and is accelerated by the title trigram GIN index.
      clauses.push(
        `(search_vector @@ websearch_to_tsquery('${tsConfig}', ${tsParam}) ` +
          `OR lumen_immutable_unaccent(${tsParam}) <% lumen_immutable_unaccent(title))`,
      );
    }
    return { sql: clauses.join(' AND '), params, tsConfig, hasQuery };
  }

  /**
   * The relevance expression: ts_rank when a query FTS-matches, unioned with the trigram word similarity so
   * a typo'd-only match still scores on the same scale. The final ranking blends a bounded rating boost.
   */
  private rankExpr(tsConfig: 'english' | 'simple', tsParam: string, capParam: string): string {
    // textual relevance = max(ts_rank, word_similarity) so FTS hits and fuzzy hits share one scale.
    const relevance =
      `GREATEST(` +
      `ts_rank(search_vector, websearch_to_tsquery('${tsConfig}', ${tsParam})), ` +
      `word_similarity(lumen_immutable_unaccent(${tsParam}), lumen_immutable_unaccent(title))` +
      `)`;
    // bounded boost: relevance * (1 + cap * coalesce(rating_avg,0)/5). Unrated → +0 (no penalty, FR-008).
    return `${relevance} * (1 + ${capParam} * COALESCE(rating_avg, 0) / 5.0)`;
  }

  async searchCourses(tenantId: string, opts: SearchOpts): Promise<CatalogPage> {
    const { sql: where, params, tsConfig, hasQuery } = this.buildFilter(tenantId, opts);
    const offset = (opts.page - 1) * opts.limit;

    // ORDER BY: blended score (when a query is present) → recency → course_id (stable, INV-6).
    let orderBy: string;
    const orderParams = [...params];
    if (hasQuery) {
      orderParams.push(this.cap);
      const capParam = `$${orderParams.length}`;
      const tsParam = `$${params.length}`; // q is the last filter param
      orderBy = `${this.rankExpr(tsConfig, tsParam, capParam)} DESC, published_at DESC, course_id ASC`;
    } else {
      // No keyword: rank by recency then a bounded rating nudge, then course_id (deterministic).
      orderParams.push(this.cap);
      const capParam = `$${orderParams.length}`;
      orderBy = `published_at DESC, (${capParam} * COALESCE(rating_avg,0)) DESC, course_id ASC`;
    }

    const limitParam = `$${orderParams.length + 1}`;
    const offsetParam = `$${orderParams.length + 2}`;
    const rowsSql =
      `SELECT course_id, slug, title, description, level, language, category, price_band, ` +
      `rating_avg, rating_count, published_at ` +
      `FROM search_document WHERE ${where} ` +
      `ORDER BY ${orderBy} LIMIT ${limitParam} OFFSET ${offsetParam}`;

    const countSql = `SELECT COUNT(*)::bigint AS n FROM search_document WHERE ${where}`;

    const [rows, countRows] = await Promise.all([
      db().$queryRawUnsafe<SearchRow[]>(rowsSql, ...orderParams, opts.limit, offset),
      db().$queryRawUnsafe<Array<{ n: bigint }>>(countSql, ...params),
    ]);

    const items: CatalogCourse[] = rows.map((r) => ({
      id: r.course_id,
      slug: r.slug,
      title: r.title,
      description: r.description,
      publishedAt: r.published_at,
      level: r.level,
      language: r.language,
      category: r.category,
      priceBand: r.price_band,
      ratingAvg: r.rating_avg,
      ratingCount: Number(r.rating_count),
    }));
    const total = Number(countRows[0]?.n ?? 0n);

    const page: CatalogPage = { items, total };
    if (opts.facets === true) {
      page.facets = await this.computeFacets(where, params);
    }
    return page;
  }

  /** Per-facet live counts via GROUP BY over the SAME filtered set (FACET-COUNTS-MATCH-RESULTS). */
  private async computeFacets(where: string, params: unknown[]): Promise<FacetCounts> {
    const counts: Record<FacetField, FacetOption[]> = {
      level: [],
      language: [],
      price_band: [],
      category: [],
    };
    await Promise.all(
      FACET_FIELDS.map(async (field) => {
        // `field` is a fixed allow-list literal — safe to interpolate; tenant/filter values are bound.
        const sql =
          `SELECT ${field} AS value, COUNT(*)::bigint AS n FROM search_document ` +
          `WHERE ${where} AND ${field} <> '' GROUP BY ${field} ORDER BY n DESC, ${field} ASC`;
        const rows = await db().$queryRawUnsafe<Array<{ value: string; n: bigint }>>(
          sql,
          ...params,
        );
        counts[field] = rows.map((r) => ({ value: r.value, count: Number(r.n) }));
      }),
    );
    return {
      level: counts.level,
      language: counts.language,
      priceBand: counts.price_band,
      category: counts.category,
    };
  }

  async suggest(
    tenantId: string,
    q: string,
    opts: { locale?: string; limit?: number } = {},
  ): Promise<{ suggestions: string[] }> {
    const limit = Math.min(20, Math.max(1, opts.limit ?? 8));
    const term = q.trim();
    if (term.length === 0) return { suggestions: [] };
    // Tenant-scoped (INV-1), published-only (the index holds only published courses). Prefix OR trigram
    // word-match, ranked by prefix-ness then word similarity. Values bound as $n.
    const sql =
      `SELECT title, ` +
      `word_similarity(lumen_immutable_unaccent($2), lumen_immutable_unaccent(title)) AS sim ` +
      `FROM search_document ` +
      `WHERE tenant_id = $1::uuid ` +
      `AND (lumen_immutable_unaccent(title) LIKE lumen_immutable_unaccent($2) || '%' ` +
      `     OR lumen_immutable_unaccent($2) <% lumen_immutable_unaccent(title)) ` +
      `ORDER BY ` +
      `(lumen_immutable_unaccent(title) LIKE lumen_immutable_unaccent($2) || '%') DESC, ` +
      `sim DESC, title ASC ` +
      `LIMIT $3`;
    const rows = await db().$queryRawUnsafe<Array<{ title: string; sim: number }>>(
      sql,
      tenantId,
      term,
      limit,
    );
    // De-duplicate identical titles while preserving rank order.
    const seen = new Set<string>();
    const suggestions: string[] = [];
    for (const r of rows) {
      if (!seen.has(r.title)) {
        seen.add(r.title);
        suggestions.push(r.title);
      }
    }
    return { suggestions };
  }
}
