# Tasks: Search & Discovery

**Feature Branch**: `044-search-discovery`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/044-search-discovery/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED. This project's constitution mandates >=1 named safety-invariant test per feature plus
unit/integration coverage. The named safety invariant for this epic is **search workspace-and-read
isolation**: a search executed in workspace A with a given principal never returns a node outside A, never
returns a node the principal cannot read, and never returns a soft-deleted node. A second structural
invariant — **port isolation** — asserts no concrete search adapter import leaks into routes, the NovaQL
planner, or client code (Principle X / SC-008).

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each
story. Vitest projects: `unit` (`*.unit.test.ts`), `integration` (`*.integration.test.ts`), `invariants`
(`*.invariant.test.ts`).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4) or a phase tag (Setup,
  Foundational, Polish)
- Every task names an EXACT NovaFlow file path.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the new `@novaflow/search` domain package so all later work has a home. No domain
logic yet.

- [ ] T001 [Setup] Create the new domain package manifest at `packages/search/package.json` — name
  `@novaflow/search`, type module, `exports` → `./src/index.ts`, workspace deps on `@novaflow/shared-kernel`
  (envelope + error codes) and `@novaflow/database` (pg pool type for the adapter), Vitest as a dev dep,
  mirroring `packages/novaql/package.json`.
- [ ] T002 [P] [Setup] Add strict TS config at `packages/search/tsconfig.json` extending the repo base
  config (mirror `packages/novaql/tsconfig.json`), `rootDir` → `src`, `composite`/project refs consistent
  with the other domain packages.
- [ ] T003 [P] [Setup] Register `@novaflow/search` as a workspace dependency where it will be consumed:
  add it to `apps/sync-server/package.json` and `apps/web/package.json` (and any Turborepo pipeline
  references in `turbo.json` if a package-list is enumerated there) so `pnpm install` links it.
- [ ] T004 [Setup] Create the public barrel at `packages/search/src/index.ts` (initially empty re-exports;
  filled in as port/adapters land) so consumers import from `@novaflow/search`, never a deep path.

**Checkpoint**: Empty `@novaflow/search` package builds and is resolvable from sync-server and web.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Define the `SearchPort` contract, the term-normalization rules, and the Postgres search index.
These are the shared spine every user story depends on. NO user story may begin until this phase completes.

**⚠️ CRITICAL**: The port type and normalization are imported by every adapter, the route, and the web
surfaces; the migration is required before the Postgres adapter can be tested.

- [ ] T005 [Foundational] Define the port and transport types in `packages/search/src/port.ts`:
  `SearchPort` interface (`search(query: SearchQuery): Promise<SearchResult>`), `SearchQuery`
  (`{ workspaceId, term, limit, offset }`), `SearchHit` (`{ id, type, title, rank }`), `SearchResult`
  (`{ hits, total, limit, offset }`), and the search-specific machine-readable error codes (e.g.
  `SEARCH_TERM_TOO_LONG`) re-using `@novaflow/shared-kernel` error primitives. The interface MUST carry no
  infrastructure dependency (Principle X).
- [ ] T006 [P] [Foundational] Implement term normalization in `packages/search/src/normalize.ts`:
  trim/collapse whitespace, define empty/whitespace-only → empty-result short-circuit signal, enforce the
  max-length bound (return the typed `SEARCH_TERM_TOO_LONG` code, never throw a 500), define case-folding
  and accent-folding behavior, and treat FTS-special characters (`& | : ' " ( )`) as LITERAL user text so
  they can never act as query operators or inject (FR-010, FR-011, FR-013, FR-014).
- [ ] T007 [P] [Foundational] Unit-test normalization in `packages/search/src/normalize.unit.test.ts`:
  empty/whitespace → empty signal; oversized term → typed `SEARCH_TERM_TOO_LONG` (not an exception);
  `&`, `|`, `:`, quotes stay literal; case- and accent-equivalent inputs normalize to the same key
  (covers FR-010/011/013/014, SC-006).
- [ ] T008 [Foundational] Add the Postgres search migration by appending to
  `packages/database/src/migrations.ts` a new `0004_node_title_search` entry (after `0003_idempotency`):
  a maintained `tsvector` derived from `properties->>'title'` on `nodes` (generated column or trigger-kept,
  per plan), plus a GIN index over it, scoped-friendly for `workspace_id` + `deleted IS NULL` filtering,
  alongside the existing `nodes_properties_gin` / `nodes_live_idx` indexes. Index MUST stay consistent
  across create/update/soft-delete (FR-024).
- [ ] T009 [Foundational] Extend the schema integration test at
  `packages/database/src/schema.integration.test.ts` to assert the `0004_node_title_search` migration
  applies cleanly, the title `tsvector` column/expression exists, and the GIN index is present (skips
  cleanly when `TEST_DATABASE_URL` is unset).

**Checkpoint**: Port contract + normalization + search index exist. User stories can now start.

---

## Phase 3: User Story 3 - SearchPort with a swappable Postgres full-text adapter (Priority: P1) 🎯 MVP foundation

**Goal**: Two adapters (in-memory + Postgres `tsvector`+GIN) that satisfy one `SearchPort` contract, with
the contract test, the named workspace-and-read isolation invariant, and the port-isolation invariant.

**Independent Test**: Run the shared contract suite against both adapters; both pass identically (ranking,
workspace scoping, soft-delete exclusion). The isolation invariant proves a workspace-A search never
returns a workspace-B / unauthorized / soft-deleted node. The port-isolation invariant proves no
concrete-adapter import leaks into routes / NovaQL / client.

> **NOTE: Write the contract + invariant tests FIRST and ensure they FAIL before the adapters exist.**

### Tests for User Story 3

- [ ] T010 [P] [US3] Author the shared `SearchPort` contract suite in
  `packages/search/src/search-port.contract.unit.test.ts` as a reusable function `runSearchPortContract(makeAdapter)`
  asserting: ranked hits, workspace scoping, soft-delete exclusion, empty result on no-match, empty-success
  on empty/whitespace term, typed error on oversized term, identical observable behavior. Invoke it against
  the in-memory adapter here (FR-001, FR-003, SC-005).
- [ ] T011 [P] [US3] Write the NAMED safety-invariant test
  `packages/search/src/search-isolation.invariant.test.ts` — **search workspace-and-read isolation**:
  given a corpus spanning workspace A and B and a principal authorized only for a subset, a workspace-A
  search NEVER returns a B node, NEVER returns a node the principal cannot read, NEVER returns a
  soft-deleted node. Run it against BOTH adapters (in-memory always; Postgres when `TEST_DATABASE_URL` is
  set) so the property holds regardless of runtime (FR-006/007/008, SC-003/004).
- [ ] T012 [P] [US3] Write the structural invariant
  `packages/search/src/port-isolation.invariant.test.ts` — **port isolation**: statically scan
  `apps/sync-server/src/routes.ts`, `packages/novaql/src/planner.ts`, and `apps/web/src/**` and assert
  none imports `pg-adapter` / `in-memory-adapter` directly (only `@novaflow/search` port + service), so a
  diff swapping adapters cannot touch those layers (FR-004, SC-008).

### Implementation for User Story 3

- [ ] T013 [P] [US3] Implement the in-memory adapter in `packages/search/src/in-memory-adapter.ts`:
  `InMemorySearchAdapter implements SearchPort`, holding seeded nodes, applying normalization, ranking by
  match strength (exact > prefix > word > weaker), filtering by `workspaceId` + read-set + `deleted IS NULL`,
  honoring limit/offset (page past last → empty). Used by the contract + isolation tests (FR-001/003).
- [ ] T014 [US3] Implement the Postgres adapter in `packages/search/src/pg-adapter.ts`:
  `PgSearchAdapter implements SearchPort` over the raw `pg` pool, querying the `0004` title `tsvector` with
  a GIN-backed match, `ts_rank` ordering, parameterized literal term (no operator injection), `WHERE
  workspace_id = $1 AND deleted IS NULL`, `LIMIT/OFFSET`, returning `{ id, type, properties->>'title' }`
  as `SearchHit`s (FR-002, FR-009, FR-010, FR-024).
- [ ] T015 [US3] Implement the application service in `packages/search/src/search-service.ts`:
  `SearchService` taking a `SearchPort` in its constructor, running normalization once, short-circuiting
  empty terms to an empty success result, mapping oversized terms to the typed error code, and accepting a
  caller read-predicate so authorization filtering is enforced at the service boundary regardless of
  adapter (FR-008, FR-013/014).
- [ ] T016 [US3] Add the Postgres adapter integration test
  `packages/search/src/pg-adapter.integration.test.ts`: seed nodes via the test DB, assert ranking order,
  workspace scoping, soft-delete exclusion, and special-character literal handling against real Postgres
  (skips cleanly when `TEST_DATABASE_URL` is unset) (FR-002/009/010, SC-002 sanity).
- [ ] T017 [US3] Run the shared contract suite (T010) against the Postgres adapter inside
  `packages/search/src/pg-adapter.integration.test.ts` so both adapters provably pass the identical
  contract (SC-005).
- [ ] T018 [US3] Wire the public exports in `packages/search/src/index.ts`: export `SearchPort`,
  `SearchQuery`/`SearchHit`/`SearchResult`, error codes, `SearchService`, `PgSearchAdapter`,
  `InMemorySearchAdapter`, and `normalize` so consumers depend only on `@novaflow/search`.

**Checkpoint**: The swappable search domain is complete and both invariants pass. US1 can now expose it.

---

## Phase 4: User Story 1 - Find a node by typing part of its title (Priority: P1) 🎯 MVP

**Goal**: A `/v1` endpoint that finds nodes by a title fragment in the caller's workspace and returns
`{ id, type, title }` summaries usable to open the inspector with no UUID.

**Independent Test**: Seed "Quarterly Roadmap", "Roadmap Review", "Budget"; `GET /v1/search?term=roadmap`
returns both roadmap nodes (not budget), each with id/type/title; soft-deleted and cross-workspace nodes
are absent; bad input returns a typed error, never a 500.

> **NOTE: Write the route integration test FIRST and ensure it FAILS before the handler exists.**

### Tests for User Story 1

- [ ] T019 [P] [US1] Write the endpoint integration test
  `apps/sync-server/src/routes.search.integration.test.ts`: `GET /v1/search` returns the `{ data, meta }`
  envelope; term matches by case-insensitive fragment; results scoped to the caller's workspace
  (cross-workspace node absent); soft-deleted node absent; empty/whitespace term → empty-success;
  oversized term → typed error code, NOT a 500; page past last → empty page (FR-005/006/007/012/013/014/015,
  SC-001/006).

### Implementation for User Story 1

- [ ] T020 [US1] Mount `GET /v1/search` in `apps/sync-server/src/routes.ts`: instantiate
  `new SearchService(new PgSearchAdapter(pool))` alongside the existing `GraphService` / `NovaqlExecutor`
  wiring; resolve `requirePrincipal(req)` for `workspaceId`; assert a read capability via the existing
  `PolicyService` (`policyPrincipal`) and pass the read-predicate to the service; validate `term`/`limit`/
  `offset` query params with boundary validation; return summaries via the `@novaflow/shared-kernel`
  envelope and map errors to machine-readable codes — never a 500 (FR-005/008/012/015).
- [ ] T021 [US1] Reference the route handler ONLY via the `@novaflow/search` port + service in
  `apps/sync-server/src/routes.ts` (no concrete-adapter import beyond the single composition-root
  instantiation), keeping the port-isolation invariant (T012) green (FR-004).

**Checkpoint**: The discovery dead-end is closed at the API — a title fragment yields openable node ids.

---

## Phase 5: User Story 2 - Search box in the web client (Priority: P1)

**Goal**: An always-available free-text search box that issues live searches via `@novaflow/api-client`,
renders ranked results, navigates to a node on click, clears on empty, purges on workspace switch, and
never blank-screens on error.

**Independent Test**: In the running web client, type "budget", see live results, click one, the inspector
opens by id; clear the box → results clear; force an API error → inline banner, no blank screen; switch
workspace → no stale results.

> **NOTE: Write the client + hook unit tests FIRST and ensure they FAIL before the components exist.**

### Tests for User Story 2

- [ ] T022 [P] [US2] Extend `packages/api-client/src/client.unit.test.ts` to cover the new `search()`
  method: correct `GET /v1/search` path + query encoding (term/limit/offset URL-encoded), `.data`
  unwrapping, and `{ error: { code } }` → typed error mapping (FR-015, Principle IX).
- [ ] T023 [P] [US2] Write `apps/web/src/hooks/use-search.unit.test.ts`: debounced query, empty-term
  short-circuit (no request), results cleared when term emptied, workspace-key change purges prior results,
  error response yields an error state (FR-017/019/020).
- [ ] T024 [P] [US2] Write `apps/web/src/components/search-box.unit.test.tsx`: typing populates ranked
  results without reload, click navigates to the node's view by id, clearing clears results, an API error
  renders an inline banner (never blank) (FR-017/018/019/020, SC-007).

### Implementation for User Story 2

- [ ] T025 [P] [US2] Add the shared search transport types `SearchHit` / `SearchResult` to
  `packages/api-client/src/types.ts` (mirroring the port transport shape) (FR-015).
- [ ] T026 [US2] Add `NovaFlowClient.search(term, opts)` to `packages/api-client/src/client.ts` calling
  `GET /v1/search`, unwrapping `.data`, mapping error codes to typed errors — shared logic lives here, not
  in React (Principle X, FR-015).
- [ ] T027 [US2] Implement the workspace-keyed TanStack Query hook `apps/web/src/hooks/use-search.ts`
  over `api-client.search`: debounce input, short-circuit empty terms, key the query by active workspace
  from `apps/web/src/store/session.ts` so a workspace switch purges results, surface an error state
  (FR-017/019/020).
- [ ] T028 [US2] Implement the search box surface `apps/web/src/components/search-box.tsx`: free-text
  input, live ranked result list, click → navigate to the node by id (reusing the existing
  `apps/web/src/components/node-inspector.tsx` open-by-id path, no manual UUID), clear-on-empty, and an
  inline error/empty state that never blank-screens (FR-017/018/019/020).
- [ ] T029 [US2] Mount the search box in `apps/web/src/components/app-shell.tsx` so it is always
  available, wiring selection to navigate to `node-inspector` by the hit's id and confirming
  `apps/web/src/store/session.ts` workspace switches purge displayed results (FR-018/019).

**Checkpoint**: A user can go keypress → result → open node in the web client without knowing a UUID.

---

## Phase 6: User Story 4 - Command palette for global navigation (Priority: P2)

**Goal**: A keyboard-shortcut palette overlay drawing from the SAME search service, with arrow navigation,
Enter-to-navigate, Escape-to-close-and-restore-focus, and an explicit empty state.

**Independent Test**: With the search live, open the palette by shortcut (input focused), type "road", see
ranked nodes update, arrow + Enter navigates, Escape closes and restores focus, no-match shows an explicit
empty state.

> **NOTE: Write the palette unit test FIRST and ensure it FAILS before the component exists.**

### Tests for User Story 4

- [ ] T030 [P] [US4] Write `apps/web/src/components/command-palette.unit.test.tsx`: shortcut opens overlay
  with input focused; typing yields ranked results from the active workspace; arrow keys move selection and
  Enter navigates to the highlighted node; Escape closes and restores prior focus; no-match shows an
  explicit empty state, not a blank list (FR-021/022/023, SC-007).

### Implementation for User Story 4

- [ ] T031 [US4] Implement `apps/web/src/components/command-palette.tsx`: overlay opened by a keyboard
  shortcut, reusing the SAME `apps/web/src/hooks/use-search.ts` hook (consistent ranking/scoping with the
  search box, FR-023), keyboard list navigation + Enter-to-navigate by hit id, Escape close with focus
  restore, explicit empty state (FR-021/022).
- [ ] T032 [US4] Register the palette shortcut and mount the overlay in
  `apps/web/src/components/app-shell.tsx`, wiring Enter-selection to navigate to `node-inspector` by id and
  Escape to restore the prior focus target (FR-021/022).

**Checkpoint**: Keyboard-first global discovery works on top of the shared search service.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Cross-story hardening, performance validation, and gate verification.

- [ ] T033 [P] [Polish] Add a NovaQL substring-path regression test in
  `packages/novaql/src/planner.unit.test.ts` (or extend the nearest existing planner test) asserting
  `type(filter:{title:{contains:"..."}})` still plans `ILIKE '%...%'` (planner.ts:60-63) and is NOT broken
  by the new search path (FR-016).
- [ ] T034 [P] [Polish] Add a performance sanity assertion in
  `packages/search/src/pg-adapter.integration.test.ts` (or a sibling `*.integration.test.ts`) seeding a
  large live-node corpus and asserting the first page returns within the 300 ms service-boundary budget
  (SC-002); skips cleanly without `TEST_DATABASE_URL`.
- [ ] T035 [P] [Polish] Update `specs/044-search-discovery/quickstart.md` with the exact `GET /v1/search`
  curl example, the search-box / command-palette key interactions, and the `TEST_DATABASE_URL` note for
  the DB-backed tests.
- [ ] T036 [Polish] Run the full gate — `pnpm turbo run typecheck lint build` plus the Vitest `unit`,
  `integration`, and `invariants` projects — and confirm both named invariants
  (`search-isolation.invariant.test.ts`, `port-isolation.invariant.test.ts`) are green.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS all user stories (port type, normalization, and the
  search migration are imported/required everywhere).
- **User Story 3 (Phase 3)**: Depends on Foundational. Builds the search domain; US1 depends on it.
- **User Story 1 (Phase 4)**: Depends on US3 (needs `SearchService` + `PgSearchAdapter`).
- **User Story 2 (Phase 5)**: Depends on US1 (the web box calls `GET /v1/search`).
- **User Story 4 (Phase 6)**: Depends on US2 (reuses the `use-search.ts` hook and `app-shell` wiring).
- **Polish (Phase 7)**: Depends on all desired user stories being complete.

### User Story Dependencies

- **US3 (P1, port/adapters)**: Foundational only. The architecture spine — first to ship.
- **US1 (P1, endpoint)**: Requires US3's service/adapter. Closes the discovery dead-end at the API.
- **US2 (P1, web box)**: Requires US1's endpoint and the `@novaflow/api-client` method.
- **US4 (P2, palette)**: Requires US2's hook; reuses the same search service for consistency (FR-023).

### Within Each User Story

- Tests are written FIRST and must FAIL before implementation (constitution: invariant-first).
- Port/types before adapters; adapters before the service; service before the route; route before the
  web client; the search box before the palette.
- Each story is independently testable at its checkpoint before moving to the next priority.

### Parallel Opportunities

- **Setup**: T002 and T003 are [P] (different files); T001 precedes them; T004 follows.
- **Foundational**: T006 and T007 are [P] with each other; both depend on T005. T008 → T009 are sequential
  (test follows migration) and run in parallel with the normalization tasks (different packages).
- **US3 tests**: T010, T011, T012 are all [P] (different files) and are authored before implementation.
  T013 (in-memory) is [P] with the Postgres-side tasks until they converge at the contract run (T017).
- **US2 tests**: T022, T023, T024 are all [P]; T025 is [P] with them. Implementation T026→T027→T028→T029
  is sequential (client → hook → box → shell).
- **US4**: T030 (test) precedes T031→T032 (sequential).
- **Polish**: T033, T034, T035 are all [P]; T036 (the gate) runs last after everything is merged.
- **Cross-story**: Because US1→US2→US4 form a dependency chain through the endpoint and hook, they are
  primarily sequential; US3 is the only story that can be fully built before any other UI/route work, and
  its in-memory adapter (T013) plus invariants (T010–T012) can proceed in parallel with the Foundational
  migration tasks once the port (T005) exists.

---

## Named Safety Invariants (constitution gate)

1. **Search workspace-and-read isolation** — `packages/search/src/search-isolation.invariant.test.ts`
   (T011): a search in workspace A with a given principal never returns a workspace-B node, never a node
   the principal cannot read, never a soft-deleted node — proven against both adapters (FR-006/007/008,
   SC-003/004).
2. **Port isolation** — `packages/search/src/port-isolation.invariant.test.ts` (T012): no concrete search
   adapter import leaks into `routes.ts`, `planner.ts`, or `apps/web/src/**`, so adapters are genuinely
   swappable without touching routes/NovaQL/client (Principle X, FR-004, SC-008).

---

## Notes

- [P] tasks = different files, no dependencies.
- [Story] label maps each task to its user story (US1–US4) or phase for traceability.
- DB-backed tests (`*.integration.test.ts`) skip cleanly when `TEST_DATABASE_URL` is unset.
- No `.sql` files: the search index ships as a new inline-SQL entry (`0004_node_title_search`) in
  `packages/database/src/migrations.ts`, consistent with the hand-written runner.
- NovaQL's `contains`→`ILIKE` planner path (planner.ts:60-63) is left unchanged; the indexed search
  service is the primary discovery path (FR-016).
- Commit after each task or logical group; stop at any checkpoint to validate the story independently.
