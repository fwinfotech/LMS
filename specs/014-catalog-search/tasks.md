# Tasks: Catalog Search

**Feature ID:** `014-catalog-search` · plan: `specs/014-catalog-search/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s). Build in layer order. Reflects what was **actually built** (a read-live Postgres
> default behind `SearchPort`); vision-only items (async indexer, suggest, admin/people search, rate
> limiting, dedicated engine) are listed as documented follow-ups, not done in this slice.

## Phase 1 — Setup
- [x] T001 [setup] Add `catalog` module skeleton under `apps/api/src/modules/catalog`
  (`catalog.module.ts`, `catalog.tokens.ts` with `SEARCH_PORT`). [SRCH]

## Phase 2 — Schema & data model
- [x] T010 [schema] No new Prisma models — catalog search is a read-only query over 011's `Course`
  (`tenantId`, `lifecycleState`, `deletedAt`, `slug`, `title`, `description`, `publishedAt`). Confirm the
  existing Course indexes cover tenant + published filtering. [SRCH]
- [x] T011 [test] Covered by the integration + invariant tests below (no schema migration to test).

## Phase 3 — Domain (pure)
- [x] T020 [domain] `domain/ports.ts` — `SearchPort.searchCourses(tenantId, {q?,page,limit})` returning
  `CatalogPage` of `CatalogCourse` (id, slug, title, description, publishedAt). [SRCH]
- [ ] T021 [test] *(follow-up)* Unit tests for a query-builder / relevance config — deferred until the
  dedicated-engine adapter exists; current logic is exercised end-to-end by integration tests.

## Phase 4 — Application (use cases)
- [x] T030 [app] `application/catalog.service.ts` — `CatalogService.searchCourses(actor, opts)`:
  delegate to `SearchPort` with `actor.tenantId`, map rows to `CatalogPageView`
  (publishedAt → ISO string), echo page/limit/total. [SRCH]
- [x] T031 [test] Application behavior covered by `catalog.integration.test.ts` (the service is wired to
  the real adapter against local Postgres — published-only, keyword filter, tenant isolation). [SRCH]

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `infrastructure/postgres-search.adapter.ts` — `PostgresSearchAdapter implements
  SearchPort` over `@repo/database` `getClient('primary')`: `course.findMany`/`count` with
  `{ tenantId, lifecycleState:'published', deletedAt:null, OR:[title contains, description contains] }`,
  `orderBy publishedAt desc`, skip/take, projected select. [SRCH]
- [x] T041 [test] `catalog.integration.test.ts` — publish via 011 `CoursesService`, assert: only
  published listed (draft excluded), `q` filters by title/description, other-tenant search returns 0.
  `skipIf(!hasTestDb)` against local Postgres. [SRCH]

## Phase 6 — Presentation
- [x] T050 [api] `presentation/catalog.controller.ts` — `GET /v1/catalog/courses`,
  `@UseGuards(JwtAuthGuard)`, `@CurrentUser() Principal`, `CatalogQueryDto`
  (`q?` ≤100, `page?` ≥1, `limit?` 1–100), `normalizePageParams` defaults; `@ApiTags('catalog')`. [SRCH]
- [ ] T051 [test] *(follow-up)* Contract/e2e test over the regenerated `@repo/api-client` — deferred;
  route shape is covered by the OpenAPI doc + integration coverage of the service.

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `catalog.module.ts` — import `AuthModule`; provide `CatalogService` +
  `{ provide: SEARCH_PORT, useClass: PostgresSearchAdapter }`; export `CatalogService`; register in the
  app module. [SRCH]

## Documented follow-ups (NOT built in this slice — inferred from spec/plan vision)
- [ ] T070 [infra] Async outbox-driven indexer in `apps/worker` (`search-indexer` mode): consume
  course/lesson/user/tenant events, idempotent `ApplyIndexUpdate`/`ReindexRecord`/`RemoveFromIndex`,
  BullMQ `search.index` queue with retry/backoff + DLQ + `FOR UPDATE SKIP LOCKED` picker + `index_update`
  ledger / `index_cursor`. [SRCH] (FR-002/010/011, SC-004/007)
- [ ] T071 [infra] Dedicated search-engine `SearchPort` adapter (OpenSearch/Elasticsearch/Meilisearch)
  with relevance ranking + fuzzy/typo tolerance + per-language matching. [SRCH] (FR-007/012, SC-008)
- [ ] T072 [api] `GET /v1/search` + `GET /v1/search/suggest` (typeahead/partial) + admin
  `GET /v1/admin/search` (type/status filters across kinds; 403 for kinds not visible to role). [SRCH]
  (P2/P3, FR-001/005)
- [ ] T073 [app] People-search consent gate (Art. VI) + per-person search rate limiting (FR-013/014).
- [ ] T074 [fe] Learner catalogue search UI in apps/web (delivered with 030/035) + admin cross-type
  search UI in apps/admin. [SRCH]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **Tenant isolation (Art. IV):** a search never returns a course from another organization —
  every query is filtered by the actor's `tenantId`. (`catalog-visibility.invariant.test.ts`)
- [x] INV-2 **Visibility (Art. V):** drafts (unpublished) and soft-deleted courses are never listed to a
  learner — only `lifecycleState='published'` + `deletedAt IS NULL` are returned.
  (`catalog-visibility.invariant.test.ts`)
