# Data Model: Catalog Search Engine & Ranking

**Feature ID:** `047-search-engine-ranking`

> This slice has **two stores**. The **source of truth stays in Postgres** (011's `Course`, 048's rating
> aggregate; level/language/category/price live in `Course.metadata`). The **searchable representation
> lives in the Meilisearch index** as `SearchableCourse` documents — engine-side, **not** a Prisma model,
> holding **course metadata only, no learner PII** (Clarification 4). Two new Prisma models — the
> `SearchIndexUpdate` ledger and the `SearchIndexCursor` — make async indexing durable, idempotent, and
> retryable. The outbox is reused from 003.

## Entities

### SearchableCourse (engine document — indexed, not a Prisma model)
The denormalized, indexed view of a published course holding only what is needed to find, rank, filter,
and display it. Document id = `course_id`. Never holds learner personal data.

| Field | Type | Notes |
|---|---|---|
| `course_id` | string (uuid) | document primary key (011 `Course.id`) |
| `tenant_id` | string (uuid) | **mandatory filter on every query** (Art. IV) |
| `slug` | string | tenant-unique course slug (011) |
| `title` | string | textually matched + ranked; per-locale analyzed (D6) |
| `description` | string | textually matched + ranked |
| `level` | string | facet + filter (from `Course.metadata.level`) |
| `language` | string | facet + filter; selects analyzer (007 locale set) |
| `category` | string | facet + filter (from `Course.metadata.category`) |
| `priceMinor` | int | INR paise; sortable |
| `priceBand` | string | derived fixed bucket (see `PriceBand`); facet + filter |
| `publishedAt` | int (epoch ms) | recency tie-breaker; stable sort |
| `ratingAvg` | float \| null | snapshot of 048 aggregate; null when below the public minimum / no ratings |
| `ratingCount` | int | snapshot of 048 aggregate counting reviews |
| `analyzerLocale` | string | `en` \| `hi` \| `neutral` — chosen at index time from `language` (D6) |

### SearchIndexUpdate (Prisma) — the idempotent index-update ledger
A durable, retryable instruction to add/refresh/remove one course in the index, recorded by the
single-owner outbox subscriber and drained by the `search-indexer` worker.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `courseId` | UUID | target course |
| `op` | string | `upsert` \| `remove` |
| `dedupeKey` | string | `courseId:op:sourceEventId` — dedup of a redelivered event |
| `status` | string | `pending` \| `processing` \| `processed` \| `dead` |
| `attempts` | int | retry counter; routed to DLQ (`dead`) when exhausted |
| `lastError` | string? | truncated last failure (no PII) |
| `availableAt` | timestamp (UTC) | backoff gate for the next attempt |
| `createdAt` / `processedAt` | timestamp (UTC) | lifecycle timestamps |

No `deletedAt` — the ledger is operational state, not soft-deletable domain data.

### SearchIndexCursor (Prisma) — outbox catch-up cursor (single row per scope)
Tracks how far the index-update subscriber has consumed the 003 outbox, so a restart resumes without
re-fanning the whole stream.

| Field | Type | Notes |
|---|---|---|
| `id` | string | fixed key, e.g. `"search-indexer"` |
| `lastOutboxId` | UUID? | last consumed outbox event id |
| `updatedAt` | timestamp (UTC) | last advance |

## Value objects

- **PriceBand** — pure mapping of `priceMinor` → fixed, operator-configurable INR bucket:
  `Free` (0) / `Under ₹500` / `₹500–₹1,999` / `₹2,000–₹4,999` / `₹5,000+` (Clarification 3, FR-016).
  Stable across queries (computed at index time, not from the result set).
- **RelevanceScore** *(conceptual; realized as Meilisearch ranking rules + a custom rating-boost sort)* —
  textual relevance is primary; the rating contributes a boost **capped at a configurable fraction
  (default ≈ 10–15%)** of the relevance score and applied only among comparable textual matches, so a
  low-rated exact match always outranks a high-rated weak one (Clarification 2, FR-007). Absent rating →
  no penalty (FR-008).
- **SearchQuery** *(conceptual)* — `q?` (keyword, ≤100 chars), facet filters (`level`/`language`/
  `priceBand`/`category`), `page`/`limit`, `facets?` flag, and the implicit `tenantId` + locale from the
  authenticated actor.
- **Suggestion** *(conceptual)* — a short ranked typeahead entry (course title / query completion),
  restricted to the actor's tenant + visible courses.

## Read models

- **CatalogPage / CatalogPageView** — unchanged from 014 (`items`, `total`, `page`, `limit`), extended
  with an optional `facets` map: per facet, the list of options each with a **live count** for the current
  query (FR-004; a zero-count option renders as 0, not a broken result).
- **SuggestionList** — `{ suggestions: string[] }`, tenant- and visibility-scoped.

## Invariants

- **INV-1 Tenant scope (Art. IV):** every search, facet count, and suggestion applies a mandatory
  `tenant_id` document filter; no cross-organization result/count/suggestion is ever returned (SC-006).
- **INV-2 Visibility (Art. V):** only `published`, non-removed courses are indexed and returned; an
  unpublished/removed course ceases to appear once the index catches up (FR-013, SC-006).
- **INV-3 Exactly one entry per course (SC-009):** document id = `course_id` + idempotent upsert/remove +
  ledger dedupe key ⇒ re-processing the same change ≥3× yields exactly one entry, no duplicate.
- **INV-4 Bounded rating boost (FR-007, Clarification 2):** the rating boost never lifts a materially
  weaker textual match above a stronger one; a low-rated exact-title match outranks a high-rated weak match.
- **INV-5 No-penalty fallback (FR-008):** a course with no/suppressed rating ranks on textual relevance +
  recency, treated as neutral, never as poorly rated.
- **INV-6 Stable paging (FR-015):** ranking is deterministic for a given query (relevance → rating boost →
  `publishedAt` → `course_id` tie-break), so pages neither skip nor duplicate items.
- **INV-7 No PII in the index (Art. V/VI, Clarification 4):** `SearchableCourse` carries course metadata
  only; visibility/age context is applied at query time from the `Principal`.
- **INV-8 Search availability under lag (FR-012, SC-008):** the query path never fails because indexing is
  behind; at worst the newest course is briefly missing.

## Domain events

- **Consumed (single owner — Art. XIV):** `CoursePublished`, `CourseUnpublished` (011, emitted by
  `course.ts` via the 003 outbox), a course edit/remove signal, and 048's rating-aggregate-updated signal.
  Each is mapped by this feature's outbox subscriber into exactly one `SearchIndexUpdate`.
- **Emitted:** **none.** This feature is a consumer/indexer; it produces no new domain events. (A
  `SearchIndexUpdate` is internal operational state, not a domain event.)

## Prisma models

```prisma
/// 047 — durable, idempotent index-update ledger drained by the search-indexer worker (Art. VII).
model SearchIndexUpdate {
  id          String    @id @default(uuid(7)) @db.Uuid
  tenantId    String    @map("tenant_id") @db.Uuid
  courseId    String    @map("course_id") @db.Uuid
  op          String    // upsert | remove
  dedupeKey   String    @map("dedupe_key")
  status      String    @default("pending") // pending | processing | processed | dead
  attempts    Int       @default(0)
  lastError   String?   @map("last_error")
  availableAt DateTime  @default(now()) @map("available_at")
  createdAt   DateTime  @default(now()) @map("created_at")
  processedAt DateTime? @map("processed_at")

  @@unique([dedupeKey])
  @@index([status, availableAt])
  @@index([tenantId, courseId])
  @@map("search_index_update")
}

/// 047 — outbox catch-up cursor for the index-update subscriber.
model SearchIndexCursor {
  id           String   @id
  lastOutboxId String?  @map("last_outbox_id") @db.Uuid
  updatedAt    DateTime @updatedAt @map("updated_at")

  @@map("search_index_cursor")
}
```

## Indexes

- `@@unique([dedupeKey])` — collapses a redelivered event into one ledger row (idempotency, SC-009).
- `@@index([status, availableAt])` — the worker's `FOR UPDATE SKIP LOCKED` claim of due, pending updates
  (mirrors `OutboxRepository.claimBatch`).
- `@@index([tenantId, courseId])` — per-course/tenant lookup (e.g. a targeted reindex of one course).
- **Engine-side:** `tenant_id`, `level`, `language`, `category`, `priceBand` configured as Meilisearch
  *filterable* attributes (facets + filters); `publishedAt`, `priceMinor`, rating-boost as *sortable*;
  `title`/`description` as searchable with per-locale tokenization (D6).

## Migration

- Adds `search_index_update` and `search_index_cursor` tables only. No append-only triggers (no audit/
  consent surface — course metadata is not personal data, Clarification 4). The outbox table is reused
  from 003. A one-off backfill/reindex command seeds the engine from existing published `Course` rows.
