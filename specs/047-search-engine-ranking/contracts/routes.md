# Contracts: Catalog Search Engine & Ranking — REST routes & internal contracts

**Feature ID:** `047-search-engine-ranking`

All HTTP routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization (`tenantId`) and locale from the authenticated `Principal`. OpenAPI tag: `catalog`. These
extend the existing 014 `GET /v1/catalog/courses` **without changing its caller contract** — the engine
swap is behind `SearchPort`, so the existing shape stays compatible and new fields are additive. All
routes here are **read-only GETs** — naturally idempotent, so **no `Idempotency-Key`** and no 403/409.

## Search courses (extended: facets + filters)

```
GET /v1/catalog/courses?q=&level=&language=&priceBand=&category=&facets=true&page=&limit=
```

Returns a ranked, tenant-scoped, published-only page. Ranking: textual relevance with typo tolerance,
then a bounded rating boost (Clarification 2), then recency (`publishedAt`), then `course_id` tie-break —
stable across pages (FR-001/002/007/015). When `facets=true`, the response includes per-facet live counts
for the current query (FR-004).

- **Auth:** any authenticated learner; results restricted to their org's published courses.
- **Query params:** `q?` (≤100 chars), `level?`, `language?`, `priceBand?` (one of the fixed buckets),
  `category?`, `facets?` (boolean), `page?` (≥1), `limit?` (1–100). Filters combine with `q` and each
  other (FR-003).
- **Success:** `200 OK`:

```json
{
  "items": [
    { "id": "…", "slug": "react-basics", "title": "React Basics",
      "description": "…", "publishedAt": "2026-06-01T10:00:00.000Z",
      "level": "beginner", "language": "en", "category": "web", "priceBand": "Under ₹500",
      "ratingAvg": 4.6, "ratingCount": 128 }
  ],
  "total": 42,
  "page": 1,
  "limit": 20,
  "facets": {
    "level":     [{ "value": "beginner", "count": 30 }, { "value": "advanced", "count": 12 }],
    "language":  [{ "value": "en", "count": 38 }, { "value": "hi", "count": 4 }],
    "priceBand": [{ "value": "Free", "count": 9 }, { "value": "Under ₹500", "count": 20 }, { "value": "₹5,000+", "count": 1 }],
    "category":  [{ "value": "web", "count": 25 }, { "value": "data", "count": 17 }]
  }
}
```

- **Errors:**
  - `422 Unprocessable Entity` — invalid `q`/`page`/`limit`/filter value (ValidationPipe).
  - `401 Unauthorized` — missing/invalid token.

*(`facets` is omitted when `facets` is not requested — the base 014 shape is preserved. A facet option
that would return nothing reports `count: 0` rather than a broken result, FR-004. (inferred))*

## Typeahead suggestions (new)

```
GET /v1/catalog/suggest?q=
```

Returns a short, ranked list of matching course titles / query completions once the learner has typed a
minimum number of characters, drawn only from courses they may see (FR-005, SC-004).

- **Auth:** any authenticated learner; tenant + visibility scoped.
- **Query params:** `q` (required, **min 2 chars**, ≤100 chars).
- **Success:** `200 OK`:

```json
{ "suggestions": ["React Basics", "React Native Crash Course", "React Router v7"] }
```

- **Errors:**
  - `422 Unprocessable Entity` — `q` shorter than the minimum or too long.
  - `401 Unauthorized` — missing/invalid token.

## Internal contracts (non-HTTP)

### `SearchPort` (unchanged interface, new adapter) — `catalog/domain/ports.ts`
The existing 014 port is **extended additively** (facets/filters/suggest) and rebound from
`PostgresSearchAdapter` to `MeiliSearchAdapter` in `CatalogModule` via the `SEARCH_PORT` token. Callers
(`CatalogService`) are unchanged.

```ts
searchCourses(tenantId, opts: { q?; page; limit;
  filters?: { level?; language?; priceBand?; category? }; facets?: boolean; locale? }): Promise<CatalogPage>;
suggest(tenantId, q: string, opts: { locale?; limit? }): Promise<{ suggestions: string[] }>;
```

### `IndexerPort` (new) — applies documents to the engine
Implemented by `MeiliIndexerAdapter`; called only by the `search-indexer` worker, never on the request
path. `upsert(doc: SearchableCourse)` and `remove(courseId)` are idempotent on `course_id`.

### `RatingSignalPort` (new) — reads 048's aggregate
`getRatingSignal(tenantId, courseId): Promise<{ ratingAvg: number | null; ratingCount: number }>` — read
when (re)building a `SearchableCourse` document; null/suppressed average ⇒ no-penalty ranking (FR-008).

### Index-update ledger semantics
- The single-owner outbox subscriber (registered via `EventBusPort.register`) maps each consumed event
  (`CoursePublished`/`CourseUnpublished`/course-edit-remove/rating-aggregate-updated) to **one**
  `SearchIndexUpdate` (`op = upsert|remove`, `dedupeKey = courseId:op:sourceEventId`), upserted on the
  unique `dedupeKey` (FR-009/010/011, SC-009).
- The `search-indexer` worker claims due pending rows with `FOR UPDATE SKIP LOCKED`, applies via
  `IndexerPort`, marks `processed`, or retries with backoff and routes to the DLQ (`status = dead`) when
  attempts are exhausted (Art. VII).

### Configuration
- `SEARCH_ENGINE_URL` / `SEARCH_ENGINE_API_KEY`, `SEARCH_INDEX_NAME` (`courses_<env>`).
- `WORKER_MODE=search-indexer` (the reserved mode in `apps/worker/src/main.ts`), `SEARCH_INDEXER_INTERVAL_MS`.
- `SEARCH_RATING_BOOST_CAP` (default ≈ 0.10–0.15 of relevance, Clarification 2).
- `SEARCH_DEDICATED_ANALYZERS` (default `en,hi`; others → neutral, Clarification 1).
- `SEARCH_PRICE_BANDS` (default INR boundaries Free/₹500/₹2,000/₹5,000, Clarification 3).
- `SEARCH_SUGGEST_MIN_CHARS` (default 2).

## Deferred (not in this release)

Admin/instructor cross-type search (people/lessons/orgs), per-person rate limiting, a short-TTL Redis
query/suggest cache, synonym dictionaries, and a scheduled full-reindex consistency-audit job — all
recorded as research follow-ups. (inferred)
