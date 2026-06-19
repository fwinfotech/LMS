# Implementation Plan: Catalog Search

**Feature ID:** `014-catalog-search`
**Inputs:** `speckit-prompts/014-catalog-search/plan.md` · spec: `specs/014-catalog-search/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). Search UI is React 19 (apps/web).
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) via `@repo/database`,
  `@nestjs/swagger`, `class-validator` for query DTOs, `@repo/shared-kernel` (`normalizePageParams`),
  the 008 `JwtAuthGuard` + `@CurrentUser`/`Principal` and `PolicyService`. Frontend: `@repo/api-client`
  + TanStack Query v5 + `@repo/ui-web` over React Router v7 (catalogue search UI lands with 030/035).
  *Vision (follow-up):* Redis + BullMQ for the indexing queue and query/rate-limit cache, and a dedicated
  search-service client behind `SearchPort` (OpenSearch/Elasticsearch/Meilisearch — adapter detail).
- **Storage:** PostgreSQL holds the source records (courses owned by 011). The as-built default
  `SearchPort` adapter queries the `Course` table directly (tenant + `lifecycleState='published'` +
  `deletedAt IS NULL`, case-insensitive `contains` over title/description, ordered by `publishedAt desc`,
  with skip/take paging and a count). **No new Prisma models or migrations were added.** *Vision
  (follow-up):* an `index_update` ledger + outbox cursor in Postgres feeding a dedicated search index.
- **Testing:** Vitest — integration (`catalog.integration.test.ts`: published-only, keyword filter,
  tenant isolation against local Postgres) and invariant (`catalog-visibility.invariant.test.ts`: drafts
  never listed + no cross-organization leakage). Both `skipIf(!hasTestDb)`. *Vision (follow-up):* unit
  tests for the query builder/relevance config; async tests for indexing idempotency/retry/DLQ; contract
  tests over the regenerated client; load tests for search p95.
- **Target Platform:** `apps/api` (query route `GET /v1/catalog/courses`). *Vision (follow-up):*
  `apps/worker` in a `search-indexer` mode for outbox-driven indexing; search UI in apps/web + apps/admin.
- **Project Type:** SpecKit "Web application" — `apps/api` + `packages/*`. Backend-first; the learner
  catalogue search surface ships in apps/web with 030/035. No new app shell.
- **Performance Goals:** p95 search first-page < 1 s; 99% of record changes reflected within 60 s
  (immediate in the as-built read-live adapter); query path never blocked on indexing.
- **Constraints:** tenant isolation (IV) on every query; resource-scoped visibility (V) — learners see
  only published, non-deleted courses; pagination + stable sort + `/v1` (X); search must keep serving
  when (future) indexing lags (FR-009). *Vision:* consent gate (VI) on people-search; per-person rate
  limiting (FR-013); Redis cache TTL'd + best-effort (VIII).
- **Scale/Scope:** hundreds of thousands of courses/tenant; thousands of searches/min platform-wide;
  bulk-publish indexing fan-out absorbed by the (future) queue.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Read-only query surface behind a domain `SearchPort`
  (Art. XII); thin controller, query logic in the application layer (Art. III); every query
  tenant-filtered (Art. IV); learners restricted to published records in the application/infra layer
  (Art. V); `/v1`, paginated, validated DTOs (Art. X); OpenAPI-first (Art. XI). The async-indexing,
  consent-gate, rate-limit, and dedicated-engine obligations are scoped out as documented follow-ups
  (recorded in Complexity Tracking) — the default read-live adapter satisfies FR-009 trivially and keeps
  the request path unblocked.
- [x] Gate 2 (post-design): re-checked. No mutating routes (indexing is event-driven in the vision; read
  live today). No new persisted state, so Art. II/IX audit and Art. VII outbox obligations do not apply
  to this slice. `SearchPort` keeps the search backend swappable to a real engine without touching
  callers.

## Design notes

- **data-model.md:** no new persisted entities. Domain concept `CatalogCourse` (read projection: id,
  slug, title, description, publishedAt) + `CatalogPage` (items, total). The source of truth stays in
  011's `Course`. Invariants are read-side filters, not stored state: tenant scope, published-only,
  not-soft-deleted, stable order. *Vision (follow-up):* `SearchableDocument` projection + `IndexUpdate`
  ledger + `index_cursor`.
- **contracts/:** `GET /v1/catalog/courses` — keyword (`q`) + `page`/`limit`, returns a ranked,
  tenant-scoped, published-only page (`items`, `total`, `page`, `limit`). Validation errors (bad
  `q`/`page`/`limit`) → 422; unauthenticated → 401. *Vision (follow-up):* `GET /v1/search`,
  `GET /v1/search/suggest`, admin `GET /v1/admin/search` with type/status filters and a 403 for
  kinds not visible to the role. Regenerate `@repo/api-client`.
- **application:** `CatalogService.searchCourses(actor, opts)` — normalizes paging, delegates to
  `SearchPort` with the actor's tenant, maps domain rows to a `CatalogPageView` (publishedAt → ISO
  string). No HTTP/SQL in the use case (Art. III).
- **infrastructure:** `PostgresSearchAdapter` implements `SearchPort` over `@repo/database` —
  `course.findMany`/`course.count` with the tenant + published + not-deleted predicate and optional
  case-insensitive title/description `contains`. Swappable for a real-engine adapter behind the same port.
- **presentation:** `CatalogController` (`@Controller('catalog', v1)`), `JwtAuthGuard`, `@CurrentUser`,
  `CatalogQueryDto` validated by the global ValidationPipe (whitelist + forbidNonWhitelisted; `q`
  ≤100 chars, `page` ≥1, `limit` 1–100), `normalizePageParams` defaults. No `Idempotency-Key` (read-only).
- **frontend:** learner catalogue search + filters + paginated course cards in apps/web over
  `@repo/api-client` via TanStack Query (query-cache owns results; debounced input) — delivered with
  030 web-experience and 035 web-catalog. Localized (Art. XV); keyboard-navigable, screen-reader result
  counts, reduced-motion (Art. XVI).
- **observability:** query span for the search round-trip; log fields query id + tenant + result count;
  no PII in logged queries. *Vision:* indexing-lag and queue/DLQ-depth SLO signals.
- **quickstart.md:** publish a course (011), then `GET /v1/catalog/courses?q=...` and see it appear;
  confirm drafts and other-tenant courses never show.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Default `SearchPort` reads live Postgres `Course` state instead of a dedicated search index fed by outbox events | Ships a correct, tenant-safe P1 catalogue search now without standing up a search engine + indexer worker; the port keeps the engine swappable later | A full async indexer + dedicated engine is the right end state but is disproportionate for the P1 slice; reading live state is simpler and still satisfies FR-003/004/006/008/009 |
| Async indexing (FR-002/010/011), suggest/typeahead, fuzzy typo tolerance (FR-007/SC-008), cross-type admin search (P2), people/lesson/org search (FR-014), per-person rate limiting (FR-013) deferred | Out of the P1 MVP; recorded as documented follow-ups, not silently dropped | Building all of them up front would block the learner discovery slice that depends on this |
| No new Prisma models / migrations / audit / outbox in this slice | This is a read-only query over existing 011 data; no persisted state of its own | Adding an index ledger now would be unused until the dedicated engine lands |
