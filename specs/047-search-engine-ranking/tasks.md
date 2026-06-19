# Tasks: Catalog Search Engine & Ranking

**Feature ID:** `047-search-engine-ranking` · plan: `specs/047-search-engine-ranking/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Extend the existing `apps/api/src/modules/catalog` module: add `search-engine` config
  keys to `apps/api/src/modules/catalog/catalog.config.ts` (`SEARCH_ENGINE_URL`, `SEARCH_ENGINE_API_KEY`,
  `SEARCH_INDEX_NAME` default `courses_<env>`, `SEARCH_RATING_BOOST_CAP` default `0.12`,
  `SEARCH_DEDICATED_ANALYZERS` default `en,hi`, `SEARCH_PRICE_BANDS`, `SEARCH_SUGGEST_MIN_CHARS` default
  `2`); add tokens `INDEXER_PORT`, `RATING_SIGNAL_PORT`, `INDEX_UPDATE_REPOSITORY` to
  `apps/api/src/modules/catalog/catalog.tokens.ts` (alongside the existing `SEARCH_PORT`). [SEARCH-ENGINE]
- [ ] T002 [setup] Add `meilisearch` client dependency to `apps/api/package.json` and `apps/worker/
  package.json`; wire the reserved `WORKER_MODE=search-indexer` branch in `apps/worker/src/main.ts` to a
  new `apps/worker/src/modes/search-indexer.mode.ts` bootstrap stub (interval from
  `SEARCH_INDEXER_INTERVAL_MS`, `SEARCH_REINDEX` flag honored). [SEARCH-ENGINE]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `SearchIndexUpdate` (`id` uuid7, `tenantId`, `courseId`, `op`,
  `dedupeKey`, `status` default `pending`, `attempts` default 0, `lastError?`, `availableAt`, `createdAt`,
  `processedAt?`, `@@unique([dedupeKey])`, `@@index([status, availableAt])`, `@@index([tenantId,
  courseId])`, `@@map("search_index_update")`) and `SearchIndexCursor` (`id` PK, `lastOutboxId?`,
  `updatedAt`, `@@map("search_index_cursor")`) in `packages/database/prisma/schema.prisma`; generate the
  migration adding `search_index_update` + `search_index_cursor` (no append-only triggers); add both
  tables to the test-harness TRUNCATE list. [SEARCH-ENGINE]
- [ ] T011 [test] Schema/invariant test: `dedupeKey` unique constraint collapses a redelivered change to
  one row; `(status, availableAt)` index supports the claim query; no `deletedAt` column —
  `apps/api/src/modules/catalog/search-index.schema.test.ts`. [SEARCH-ENGINE]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Add `PriceBand` value object (`apps/api/src/modules/catalog/domain/price-band.ts`):
  pure `priceBandOf(priceMinor, bands)` mapping to fixed INR buckets `Free` / `Under ₹500` / `₹500–₹1,999`
  / `₹2,000–₹4,999` / `₹5,000+`, boundaries config-driven, stable (no result-set dependence). [SEARCH-ENGINE]
- [ ] T021 [test] Unit tests for `priceBandOf`: boundary values (0→Free, 49900→Under ₹500, 50000→₹500–₹1,999,
  500000→₹5,000+), custom boundaries — `apps/api/src/modules/catalog/domain/price-band.test.ts`. [SEARCH-ENGINE]
- [ ] T022 [domain] Add `RelevancePolicy` (`apps/api/src/modules/catalog/domain/relevance-policy.ts`):
  pure `boundedRatingBoost(ratingAvg, ratingCount, cap)` and the deterministic comparator/sort-key spec
  (relevance → bounded rating boost → `publishedAt` → `courseId`) used to configure engine ranking; rating
  boost capped at `cap` fraction, never overtaking a materially stronger textual match; absent rating →
  zero boost, no penalty. [SEARCH-ENGINE]
- [ ] T023 [test] Unit tests for `RelevancePolicy`: boost ≤ cap; a low-rated exact match outranks a
  high-rated weak match; null/suppressed rating yields no penalty (neutral); tie-break ordering is stable —
  `apps/api/src/modules/catalog/domain/relevance-policy.test.ts`. [SEARCH-ENGINE]
- [ ] T024 [domain] Add `SearchableCourse` document type, the analyzer-locale selector
  `analyzerLocaleFor(language, dedicatedAnalyzers)` (`en`|`hi`|`neutral`), the new internal ports
  `IndexerPort` (`upsert(doc)`, `remove(courseId)`), `RatingSignalPort` (`getRatingSignal(tenantId,
  courseId)`), `IndexUpdateRepository` (claim/markProcessed/markRetry/markDead/upsert-on-dedupeKey), and
  the additive `SearchPort` signature extension (`filters`, `facets`, `suggest`) in
  `apps/api/src/modules/catalog/domain/ports.ts`. [SEARCH-ENGINE]
- [ ] T025 [test] Unit tests for `analyzerLocaleFor` (en→en, hi→hi, fr→neutral, config-added locale→dedicated)
  and the port type contracts — `apps/api/src/modules/catalog/domain/search-ports.test.ts`. [SEARCH-ENGINE]

## Phase 4 — Application (use cases)
- [ ] T030 [app] Extend `CatalogService.searchCourses` (`apps/api/src/modules/catalog/application/
  catalog.service.ts`) to accept `filters` (level/language/priceBand/category) + `facets` flag and map
  engine rows + facet distributions to `CatalogPageView` (per-facet options with live counts, zero-count
  preserved); add `CatalogService.suggest(actor, q)` enforcing `SEARCH_SUGGEST_MIN_CHARS`, tenant + locale
  from the `Principal`; both delegate to `SearchPort` only (no HTTP/engine/SQL). [SEARCH-ENGINE]
- [ ] T031 [test] Use-case unit tests with a faked `SearchPort`: filters pass through, facet view shape +
  zero counts, suggest min-chars guard, tenant + locale derived from actor —
  `apps/api/src/modules/catalog/application/catalog-search.service.test.ts`. [SEARCH-ENGINE]
- [ ] T032 [app] Add `SearchIndexingService` (`apps/api/src/modules/catalog/application/search-indexing.
  service.ts`): on a consumed course/rating change, derive op (`upsert`|`remove`) + `dedupeKey`
  (`courseId:op:sourceEventId`) and persist one `SearchIndexUpdate` idempotently via
  `IndexUpdateRepository` (no engine call on this path); Clock + IdGenerator injected. [SEARCH-ENGINE]
- [ ] T033 [test] Use-case unit tests with a faked repository: each event kind maps to the right op; same
  source event → same dedupeKey → one upsert; deterministic via injected clock —
  `apps/api/src/modules/catalog/application/search-indexing.service.test.ts`. [SEARCH-ENGINE]
- [ ] T034 [app] Add `IndexApplyService` (`apps/api/src/modules/catalog/application/index-apply.service.ts`)
  used by the worker: claim due pending updates, build the `SearchableCourse` document (course metadata +
  `priceBandOf` + `analyzerLocaleFor` + `RatingSignalPort` snapshot, no learner PII), apply via
  `IndexerPort`, mark processed; on failure mark retry with backoff or dead when attempts exhausted; expose
  a `reindexAll` path seeding from published `Course` rows. [SEARCH-ENGINE]
- [ ] T035 [test] Use-case unit tests with faked indexer/repo/rating ports: builds PII-free document,
  marks processed on success, retries with backoff then dead on exhausted attempts, no rating → neutral
  document — `apps/api/src/modules/catalog/application/index-apply.service.test.ts`. [SEARCH-ENGINE]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `MeiliSearchAdapter implements SearchPort` (`apps/api/src/modules/catalog/
  infrastructure/meilisearch.adapter.ts`): search with mandatory `tenant_id` + `lifecycleState=published`
  filters, typo tolerance, per-locale ranking rules, facet distribution for level/language/priceBand/
  category, and `suggest`; maps engine hits to `CatalogPage`. Replaces `PostgresSearchAdapter` as the bound
  `SEARCH_PORT`. [SEARCH-ENGINE]
- [ ] T041 [test] Integration against a local Meilisearch (or faked client): every query carries the tenant
  + published filter, facet counts are correct (incl. zero), typo query returns the intended course,
  suggest is tenant-scoped — `apps/api/src/modules/catalog/meilisearch-adapter.integration.test.ts`. [SEARCH-ENGINE]
- [ ] T042 [infra] `MeiliIndexerAdapter implements IndexerPort` (`apps/api/src/modules/catalog/
  infrastructure/meili-indexer.adapter.ts`): configure filterable (`tenant_id`/`level`/`language`/
  `category`/`priceBand`) + sortable (`publishedAt`/`priceMinor`/rating-boost) + searchable attributes,
  analyzers/ranking-rules from config; idempotent `upsert(doc)`/`remove(courseId)` keyed on `course_id`. [SEARCH-ENGINE]
- [ ] T043 [test] Integration: re-applying the same document/remove ≥3× yields exactly one (or zero)
  document; ranking-rule/filterable config applied — `apps/api/src/modules/catalog/meili-indexer.
  integration.test.ts`. [SEARCH-ENGINE]
- [ ] T044 [infra] `PrismaIndexUpdateRepository implements IndexUpdateRepository` (`apps/api/src/modules/
  catalog/infrastructure/prisma-index-update.repository.ts`): upsert-on-`dedupeKey`, claim due pending rows
  via raw SQL `FOR UPDATE SKIP LOCKED` (mirrors 003 `OutboxRepository.claimBatch`), `markProcessed`,
  `markRetry` (increment attempts + backoff `availableAt`), `markDead`. [SEARCH-ENGINE]
- [ ] T045 [test] Integration against local Postgres: upsert collapses redelivery to one row, claim skips
  locked/processing rows, retry sets backoff, exhausted attempts → `dead` — `apps/api/src/modules/catalog/
  prisma-index-update.integration.test.ts`. [SEARCH-ENGINE]
- [ ] T046 [infra] `RatingSignalAdapter implements RatingSignalPort` (`apps/api/src/modules/catalog/
  infrastructure/rating-signal.adapter.ts`) reading 048's rating aggregate (`ratingAvg`|null, `ratingCount`);
  null/suppressed average passed through for no-penalty ranking. [SEARCH-ENGINE]
- [ ] T047 [test] Integration: returns aggregate for a rated course, `{ ratingAvg: null, ratingCount: 0 }`
  for an unrated course — `apps/api/src/modules/catalog/rating-signal.integration.test.ts`. [SEARCH-ENGINE]
- [ ] T048 [infra] Course-change outbox subscriber (`apps/api/src/modules/catalog/infrastructure/
  search-index.subscriber.ts`): single owner registered via `EventBusPort.register`, consuming
  `CoursePublished`/`CourseUnpublished` (011) + course-edit/remove + 048 rating-aggregate-updated, each
  mapped through `SearchIndexingService` to one `SearchIndexUpdate`; advances `SearchIndexCursor`. [SEARCH-ENGINE]
- [ ] T049 [test] Integration: each event kind fans out to exactly one ledger row, redelivery is idempotent
  (one row), cursor advances and a restart resumes — `apps/api/src/modules/catalog/search-index-subscriber.
  integration.test.ts`. [SEARCH-ENGINE]

## Phase 6 — Presentation
- [ ] T050 [api] Extend `CatalogController` (`apps/api/src/modules/catalog/presentation/catalog.controller.ts`)
  under `JwtAuthGuard`: `GET /v1/catalog/courses` extended `CatalogQueryDto` (`level?`/`language?`/
  `priceBand?`/`category?`/`facets?` validated, `q` ≤100, `page` ≥1, `limit` 1–100) and new
  `GET /v1/catalog/suggest` with `SuggestQueryDto` (`q` required, min 2, ≤100); whitelist +
  forbidNonWhitelisted → 422; `@CurrentUser` supplies tenant + locale; OpenAPI tag `catalog`; no
  Idempotency-Key (read-only GETs); regenerate `@repo/api-client`. [SEARCH-ENGINE]
- [ ] T051 [test] Contract/e2e test: facets shape returned only when requested, invalid `priceBand`/long `q`
  → 422, missing token → 401, base 014 shape preserved when `facets` omitted — `apps/api/src/modules/
  catalog/catalog-search.e2e.test.ts`. [SEARCH-ENGINE]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] In `CatalogModule` (`apps/api/src/modules/catalog/catalog.module.ts`) rebind `SEARCH_PORT`
  from `PostgresSearchAdapter` to `MeiliSearchAdapter`; provide + bind `INDEXER_PORT`→`MeiliIndexerAdapter`,
  `RATING_SIGNAL_PORT`→`RatingSignalAdapter`, `INDEX_UPDATE_REPOSITORY`→`PrismaIndexUpdateRepository`;
  provide `SearchIndexingService`/`IndexApplyService`; register the single-owner outbox subscriber via
  `EventBusPort.register`; import the modules supplying `JwtAuthGuard`/outbox/048 rating; export
  `IndexApplyService` for the worker. [SEARCH-ENGINE]
- [ ] T061 [wire] Wire `apps/worker/src/modes/search-indexer.mode.ts` to drain pending `SearchIndexUpdate`s
  via `IndexApplyService` on `SEARCH_INDEXER_INTERVAL_MS`, and run `reindexAll` when `SEARCH_REINDEX=all`;
  ensure the query path never blocks on indexing (Art. VII). [SEARCH-ENGINE]
- [ ] T062 [test] Integration: full publish→subscriber→ledger→indexer→search round-trip and unpublish→remove
  catch-up; search keeps serving already-indexed data while the indexer is stopped (no failure) —
  `apps/api/src/modules/catalog/search-indexer.integration.test.ts`. [SEARCH-ENGINE]

## Phase 8 — Frontend
- [ ] T070 [ui] Add a faceted filter rail (level/language/price band/category with live counts) and a
  debounced typeahead to the apps/web catalogue search surface (`apps/web/src/features/catalog/`),
  consuming the regenerated `@repo/api-client` `GET /v1/catalog/courses?facets=true` + `GET /v1/catalog/
  suggest` via TanStack Query v5 (query-cache owns results, `keepPreviousData` for stable paging);
  `@repo/ui-web`/`@repo/design-tokens`; INR-formatted price bands; keyboard-navigable + screen-reader-
  announced result/facet counts; `prefers-reduced-motion`; localized (Art. XV/XVI). [SEARCH-ENGINE]
- [ ] T071 [test] Component/hook tests: facet selection narrows results and shows zero counts, typeahead
  debounces and runs a full search on select, INR price-band formatting, a11y roles/labels for the facet
  rail — `apps/web/src/features/catalog/catalog-search.test.tsx`. [SEARCH-ENGINE]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 TENANT-SCOPE: every search, facet count, and suggestion applies a mandatory `tenant_id`
  document filter — no cross-organization result/count/suggestion is ever returned (SC-006) —
  `apps/api/src/modules/catalog/search-tenant-isolation.invariant.test.ts`.
- [ ] INV-2 VISIBILITY: only `published`, non-removed courses are indexed and returned; an unpublished/
  removed course ceases to appear once the index catches up (FR-013, SC-006) —
  `apps/api/src/modules/catalog/search-visibility.invariant.test.ts`.
- [ ] INV-3 EXACTLY-ONE-ENTRY: document id = `course_id` + idempotent upsert/remove + ledger `dedupeKey` ⇒
  re-processing the same change ≥3× yields exactly one entry, no duplicate (SC-009).
- [ ] INV-4 BOUNDED-RATING-BOOST: the rating boost never lifts a materially weaker textual match above a
  stronger one — a low-rated exact-title match outranks a high-rated weak match (FR-007, Clarification 2).
- [ ] INV-5 NO-PENALTY-FALLBACK: a course with no/suppressed rating ranks on textual relevance + recency,
  treated as neutral, never as poorly rated (FR-008).
- [ ] INV-6 STABLE-PAGING: ranking is deterministic for a given query (relevance → rating boost →
  `publishedAt` → `course_id`) so pages neither skip nor duplicate items (FR-015).
- [ ] INV-7 NO-PII-IN-INDEX: `SearchableCourse` carries course metadata only; visibility/age context is
  applied at query time from the `Principal` (Art. V/VI, Clarification 4).
- [ ] INV-8 SEARCH-AVAILABILITY-UNDER-LAG: the query path never fails because indexing is behind; at worst
  the newest course is briefly missing (FR-012, SC-008).
