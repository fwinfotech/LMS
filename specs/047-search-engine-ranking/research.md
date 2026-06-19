# Research: Catalog Search Engine & Ranking

**Feature ID:** `047-search-engine-ranking`

Brief record of the key decisions made building the slice, and the alternatives weighed. This slice
**replaces the substring `PostgresSearchAdapter` from 014 with a real engine behind the same
`SearchPort`** and adds asynchronous, idempotent indexing off the request path, relevance ranking, fuzzy
typo tolerance, facets with live counts, typeahead, per-language analyzers, and a bounded rating boost.

## Decisions

### D1 — Meilisearch as the launch search engine, behind 014's `SearchPort`
**Chosen:** a `MeiliSearchAdapter` implementing the existing `SearchPort` (`apps/api/src/modules/catalog/
domain/ports.ts`), rebound in `CatalogModule` to replace `PostgresSearchAdapter`. **Alternative:**
OpenSearch/Elasticsearch, or Postgres full-text (`tsvector` + `pg_trgm`). **Why:** Meilisearch gives
typo tolerance (FR-002), facet distribution / live counts (FR-004), configurable ranking rules and a
bounded custom-sort boost (FR-001/007), per-locale tokenization (FR-006), and typeahead-class latency
(SC-004) out of the box, with a far lighter operational footprint than an OpenSearch cluster — appropriate
for the launch catalogue size and the India-market deployment. Postgres FTS could serve a small catalogue
but its typo/facet/ranking story is weaker and would re-implement engine features in SQL. The `SearchPort`
abstraction (014 already designed for this) means swapping to OpenSearch later touches one adapter.

### D2 — Async indexing via a durable `SearchIndexUpdate` ledger drained by a `search-indexer` worker
**Chosen:** course/rating change events produce a row in a Postgres `SearchIndexUpdate` ledger inside the
producing transaction's reach (via the 003 outbox subscriber); a `search-indexer` worker mode (the
reserved `WORKER_MODE` in `apps/worker/src/main.ts`) claims pending rows with `FOR UPDATE SKIP LOCKED`
(mirroring `OutboxRepository.claimBatch`) and applies upsert/remove to Meilisearch. **Alternative:** write
to Meilisearch directly inside the `OutboxDispatcher` handler. **Why:** the engine write must be off the
relay/request path (Art. VII) and independently retryable with its own DLQ — if Meilisearch is down, the
ledger holds the work durably and the API keeps serving already-indexed results (SC-008/FR-012). Postgres
is the reliable queue; Meilisearch is a derived store that can be rebuilt from Postgres (Art. VIII).

### D3 — One subscriber owns course-change → index-update (Art. XIV)
**Chosen:** a single outbox subscriber registered via `EventBusPort.register` consumes `CoursePublished`,
`CourseUnpublished` (011, already emitted from `course.ts`), a course-edit/remove signal, and 048's
rating-aggregate-updated signal, and records exactly one `SearchIndexUpdate` per change. **Alternative:**
multiple feature modules writing index updates. **Why:** Art. XIV mandates a single owner per event flow;
this feature is the sole owner of "course changed → search index update," keeping producing features
(011/048) decoupled — they emit events, they never call search directly.

### D4 — Idempotent index updates: dedupe key + upsert, exactly one entry per course (SC-009)
**Chosen:** each `SearchIndexUpdate` carries a `dedupeKey` (`courseId:op:sourceEventId`); the ledger upserts
on `(tenantId, courseId)` collapsing redundant pending updates to the latest desired state, and the
Meilisearch apply is itself an idempotent document upsert/remove keyed on `course_id`. Re-processing the
same change 3+ times yields exactly one index entry (SC-009). **Alternative:** append-only update log with
post-hoc dedup. **Why:** the engine document is keyed by `course_id`, so an upsert is naturally idempotent;
collapsing pending updates avoids redundant engine writes under bulk-publish fan-out. This is the same
create-and-converge idempotency pattern proven in 016's completion upsert and the 003 outbox.

### D5 — Rating is a bounded, configurable boost that never overrides materially stronger relevance
**Chosen:** textual relevance is the primary ranking signal; a course's `ratingAvg`/`ratingCount`
(snapshotted into the document from 048) contributes a boost capped at a configurable fraction
(default ≈ 10–15%) of the relevance score, applied as a secondary sort/tie-breaker among comparable
textual matches. A low-rated exact-title match always outranks a high-rated weak match (Clarification 2,
FR-007). Absent rating → ranked on textual relevance + recency with no penalty (FR-008). **Alternative:**
a single linear `score = α·text + β·rating` blend. **Why:** a naive linear blend lets a high enough rating
lift a weak textual match above a strong one — exactly the popularity-gaming failure the clarification
forbids. The bounded, tier-after-relevance design (Meilisearch ranking rules: typo/words/proximity/
attribute first, then a custom rating-boost sort) guarantees the ordering invariant and is config-tunable
per 048's "weight owned by 047."

### D6 — English + Hindi dedicated analyzers; neutral fallback; configurable language set
**Chosen:** dedicated, language-aware tokenization/normalization for **English and Hindi** at launch; every
other supported locale (007's i18n set) falls back to a neutral, case- and accent-insensitive analyzer.
The set of languages with dedicated analysis is **operator-configurable** (a config list, not code) so
regional languages can be enabled without a deploy (Clarification 1, FR-006). The searcher's language and
the course's `language` attribute select the analyzer/ranking at query time. **Alternative:** per-locale
analyzers for the whole i18n set now. **Why:** ships the India-relevant launch surface small while staying
extensible; unused per-locale config is deferred.

### D7 — Fixed, configurable INR price buckets (not result-set-relative ranges)
**Chosen:** the price-band facet uses fixed, operator-configurable INR buckets — **Free / Under ₹500 /
₹500–₹1,999 / ₹2,000–₹4,999 / ₹5,000+** — computed from each course's price at index time into a
`priceBand` attribute, so facet counts and filters are stable and comparable across queries (Clarification
3, FR-016). **Alternative:** ranges computed from the current result set. **Why:** result-set-relative
ranges shift bucket boundaries per query, breaking comparability and predictable filtering; fixed buckets
are a filterable indexed attribute the engine can count directly.

### D8 — Index holds course metadata only — no learner PII (DPDP / Art. V/VI)
**Chosen:** the `SearchableCourse` document carries only course metadata (title, description, slug, level,
language, category, price, publishedAt, rating signal, tenant_id). Visibility and any age/role context is
applied **at query time** from the searcher's `Principal`/authorization context, never stored in the index
(Clarification 4). **Alternative:** denormalize per-searcher visibility into documents. **Why:** keeping the
index PII-free removes DPDP erasure/consent obligations from the search store entirely (no crypto-shred
surface), and per-query tenant + published filters enforce visibility correctly and simply.

### D9 — Searches never fail while indexing lags; the index is rebuildable from Postgres
**Chosen:** the query path reads whatever Meilisearch already has; a delayed/empty/unavailable indexer at
worst makes the newest course briefly missing, never an error (FR-012/SC-008). A full reindex command can
rebuild the index from Postgres (`Course` + 048 aggregate). **Alternative:** block or fail searches when
the index is behind. **Why:** Art. VII/VIII — the engine is a derived cache; correctness and availability
must not depend on it. The catch-up window (target < 60 s, SC-007) is the only behavioural change versus
014's read-live adapter, and is acknowledged in the spec's assumptions.

## Open follow-ups (carried, not blocking)
- Admin/instructor cross-type search (people, lessons, organizations) and the 014 vision's per-person
  rate limiting — out of this course-search slice (D1, plan Complexity Tracking).
- A short-TTL Redis cache for hot queries/suggestions if SC-001/SC-004 metrics demand it (Art. VIII).
- Swap to OpenSearch behind `SearchPort` if catalogue scale outgrows Meilisearch (D1).
- Synonym dictionaries and learned-ranking (click-through) signals beyond the rating boost (D5).
- A scheduled full-reindex/consistency-audit job comparing index counts to Postgres (D9).
