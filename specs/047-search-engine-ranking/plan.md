# Implementation Plan: Catalog Search Engine & Ranking

**Feature ID:** `047-search-engine-ranking`
**Inputs:** `speckit-prompts/047-search-engine-ranking/plan.md` · spec: `specs/047-search-engine-ranking/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). Search UI is React 19 (apps/web); the
  catalogue search surface ships with 030/035 and is extended here with facets/typeahead.
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) via `@repo/database`,
  `@nestjs/swagger`, `class-validator` for query DTOs, `@repo/shared-kernel` (`normalizePageParams`,
  `Clock`, `ForbiddenError`/`NotFoundError`), `@repo/jobs` (the 003 transactional outbox —
  `OutboxRepository`/`OutboxDispatcher`/`appendToOutbox`, `EventBusPort.register`, BullMQ `JobQueuePort`),
  the 008 `JwtAuthGuard` + `@CurrentUser`/`Principal` + `PolicyService`. New: a search-engine client
  (**Meilisearch** at launch — see research D1) behind the existing 014 `SearchPort`, plus a new
  `IndexerPort` and `RatingSignalPort`. Frontend: `@repo/api-client` + TanStack Query v5 +
  `@repo/ui-web`/`@repo/design-tokens` over React Router v7.
- **Storage:** The **source of truth stays in Postgres** (011's `Course`, 048's rating aggregate; level/
  language/category/price live in `Course.metadata` JSON). The **searchable representation lives in the
  Meilisearch index** (`courses_<env>`), holding course metadata only — **no learner PII** (Clarification
  4). New Postgres models added by this slice: `SearchIndexUpdate` (the durable, idempotent index-update
  ledger driving async indexing) and `SearchIndexCursor` (outbox catch-up cursor). Raw SQL via the 003
  `FOR UPDATE SKIP LOCKED` claim path for picking pending index updates; everything else is Prisma CRUD.
- **Testing:** Vitest — unit (relevance-blend math: bounded rating boost ≤ cap never overtakes a
  materially stronger textual match; price-bucket mapping; analyzer/locale selection), integration
  (index-update upsert idempotency + dedup, outbox→IndexUpdate fan-out, `MeiliSearchAdapter` against a
  local engine or a faked client, facet-count correctness, tenant filter on every query), invariants-gate
  (`search-tenant-isolation.invariant.test.ts`: no cross-org result/facet/suggestion; `search-visibility`:
  unpublished/removed never surfaced after catch-up), contract (regenerated `@repo/api-client`), async
  (retry/idempotency/DLQ for the indexer; re-process-same-change → exactly one entry, SC-009).
- **Target Platform:** `apps/api` (query routes `GET /v1/catalog/courses`, `GET /v1/catalog/suggest`;
  outbox subscriber that records `SearchIndexUpdate`) **and** `apps/worker` in **`search-indexer`** mode
  (the reserved `WORKER_MODE` already stubbed in `apps/worker/src/main.ts`) that drains pending index
  updates into Meilisearch. Search UI extensions (facets + typeahead) in apps/web.
- **Project Type:** SpecKit "Web application" — `apps/api` + `apps/worker` + `apps/web` + `packages/*`.
  Backend-first; no new app shell.
- **Performance Goals:** p95 search first-page (incl. facet counts) < 1 s (SC-001); typeahead p95 < 300 ms
  (SC-004); 99% of course changes reflected in search within 60 s (SC-007); query path never blocked on
  indexing (Art. VII) — searches keep serving already-indexed data while the indexer lags (SC-008).
- **Constraints:** tenant isolation (IV) — every search/facet/suggest filters by the actor's `tenantId`
  (a per-document `tenant_id` filter in the engine, never a per-tenant index); resource-scoped visibility
  (V) — only `published`, non-removed courses are indexed/returned, and the index holds **no minor/learner
  PII** (VI, Clarification 4); async indexing off the request path with idempotent, retry-safe,
  DLQ-backed jobs (VII) and single-owner outbox subscription (XIV); typed errors 422 (bad query) / 401;
  pagination + stable sort + `/v1` (X); INR-aware price buckets (XV); WCAG 2.1 AA facet/typeahead UI (XVI).
- **Scale/Scope:** hundreds of thousands of courses per tenant; thousands of searches/min platform-wide;
  bulk-publish indexing fan-out (e.g. import of a whole catalogue) absorbed by the durable ledger + queue.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. The dedicated engine sits **behind 014's existing
  `SearchPort`** (Art. XII) — callers (`CatalogService`) are untouched; ranking/blend rules live in the
  application/domain layer, not the controller (Art. III). Every engine query carries a `tenant_id`
  document filter (Art. IV) and a `lifecycleState=published` filter (Art. V). Indexing is asynchronous,
  off the request path, idempotent and retry-safe with a DLQ, and the course-change → index-update
  subscription has a single owner (Art. VII/XIV). The index stores course metadata only — no learner PII
  (Art. VI, Clarification 4). Routes are `/v1`, paginated, validated DTOs, OpenAPI-first (Art. X/XI).
- [x] Gate 2 (post-design): re-checked. Redis/Meilisearch are caches/derived stores, never the source of
  truth — correctness survives an index rebuild from Postgres (Art. VIII). No net-new PII, so no extra
  consent gate and no audit/crypto-shred surface beyond the inherited DoD (course metadata is not personal
  data). Scope reductions (Meilisearch over OpenSearch; rebuild-from-Postgres instead of a second outbox;
  no admin multi-type search) are recorded in Complexity Tracking — all are scope choices, not violations.

## Design notes

- **data-model.md:** the **searchable representation** is the `SearchableCourse` document (engine-side,
  not Prisma): `tenant_id`, `course_id`, `slug`, `title`, `description`, `level`, `language`, `category`,
  `priceMinor`/`priceBand`, `publishedAt`, `ratingAvg`/`ratingCount`, `analyzerLocale`. New Prisma models
  `SearchIndexUpdate` (idempotent ledger: `tenantId`, `courseId`, op `upsert|remove`, `dedupeKey`,
  `status`, `attempts`, `availableAt`) and `SearchIndexCursor`. Value objects `PriceBand` (fixed INR
  buckets, Clarification 3) and `RelevanceScore` (bounded rating boost, Clarification 2). Invariants:
  tenant scope on every query; published-only; exactly-one index entry per course (SC-009); rating boost
  never overrides a materially stronger textual match. Event consumed: `CoursePublished`/`CourseUnpublished`
  (011) + a course-edit/remove signal + 048's rating-aggregate-updated signal → all produce a
  `SearchIndexUpdate`. Migration adds the two tables (soft-delete-free ledger; outbox reused from 003).
- **contracts/:** `GET /v1/catalog/courses` extended with `level`/`language`/`priceBand`/`category` filters
  and a `facets=true` flag returning per-option live counts; new `GET /v1/catalog/suggest?q=` typeahead.
  Validation errors → 422; unauthenticated → 401; no 403/409 (read-only, naturally idempotent). Internal
  contracts: the unchanged `SearchPort`, the new `IndexerPort`/`RatingSignalPort`, the `SearchIndexUpdated`
  ledger semantics, and `search-indexer` worker config. Regenerate `@repo/api-client`.
- **application:** `CatalogService.searchCourses` gains facets + filters and maps engine rows to the view;
  new `CatalogService.suggest(actor, q)`. New `SearchIndexingService` (use case): on a course/rating
  change, derive the `SearchIndexUpdate` and persist it idempotently (no engine call on the request path);
  `RelevancePolicy` (pure domain) computes the bounded blend. No HTTP/engine/SQL in the use cases (Art. III).
- **infrastructure:** `MeiliSearchAdapter implements SearchPort` (search + facet distribution + suggest,
  tenant + published filter, typo tolerance, per-locale ranking rules) replacing `PostgresSearchAdapter`
  as the bound `SEARCH_PORT`; `MeiliIndexerAdapter implements IndexerPort` (upsert/remove documents,
  configure analyzers/synonyms/ranking-rules/filterable+sortable attributes); `PrismaIndexUpdateRepository`
  (claim pending via `FOR UPDATE SKIP LOCKED`, mark processed/retry/dead — mirrors `OutboxRepository`);
  `RatingSignalAdapter` reading 048's aggregate. Redis (Art. VIII) optional for a short-TTL query/suggest
  cache. The outbox subscriber registers via `EventBusPort.register` (single owner of course-change → index).
- **presentation:** thin `CatalogController` under `JwtAuthGuard`; `@CurrentUser` supplies tenant; extended
  `CatalogQueryDto` + new `SuggestQueryDto` validated by the global ValidationPipe (whitelist +
  forbidNonWhitelisted). No `Idempotency-Key` (read-only GETs).
- **frontend:** apps/web catalogue search gains a faceted filter rail (level/language/price band/category)
  with live counts and a debounced typeahead, over `@repo/api-client` via TanStack Query (query-cache owns
  results; keepPreviousData for stable paging). `@repo/ui-web`/`@repo/design-tokens`; localized (XV),
  INR-formatted price bands, keyboard-navigable + screen-reader-announced result/facet counts,
  `prefers-reduced-motion` (XVI).
- **observability:** spans for search round-trip and per-indexer-tick; log fields query id + tenant +
  result count + analyzer locale (no query PII); SLO signals **search-indexing lag** (Art. XIII),
  ledger pending/DLQ depth, engine error rate, facet-count latency.
- **quickstart.md:** publish a course (011), watch the `search-indexer` index it within the catch-up
  window, search with a typo and see it ranked, apply facets and read live counts, prove a low-rated exact
  match outranks a high-rated weak one, unpublish and watch it leave results, and confirm tenant isolation.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| **Meilisearch** chosen over OpenSearch/Elasticsearch as the launch engine | Built-in typo tolerance, facet distribution, ranking rules and per-locale tokenization cover FR-001/002/003/004/006 with a small operational footprint suited to the India-market launch; the `SearchPort` keeps the engine swappable | OpenSearch is more powerful at scale but its operational weight (JVM cluster, analyzer plumbing) is disproportionate for the launch catalogue size; can be swapped behind the same port later |
| Async indexing driven by a **Postgres `SearchIndexUpdate` ledger + `search-indexer` worker**, not by writing to Meilisearch inside the outbox dispatcher | Keeps the engine write off the API/relay path and makes indexing independently retryable/DLQ-able and idempotent (FR-009/010/011); the engine can be down without losing changes — Postgres is the durable queue (Art. VII) | Calling Meilisearch directly from the outbox handler couples relay throughput to engine availability and loses the retry/dedup ledger |
| Index is **rebuildable from Postgres** rather than treated as a second source of truth; no audit/consent surface added | The index holds course metadata only (Clarification 4) — no PII, so no consent/audit/crypto-shred obligation; correctness never depends on the engine (Art. VIII) | Persisting PII or treating the index as authoritative would pull DPDP obligations into the search store needlessly |
| **Per-document `tenant_id` filter** in a single shared index, not an index-per-tenant | One index keeps facet distribution and ranking-rule config simple while a mandatory `tenant_id` filter on every query enforces isolation (Art. IV); SC-006 is covered by an invariant test | Index-per-tenant multiplies operational/config surface for hundreds of tenants with no isolation benefit over a filtered query proven by tests |
| English + Hindi dedicated analyzers; **all other locales fall back to a neutral analyzer**; language set is config-driven | Honors Clarification 1 — ships the India-relevant launch surface small while staying extensible without code change | Per-locale analyzers for every i18n locale up front is unused work for launch and bloats index config |
| **No admin cross-type search** (people/lessons/orgs), no per-person rate limiting in this slice | 014's vision items are out of this slice's scope (it closes 014's course-search follow-ups only); recorded, not silently dropped | Building multi-type discovery now would expand the slice beyond the spec's stated FRs |
| Rating fed via a **read `RatingSignalPort` + reindex on rating change**, snapshotting `ratingAvg`/`ratingCount` into the document, not joined at query time | Ranking must blend rating into the engine score; the engine ranks on indexed fields, so the signal must be a document attribute refreshed on change (FR-007/008) | A query-time join to Postgres for every result would defeat the engine's ranking and the p95 budget |
