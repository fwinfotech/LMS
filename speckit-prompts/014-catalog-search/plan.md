Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build a `search` module organized by business capability (Art. XII), behind a `SearchPort` (a dedicated
search-service adapter) plus an `IndexerPort`, so all keyword/filter queries are served from the search
service and all index maintenance happens asynchronously off the request path (Art. VII/§16). Indexing
is driven by domain events consumed from the transactional outbox (course/lesson/user/tenant created,
updated, published, removed); the query path is read-only against the search service. Add a search UI in
`apps/web` and `apps/admin`.

Constitution Check (Gate 1 — pre-Phase 0): confirms compliance with Art. VII (idempotent, retry-safe,
DLQ-backed indexing jobs; indexing never blocks the request that triggered the change; queries served
from the search service, never a synchronous re-scan), Art. XII (domain `SearchPort`/`IndexerPort` with
the search-service SDK behind adapters; thin controllers; query/index logic in the application layer),
Art. IV (every indexed document carries `tenant_id`; every query is tenant-filtered; no cross-tenant
read/write path), Art. V (resource-scoped visibility — learners never see unpublished/foreign records —
enforced in the application layer; rate-limited search routes incl. heavy users), Art. VI (people-search
honors the consent gate for exposing personal data), Art. VIII (Redis only as a short-TTL query/result
cache and rate-limit coordinator, never a source of truth; correctness independent of cache), Art. X
(typed errors 403 authorization / 422 validation; pagination/filter/sort; `/v1`), Art. XI (OpenAPI-first;
regenerate `@repo/api-client`), Art. XIII (search latency + indexing-lag + DLQ signals), Art. XIV
(`search` is the single subscriber that owns indexing for the events it consumes; it calls no other
feature directly). Re-run the identical check at Gate 2 (post-Phase 1) and record any deviation in
Complexity Tracking.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); search UI is React 19 (apps/web + apps/admin).
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg) for the outbox/index-state ledger,
  Redis + BullMQ for the indexing queue and query/rate-limit cache, @nestjs/swagger, a dedicated
  search-service client behind `SearchPort` (e.g. OpenSearch/Elasticsearch/Meilisearch — provider is an
  adapter detail), and on the frontend `@repo/api-client` + TanStack Query v5 + `@repo/ui-web` with
  React Router v7.
- Storage: PostgreSQL holds source records (owned by 011/012/006/010) and an `index_update` ledger /
  outbox cursor; the search index itself lives in the dedicated search service, never in Postgres. Raw
  SQL only for `FOR UPDATE SKIP LOCKED` picking of pending index updates and outbox-cursor advancement.
- Testing: Vitest — unit (query builder, filter/visibility rules, tenant-scope guard, relevance/typo
  config), integration (outbox consumer, raw-SQL `SKIP LOCKED` picker, `SearchPort` adapter against a
  containerized/fake search service, Prisma index-ledger repo), contract (OpenAPI + regenerated
  `@repo/api-client`), async (indexing idempotency, retry/backoff, DLQ, out-of-order/duplicate event
  handling, missed-tick alarms, catch-up after indexer downtime), load (search p95 and indexing
  throughput under fan-out).
- Target Platform: api (query routes) + worker in `search-indexer` mode (outbox-driven indexing); search
  UI ships into apps/web + apps/admin.
- Project Type: SpecKit "Web application" structure — `apps/api` + `apps/worker` (search-indexer mode) +
  `packages/*`; this backend-first feature also adds search surfaces to two of the four monorepo apps
  (apps/web, apps/admin) via `@repo/ui-web`, but introduces no new app shell.
- Performance Goals: p95 search first-page < 1 s (served from the search service); 99% of record changes
  reflected in search within 60 s; indexing fully off the request path so a publish/edit returns without
  waiting on indexing.
- Constraints: tenant isolation (IV) on every document and every query; resource-scoped visibility (V)
  excluding unpublished/foreign records per searcher role; consent gate (VI) on people-search; append-only
  audit (II/IX) for sensitive admin searches over personal data; pagination + stable sort + `/v1` (X);
  Redis cache TTL'd and treated as best-effort (VIII); search must keep serving when indexing lags (FR-009).
- Scale/Scope: hundreds of thousands of documents/tenant across courses, lessons, people, organizations;
  thousands of searches/min platform-wide; indexing fan-out on bulk publish/edit absorbed by the queue.

Design notes:
- data-model.md: domain concepts `SearchableDocument` (projection with `tenant_id`, type, status,
  visibility, category/level/language, owner, title, summary) + VOs `SearchQuery`, `RelevanceScore`,
  `SearchFilter`; `IndexUpdate` entity (target id, type, op add|refresh|remove, dedup key, attempt
  count). No business state owned here beyond the index-update ledger + outbox cursor — source of truth
  stays in 011/012/006/010. Prisma models `index_update` + `index_cursor` with `tenant_id` + tenant-aware
  indexes; soft-delete conventions from 002; no new migrations-extra triggers (reuse 002 conventions).
  This feature emits no new domain events; it is a consumer.
- contracts/: REST in OpenAPI 3.1 — `GET /v1/search` (keyword + filters + type + pagination/sort, returns
  ranked results scoped to tenant + visibility) and `GET /v1/search/suggest` (typeahead/partial-match);
  admin-scoped `GET /v1/admin/search` with type/status filters across record kinds. Typed errors: 403
  authorization (kind not visible to role), 422 validation (bad filter/sort/page). No mutating routes
  (indexing is event-driven). Regenerate `@repo/api-client`.
- application: query use cases `SearchCatalog`, `SuggestResults`, `AdminSearch` (build the query, apply
  tenant + role + consent visibility, delegate to `SearchPort`, map to result DTOs); indexing use cases
  `ApplyIndexUpdate`, `ReindexRecord`, `RemoveFromIndex` driven by consumed outbox events; use cases hold
  no HTTP/SQL/search-SDK code (Art. III); idempotent by dedup key.
- infrastructure: `SearchPort` adapter wrapping the search-service client (index, query, delete, alias/
  reindex); `IndexerPort`/Prisma repo for the `index_update` ledger; an outbox-consumer that subscribes to
  course/lesson/user/tenant events (single owner, Art. XIV) and enqueues index updates; BullMQ queue
  `search.index` with retry/backoff + DLQ + missed-tick alarms; raw-SQL `FOR UPDATE SKIP LOCKED` picker
  for pending updates; Redis short-TTL cache for hot queries + rate-limit token buckets (never source of
  truth, Art. VIII).
- presentation: thin controllers; DTOs validated by the global ValidationPipe (whitelist +
  forbidNonWhitelisted); tenant-scope + role/visibility guards on every search route; per-person
  rate-limit guard on search/suggest; no `Idempotency-Key` needed (read-only query surface).
- frontend: a search experience in `apps/web` (learner catalogue search + filters + paginated results,
  course cards) and `apps/admin` (cross-type search with type/status filters), built on `@repo/ui-web` +
  `@repo/design-tokens` over `@repo/api-client` via TanStack Query (query-cache owns results; debounced
  typeahead); localized (Art. XV); a11y — keyboard-navigable results, screen-reader-announced result
  counts, reduced-motion; typed-error handling for 403/422.
- observability: spans for query (search-service round-trip) and for each index update (consume → enqueue
  → apply); log fields query id + tenant + result count + indexing lag (no PII in logged queries over
  people); SLO signals search p95/p99, indexing lag (event-to-visible), index-queue depth/DLQ depth,
  index-update failure rate.
- quickstart.md: publish a course (011), watch the outbox event drive the search-indexer worker, then
  search via `GET /v1/search` and see the course appear; stop the indexer, confirm search still serves
  already-indexed results, restart and watch it catch up.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check at both gates.
