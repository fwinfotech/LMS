# Tasks: Web Surfaces — Node CRUD, NovaQL Console, Time-Travel, Conflict Cards

**Feature Branch**: `024-web-surfaces`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20). The feature is BUILT and merged (commit `22274a6`); every
task below is complete and checked.

**Input**: Design documents from `/specs/024-web-surfaces/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus component
coverage (Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is
**NEVER-500-UI** — `ErrorBanner` renders ANY thrown value and `ErrorBoundary` catches render throws, so
the app never blank-screens (constitution Principle IX, the frontend NEVER-500 rule). Component tests
run jsdom via a per-file `// @vitest-environment jsdom` pragma; `globals: true` enables
`@testing-library/react` auto-cleanup between renders.

**Organization**: Tasks are grouped by user story so each surface can be implemented, tested, and shipped
independently. US1 (node CRUD) is the headline MVP; US2 (NovaQL console), US3 (time-travel), and US4
(conflict cards) layer on top. The cross-cutting NEVER-500-UI boundary + nav are shared foundation.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the SPA from 023-web-foundation builds green and the api-client endpoints these
surfaces consume already exist before extending the app. No new package, no migration, no new client
method, no new server route is introduced by this feature.

- [x] T001 Verify the baseline gate is green before changes: `pnpm turbo run typecheck lint build` plus
  the Vitest `unit` + `integration` + `invariants` projects at repo root, confirming `apps/web` and
  `packages/api-client` are passing (023-web-foundation merged).
- [x] T002 [P] Confirm the api-client reuse surfaces exist and read their signatures (no edits): in
  `packages/api-client/src/client.ts` — `NovaFlowClient.createNode`/`getNode`/`updateNode`/`deleteNode`/
  `impact`/`query`/`history`/`restore`; in `packages/api-client/src/errors.ts` — `ApiError` (with the
  `position` getter), `isApiError`, `networkError`; and the exported
  `GraphNode`/`ImpactResult`/`QueryResult`/`CreateNodeInput`/`Properties`/`HistoryEntry`/`Transport`
  types from `packages/api-client/src/index.ts`.
- [x] T003 [P] Confirm the web runtime reuse surfaces (no edits): `useClient`/`useSession`/
  `RuntimeProvider` in `apps/web/src/lib/runtime-context.tsx`, `createRuntime`/`Runtime` in
  `apps/web/src/lib/runtime.ts`, the existing `ErrorBanner`/`Loading`/`Empty` in
  `apps/web/src/components/status.tsx`, and the `theme`/`button`/`input`/`card` styles in
  `apps/web/src/theme.ts`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Stand up the cross-cutting NEVER-500-UI boundary, the test harness, and the test-config
change that ALL four surfaces and their tests depend on. No user-story surface is wired into the app
until the boundary and the nav exist and the test infra runs cleanly.

**⚠️ CRITICAL**: The component/invariant tests need `globals: true` (for auto-cleanup) and a shared fake
runtime/transport harness; the surfaces are only reachable once routed under the `ErrorBoundary`.

- [x] T004 Add the UI half of NEVER-500-UI: create `apps/web/src/components/error-boundary.tsx` — an
  `ErrorBoundary` class component using `static getDerivedStateFromError` to capture any render-time
  throw and render `ErrorBanner` (or a supplied `fallback`) instead of a white screen; `componentDidCatch`
  is a silent telemetry hook point. (FR-018; Principle IX.)
- [x] T005 [P] Enable `@testing-library/react` auto-cleanup between renders: set `globals: true` in the
  base project config in `vitest.config.ts` (jsdom files set their environment per-file via the
  `// @vitest-environment jsdom` pragma).
- [x] T006 [P] Extend the existing shared test harness `apps/web/src/test-runtime.ts` (created in 023)
  with the helpers these suites need: the `routeTransport(handler)` fake `Transport`, the
  `runtimeWith(transport)` signed-in `Runtime` (via `createRuntime` + `sessionStore.signIn({ workspaceId:
  'ws-1', ... })`), and the `data`/`apiErr` response builders (`HttpResponseLike`). The pre-existing
  `nodesTransport(nodes)` / `testRuntime(nodes)` / `tnode` helpers (from 023) are reused unchanged.

**Checkpoint**: The error boundary, the test config, and the fake-runtime harness exist; surfaces and
their tests can be built.

---

## Phase 3: User Story 1 - Create, inspect, edit, and delete a node (Priority: P1) 🎯 MVP

**Goal**: A `NodeInspector` Inspect screen that creates a node of a chosen type, loads any node by id,
edits its `properties` as pretty-printed JSON (with an inline invalid-JSON guard), saves, deletes, and
renders its impact counts — all over the existing client paths, with a banner on a missing node.

**Independent Test**: Create a `Task` with a title, confirm its id loads; load it, see its type/id and
editable properties JSON and its impact counts; edit to malformed JSON and confirm the inline message
blocks the save; edit to valid JSON and save; delete and confirm the field clears.

### Tests for User Story 1

- [x] T007 [P] [US1] Add `apps/web/src/components/node-inspector.unit.test.tsx` (jsdom): loads a node by
  id and shows its type, properties (`Inspect me`), and impact (`downstream 1`); shows an error banner
  for a missing node — no crash (FR-008); flags invalid JSON on save instead of crashing (FR-005). Uses
  `routeTransport`/`runtimeWith`/`data`/`apiErr` from `test-runtime.ts`.

### Implementation for User Story 1

- [x] T008 [US1] Create `apps/web/src/hooks/use-node.ts`: TanStack Query wrappers over the existing
  client — `useNode(id)` (`['node', ws, id]`, enabled when `ws !== null && id !== ''`), `useImpact(id)`
  (`['impact', ws, id]`), `useCreateNode`, `useUpdateNode` (invalidates `['node', ws, id]` + `['nodes']`),
  `useDeleteNode` — with `ws` from `useSession(s => s.auth?.workspaceId)`. (FR-001..FR-007, FR-021;
  Principles II, X.)
- [x] T009 [US1] Create `apps/web/src/components/node-inspector.tsx`: `NodeInspector` (type select +
  title input + Create via `useCreateNode`, loading the new node's id on success, FR-001/FR-002) and
  `NodePanel` (loads via `useNode`, renders type/id + `properties` as pretty JSON in a textarea, Save via
  `useUpdateNode` after `JSON.parse` with an inline "Invalid JSON — fix before saving" guard that sends
  no request on failure (FR-005), Delete via `useDeleteNode` clearing the field (FR-006), and impact
  upstream/downstream/cycles counts via `useImpact` (FR-007)); renders `ErrorBanner` on a failed load
  (FR-008). Reuses `theme`/`button`/`input` and `status.tsx`.
- [x] T010 [US1] Run the US1 suite (T007) green; confirm the gate stays green.

**Checkpoint**: A member can create / inspect / edit / delete a node and see its impact from the web app
— the MVP interactive surface, with the invalid-JSON and not-found error paths never crashing.

---

## Phase 4: User Story 2 - Run a NovaQL query from a console (Priority: P1)

**Goal**: A `QueryConsole` that runs `client.query(text)` and renders node results (type + title/id with
a count) or aggregate rows, and renders a `PARSE_ERROR`'s line/column inline (never a thrown error,
never a blank screen).

**Independent Test**: Run a valid query and see node results; run an aggregate and see group/count rows;
run a malformed query and see the `PARSE_ERROR` with `line N` / `column N` inline in the alert region.

### Tests for User Story 2

- [x] T011 [P] [US2] Add `apps/web/src/components/query-console.unit.test.tsx` (jsdom): renders node
  results (FR-009); renders a `PARSE_ERROR` inline with line and column — never a crash (FR-010); renders
  aggregate rows (FR-009). Uses `routeTransport`/`runtimeWith`/`data`/`apiErr`/`tnode`.

### Implementation for User Story 2

- [x] T012 [US2] Create `apps/web/src/components/query-console.tsx`: a query textarea + a Run control
  (disabled while running, FR-011) calling `client.query(text)` from `useClient`; a local `QueryError`
  that pulls `position`/`code` via `isApiError` and renders `code` + `line N, column N` + message in a
  `role="alert"` region (FR-010), falling back to a readable message for any non-position error (FR-011);
  and a `QueryResultView` rendering the `aggregate` group/count table or the `nodes` list with a count
  (FR-009). Reuses `theme`/`button`/`input`. (Principle IX.)
- [x] T013 [US2] Run the US2 suite (T011) green; confirm the gate stays green.

**Checkpoint**: A member can run NovaQL from the browser; a malformed query renders its parse position
inline — the cleanest demonstration of NEVER-500-UI.

---

## Phase 5: User Story 3 - Time-travel: view history and restore a version (Priority: P2)

**Goal**: A `TimeTravel` surface that loads `client.history(docId)` (version / lamport / client / created
log) and restores a version via `client.restore(docId, version, 'web-restore')` (a non-destructive
append), invalidating the history query on success so the intact history is re-read.

**Independent Test**: Enter a doc id, Load history, see the version rows; Restore a version and confirm
the history refetches; a doc with no history shows the explicit empty state; a failed load shows a banner.

### Implementation for User Story 3

- [x] T014 [US3] Create `apps/web/src/components/time-travel.tsx`: a doc-id input + a Load history button
  (disabled until an id is entered, FR-014); a `useQuery` keyed `['history', ws, loaded]` (enabled when
  loaded) calling `client.history` (FR-012); a `useMutation` calling
  `client.restore(loaded, version, 'web-restore')` that invalidates the history query on success so the
  non-destructive restore is reflected (FR-013); a version / lamport / client / created table with a
  per-row Restore button; `Loading`, `Empty` ("No history for this document.", FR-014), and `ErrorBanner`
  states reused from `status.tsx`. (Principle V; temporal restore is append-only.)
- [x] T015 [US3] Manually verify (smoke) the history load + non-destructive restore against a live
  sync-server document, and confirm the empty/error states render. (No dedicated unit test ships for this
  surface; the temporal append-only property is guarded by the backend 011-temporal invariant suite.)

**Checkpoint**: A member can load a document's version history and restore a version from the web app,
with the restore non-destructive and the empty/error paths never blank-screening.

---

## Phase 6: User Story 4 - Conflict cards and an honest conflict inbox (Priority: P3)

**Goal**: A presentational `ConflictCard` (local types mirroring `@novaflow/conflicts`) that renders a
field's competing candidates and resolves one via an `onResolve` callback, plus a `ConflictInbox` route
that shows an honest deferred/empty state because the live inbox needs a backend endpoint not yet wired.

**Independent Test**: Render an open card and confirm the field and both values render; click "Keep this"
and confirm `onResolve('theirs', candidate)`; render a resolved card and confirm no resolve buttons and a
"resolved" marker; open the Conflicts route and confirm the honest deferred empty state.

### Tests for User Story 4

- [x] T016 [P] [US4] Add `apps/web/src/components/conflict-card.unit.test.tsx` (jsdom): renders the field
  and competing values (FR-015); calls `onResolve` with the chosen choice/candidate when "Keep this" is
  clicked (FR-015); a resolved card shows no resolve buttons and a "resolved" marker (FR-016).

### Implementation for User Story 4

- [x] T017 [US4] Create `apps/web/src/components/conflict-card.tsx`: the LOCAL presentational types
  (`ConflictCandidate`, `ConflictCardData`, `ResolveChoice`) mirroring `@novaflow/conflicts` so the
  pg-backed conflicts package stays out of the browser bundle (Principle X); the `ConflictCard` rendering
  the field + node + owner + candidate values with per-candidate "Keep this" actions that call `onResolve`
  (first candidate → `mine`, else `theirs`) and hiding actions + showing "resolved" when resolved
  (FR-015, FR-016); and `ConflictInbox`, the route showing an HONEST deferred empty state via `Empty`
  (FR-017). (Principle IV — mirrors the single-Conflict-Card model; no ops invented.)
- [x] T018 [US4] Run the US4 suite (T016) green; confirm the gate stays green.

**Checkpoint**: The Conflict Card resolves a chosen candidate in isolation and is fully tested; the
Conflicts route states the live-inbox deferral honestly rather than faking a feed.

---

## Phase 7: Cross-Cutting — NEVER-500-UI invariant, routing, nav

**Purpose**: Prove the named safety invariant, wire all four surfaces into the app behind the error
boundary, and add the navigation entries.

- [x] T019 **NAMED SAFETY INVARIANT** — "NEVER-500-UI": add
  `apps/web/src/components/error-boundary.invariant.test.tsx` ("INVARIANT NEVER-500-UI"): assert
  `ErrorBanner` renders a `PARSE_ERROR` (with position), a `NOT_FOUND`, a `networkError`, a raw `Error`,
  and a bare string without throwing (each into a `role="alert"`); assert `ErrorBoundary` catches a
  render-time throw and shows the fallback (not a blank screen); and assert `ErrorBoundary` renders
  healthy children normally. (FR-018, FR-019, SC-005; Principle IX.)
- [x] T020 Wire the surfaces into the app in `apps/web/src/components/app-shell.tsx`: import
  `NodeInspector`, `QueryConsole`, `TimeTravel`, `ConflictInbox`, and `ErrorBoundary`; wrap the entire
  `<Routes>` block in `<ErrorBoundary>` (FR-018); add routes `/inspect`, `/query`, `/history`,
  `/conflicts`; and add the four `NAV` entries `Inspect` / `Query` / `History` / `Conflicts` (FR-020).
- [x] T021 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects, confirming the 9 component tests and 7 NEVER-500-UI invariant
  assertions pass and the whole gate stays green.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — confirms the 023 baseline and the reused api-client surfaces.
- **Foundational (Phase 2)**: Depends on Setup. T004 (`ErrorBoundary`), T005 (`globals: true`), and T006
  (`test-runtime.ts`) BLOCK the surface tests and the route wiring.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (needs the test harness; rendered behind
  the boundary at T020). `use-node.ts` (T008) before `node-inspector.tsx` (T009).
- **User Story 2 (Phase 4, P1)**: Depends on Foundational; independent of US1's files.
- **User Story 3 (Phase 5, P2)**: Depends on Foundational; independent of US1/US2 files.
- **User Story 4 (Phase 6, P3)**: Depends on Foundational; independent of US1/US2/US3 files.
- **Cross-cutting (Phase 7)**: T019 (invariant) depends on T004 + the existing `status.tsx` `ErrorBanner`;
  T020 (routing/nav) depends on all four surface components existing; T021 is the final gate.

### Within Each User Story

- Tests are authored alongside their component (the as-built suites: T007, T011, T016).
- US1: hook (T008) before component (T009).
- Each surface is independently completable and testable; stop at any checkpoint to validate.

### Parallel Opportunities

- **Setup**: T002 and T003 run in parallel ([P]).
- **Foundational**: T005 (`vitest.config.ts`) and T006 (`test-runtime.ts`) touch different files from
  T004 (`error-boundary.tsx`) — run in parallel.
- **Surface tests**: T007, T011, and T016 each touch a different test file — run in parallel ([P]).
- **Cross-story**: with the foundation done, US1, US2, US3, and US4 are fully independent (no shared
  source file) and can be built in parallel; only T020 (the single `app-shell.tsx` edit) and T021 (the
  full gate) serialize at the end.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: a member can create / inspect / edit / delete a node and see its impact, with
   invalid-JSON and not-found paths never crashing.
3. Ship — the SPA is now interactive over the node CRUD path.

### Incremental Delivery

1. Setup + Foundational → boundary, harness, config ready.
2. US1 → node CRUD (MVP).
3. US2 → NovaQL console (parse errors inline).
4. US3 → time-travel (history + non-destructive restore).
5. US4 → conflict cards (resolve in isolation + honest deferred inbox).
6. Phase 7 → prove NEVER-500-UI, wire routes + nav, run the full gate.

### Named Safety Invariant

**NEVER-500-UI** — `ErrorBanner` renders ANY thrown value (ApiError with/without position, raw Error,
unknown) and `ErrorBoundary` catches render-time throws, so the app never blank-screens. Proven by
**`apps/web/src/components/error-boundary.invariant.test.tsx`** (T019), 7 assertions. (Constitution
Principle IX — the frontend NEVER-500 rule.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its surface for traceability.
- This feature creates NO new package, NO migration, NO new server route, and NO new client method — it
  consumes the existing `@novaflow/api-client` endpoints; the only shared-logic addition is
  `hooks/use-node.ts`.
- Two scopes are honestly deferred (not faked): historical document *content* (needs the CRDT editor) and
  the live conflict inbox (needs a backend conflict-inbox endpoint). Both show an explicit UI empty/
  deferred state.
- All boxes are checked: the feature is built and merged on `main` (commit `22274a6`); the full gate was
  green at merge (per the commit: 51 tasks, 148 unit/integration, 74 invariants).
