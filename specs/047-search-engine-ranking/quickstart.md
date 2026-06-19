# Quickstart: Catalog Search Engine & Ranking

**Feature ID:** `047-search-engine-ranking`

Demonstrates the slice end-to-end: publish a course, watch the `search-indexer` index it asynchronously,
search with a typo and see relevance ranking, apply facets with live counts, confirm the bounded rating
boost never overrides a materially stronger textual match, watch an unpublish leave results, and prove
tenant isolation.

## Prerequisites
- A running `apps/api` against local Postgres (see the `run-full-stack-locally` memory).
- A running Meilisearch engine reachable at `SEARCH_ENGINE_URL` with `SEARCH_ENGINE_API_KEY` set
  (e.g. `docker run -p 7700:7700 getmeili/meilisearch`).
- The worker running in indexer mode: `WORKER_MODE=search-indexer pnpm --filter @repo/worker dev`.
- Published courses (011) with `level`/`language`/`category`/`price` in `Course.metadata`, and (optionally)
  a course rating aggregate from 048.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- catalog
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/catalog/search-engine.integration.test.ts`), the async
indexer suite (`search-indexer.integration.test.ts`), and the invariant suites
(`search-tenant-isolation.invariant.test.ts`, `search-visibility.invariant.test.ts`) run against
`TEST_DATABASE_URL` (+ a Meilisearch URL, else a faked client) and are skipped when no test DB is
configured.

## Demo over HTTP
Authenticate as a learner (obtain an access token via `/v1/auth/login`) and set `Authorization` as usual.

1. **Publish + async index.** Publish a course (011 emits `CoursePublished` → outbox → one
   `SearchIndexUpdate`). Within the catch-up window (target < 60 s, SC-007) the `search-indexer` upserts
   the document. It now appears in search — nobody rebuilt anything (FR-009):
   ```
   GET /v1/catalog/courses?q=react
   → 200 { "items": [{ "slug": "react-basics", ... }], "total": 1 }
   ```

2. **Typo tolerance + relevance ranking (FR-001/002).** Search with a single-character typo — the intended
   course still returns, ranked near the top:
   ```
   GET /v1/catalog/courses?q=ract     # typo for "react"
   → 200 { "items": [{ "slug": "react-basics", ... }], ... }
   ```

3. **Facets with live counts (FR-003/004).** Request facets and apply filters:
   ```
   GET /v1/catalog/courses?q=react&facets=true
   → 200 { ..., "facets": { "level": [{ "value": "beginner", "count": 1 }], "priceBand": [...] } }

   GET /v1/catalog/courses?q=react&level=beginner&priceBand=Under%20%E2%82%B9500
   → 200 { "items": [ ...only beginner, sub-₹500 matches... ] }
   ```
   A filter option that would return nothing reports `count: 0`, not an error.

4. **Bounded rating boost (FR-007, Clarification 2).** With two courses — a **low-rated exact-title**
   match and a **high-rated weak** match — the exact match still ranks first; rating only re-orders
   comparable textual matches:
   ```
   GET /v1/catalog/courses?q=react%20basics
   → 200 first item is the low-rated "React Basics" (exact title), not the high-rated weak match
   ```

5. **Typeahead (FR-005, SC-004).** Suggestions after ≥2 chars, visibility-scoped:
   ```
   GET /v1/catalog/suggest?q=re
   → 200 { "suggestions": ["React Basics", "React Native Crash Course"] }
   ```

6. **Unpublish leaves results (FR-013).** Unpublish the course (011 emits `CourseUnpublished` → one
   `remove` `SearchIndexUpdate`). After catch-up it no longer appears:
   ```
   GET /v1/catalog/courses?q=react
   → 200 { "items": [], "total": 0 }
   ```

## Negative & reliability paths
- **Search keeps serving while indexing lags (FR-012/SC-008):** stop the `search-indexer` worker, publish
  a new course, then search — existing indexed courses still return, the new one is briefly missing, and
  **no search fails**. Restart the worker and it catches up.
- **Idempotent indexing (FR-011/SC-009):** re-deliver the same `CoursePublished` event (or re-run the
  ledger row) 3×; the engine still holds exactly one document for the course (dedupe key + upsert).
- **Retry/DLQ (FR-010):** point the indexer at an unreachable engine; the `SearchIndexUpdate` retries with
  backoff and lands in the DLQ (`status = dead`) after attempts exhaust, surfacing on the indexing-lag SLO.
- **Validation:** `q` over 100 chars, a bad `priceBand`, or `suggest` with `q` under the minimum → `422`.
- **Tenant isolation (FR-014/SC-006):** a search/facet/suggest under organization B never returns
  organization A's courses, counts, or suggestions (proven by `search-tenant-isolation.invariant.test.ts`).

## Full reindex (operational)
To rebuild the index from the source of truth (Art. VIII — the engine is derived, never authoritative):
```bash
# seeds SearchableCourse documents from all published, non-deleted Course rows + 048 rating aggregates
WORKER_MODE=search-indexer SEARCH_REINDEX=all pnpm --filter @repo/worker dev
```
