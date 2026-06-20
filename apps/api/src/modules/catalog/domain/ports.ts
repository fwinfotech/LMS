export interface CatalogCourse {
  id: string;
  slug: string;
  title: string;
  description: string;
  publishedAt: Date | null;
  // 047 — additive facet/display fields (undefined from the legacy substring path; present from FTS).
  level?: string;
  language?: string;
  category?: string;
  priceBand?: string;
  ratingAvg?: number | null;
  ratingCount?: number;
}

/** 047 — a single facet option with its live count for the current query (FR-004). */
export interface FacetOption {
  value: string;
  count: number;
}

/** 047 — per-facet live counts: level / language / priceBand / category. */
export interface FacetCounts {
  level: FacetOption[];
  language: FacetOption[];
  priceBand: FacetOption[];
  category: FacetOption[];
}

export interface CatalogPage {
  items: CatalogCourse[];
  total: number;
  /** 047 — present only when facets were requested (the base 014 shape is preserved otherwise). */
  facets?: FacetCounts;
}

/** 047 — facet filters that combine with the keyword and with each other (FR-003). */
export interface SearchFilters {
  level?: string;
  language?: string;
  priceBand?: string;
  category?: string;
}

export interface SearchOpts {
  q?: string;
  page: number;
  limit: number;
  filters?: SearchFilters;
  facets?: boolean;
  locale?: string;
}

/**
 * Discovery over published content (Art. VII/XII). The bound adapter is the Postgres FTS engine (047):
 * relevance ranking (tsvector/ts_rank), typo tolerance + typeahead (pg_trgm), facet aggregation (GROUP BY),
 * and a bounded rating boost. Only published, in-tenant courses are ever returned (INV-1/INV-2). A real
 * OpenSearch/Meilisearch binding can replace it behind this same port without touching callers.
 */
export interface SearchPort {
  searchCourses(tenantId: string, opts: SearchOpts): Promise<CatalogPage>;
  /** 047 — typeahead suggestions, tenant- and visibility-scoped (FR-005). */
  suggest(
    tenantId: string,
    q: string,
    opts?: { locale?: string; limit?: number },
  ): Promise<{ suggestions: string[] }>;
}

// ---------------------------------------------------------------------------
// 047 indexing-side ports (off the request path).
// ---------------------------------------------------------------------------

/** The denormalized, searchable representation of a published course. COURSE METADATA ONLY — no PII. */
export interface SearchableCourse {
  courseId: string;
  tenantId: string;
  slug: string;
  title: string;
  description: string;
  level: string;
  language: string;
  category: string;
  priceMinor: number;
  priceBand: string;
  analyzerLocale: string; // en | hi | neutral
  ratingAvg: number | null;
  ratingCount: number;
  publishedAt: Date;
}

/** Applies documents to the index. Idempotent on courseId. Worker-only — never on the request path. */
export interface IndexerPort {
  upsert(doc: SearchableCourse): Promise<void>;
  remove(courseId: string): Promise<void>;
}

/** Reads 048's per-course rating aggregate. `ratingAvg` null = unrated / below org minimum (FR-008). */
export interface RatingSignalPort {
  getRatingSignal(
    tenantId: string,
    courseId: string,
  ): Promise<{ ratingAvg: number | null; ratingCount: number }>;
}

/** Source rows for (re)building a search document, read from the authoritative `course` table. */
export interface CourseSourceRow {
  courseId: string;
  tenantId: string;
  slug: string;
  title: string;
  description: string;
  metadata: Record<string, unknown>;
  publishedAt: Date;
}
export interface CourseSourcePort {
  /** A single published, non-removed course, or null if it is unpublished/removed/absent. */
  getPublished(tenantId: string, courseId: string): Promise<CourseSourceRow | null>;
  /** All published, non-removed courses (for a full reindex / backfill). */
  listPublished(): Promise<CourseSourceRow[]>;
}

export type IndexOp = 'upsert' | 'remove';

export interface IndexUpdate {
  id: string;
  tenantId: string;
  courseId: string;
  op: IndexOp;
  attempts: number;
}

/** The durable, idempotent index-update ledger (mirrors 003's OutboxRepository claim pattern). */
export interface IndexUpdateRepository {
  /** Upsert one row keyed on dedupeKey — collapses a redelivered event to one row (SC-009). */
  enqueue(input: {
    id: string;
    tenantId: string;
    courseId: string;
    op: IndexOp;
    dedupeKey: string;
    now: Date;
  }): Promise<void>;
  /** Claim up to `limit` due, pending rows FOR UPDATE SKIP LOCKED, marking them `processing`. */
  claimBatch(limit: number): Promise<IndexUpdate[]>;
  markProcessed(id: string, now: Date): Promise<void>;
  /** Increment attempts; re-queue with backoff, or route to the DLQ (`dead`) when exhausted. */
  markFailed(id: string, attempts: number, error: string, now: Date): Promise<void>;
}
