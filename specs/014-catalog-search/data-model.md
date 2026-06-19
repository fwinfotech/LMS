# Data Model: Catalog Search

**Feature ID:** `014-catalog-search`

> This slice persists **no state of its own**. Catalog search is a read-only query over feature 011's
> `Course` table. The entities below are read projections / value objects (in-memory DTOs), not Prisma
> models. Vision-only persisted entities (the index ledger) are listed under Follow-ups, marked
> *(inferred)*.

## Entities (read projections — not persisted)

### CatalogCourse (read projection of a published Course)
The minimal view needed to recognize and open a course in results.

| Field | Type | Notes |
|---|---|---|
| `id` | string (uuid) | Course id (011). |
| `slug` | string | Tenant-unique course slug (011). |
| `title` | string | Matched by keyword. |
| `description` | string | Matched by keyword. |
| `publishedAt` | Date \| null | Drives stable ordering (recency). |

### CatalogPage / CatalogPageView
A page of results plus paging metadata.

| Field | Type | Notes |
|---|---|---|
| `items` | CatalogCourse[] / CatalogCourseView[] | The page of results. |
| `total` | number | Total matches across all pages (for pagination). |
| `page` | number | 1-based page (view layer). |
| `limit` | number | Page size (view layer). |

`CatalogCourseView` is the application-layer DTO: identical fields to `CatalogCourse` except
`publishedAt` is serialized to an ISO 8601 string (or null).

## Value objects
- **SearchQuery** *(conceptual)* — the inputs that determine results: `q?` (keyword, ≤100 chars),
  `page` (≥1), `limit` (1–100), and the implicit `tenantId` from the authenticated actor.
- **SearchResult** *(conceptual)* — a single `CatalogCourse` in the returned page.

## Invariants (enforced as read-side filters, not stored state)
- **INV-1 Tenant scope (Art. IV):** results are filtered by the actor's `tenantId`; a course from another
  organization is never returned.
- **INV-2 Visibility (Art. V):** only `lifecycleState = 'published'` and `deletedAt IS NULL` courses are
  returned — drafts, unpublished, and soft-deleted courses are excluded.
- **INV-3 Stable order:** results are ordered by `publishedAt DESC`, so paging does not skip or duplicate
  items between requests.
- **INV-4 Keyword scope:** when `q` is non-empty, a row matches if its `title` OR `description` contains
  `q` (case-insensitive); when `q` is absent, all in-scope published courses match.

## Domain events
- **None emitted.** This feature is a consumer/reader. In the vision it would *consume* 011/012/006/010
  outbox events to drive an async indexer; the as-built default adapter reads live state and emits/consumes
  nothing.

## Prisma models
- **None added by this feature.** It reads the existing `Course` model (owned by 011):
  `tenantId`, `lifecycleState`, `deletedAt`, `slug`, `title`, `description`, `publishedAt`.
- The test-harness TRUNCATE list is unchanged (no new tables).

## Indexes
- Relies on 011's `Course` indexes (tenant-scoped lookup + soft-delete). The hot predicate is
  `(tenantId, lifecycleState, deletedAt)` with `ORDER BY publishedAt DESC`. *(Follow-up, inferred:* a
  composite/partial index over `(tenantId, lifecycleState, publishedAt) WHERE deletedAt IS NULL` and a
  full-text/GIN index — or the move to a dedicated search engine — would back fuzzy/typo ranking and
  larger catalogues.)*

## Follow-ups (vision — not built, inferred)
- **SearchableDocument** *(inferred)*: a denormalized projection per record kind (course/lesson/person/
  organization) carrying `tenant_id`, type, status, visibility, category/level/language, owner, title,
  summary — lives in the dedicated search index, never in Postgres.
- **IndexUpdate** *(inferred)*: ledger entity — `tenant_id`, target id, type, op `add|refresh|remove`,
  dedup key, attempt count — with tenant-aware indexes and soft-delete conventions from 002.
- **index_cursor** *(inferred)*: outbox cursor for the indexer.
