# Tasks: Views — Filters, Saved Views & Un-hardcoded Collections

**Input**: Design documents from `/specs/045-views-filters-saved/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

**Tests**: REQUIRED. The NovaFlow constitution mandates at least one named safety-invariant test per feature plus unit/integration coverage. Vitest projects: `unit` / `integration` / `invariants`. DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset.

**Organization**: Tasks are grouped by user story (US1–US4) to enable independent implementation and testing of each story.

## Named Safety Invariants (the trust spine this epic proves)

1. **Share-leak-proofing** (`INV-SHARE-LEAK`): a shared view's visible node set is always a subset of the sharer's readable set — computed via `ShareScope.forShare`; never exposes a node the sharer cannot read, never crosses a workspace boundary (FR-024, FR-025, SC-005).
2. **Selection-prune** (`INV-SELECTION-PRUNE`): the `SelectionModel` never references a node absent from the current result set; every selection op returns a new immutable value (FR-021, FR-022, SC-006).
3. **Layout-independent filter** (`INV-FILTER-LAYOUT`): the same filter state produces a byte-identical result-id set across all four layouts (FR-007, SC-002).
4. **Idempotent saved-view write** (`INV-VIEW-IDEMPOTENT`): a retried Save produces exactly one `View` node (FR-018, SC-008).
5. **Bounded result set** (`INV-QUERY-BOUNDED`): every view query is bounded by an explicit or default `LIMIT` — no view can pull an unbounded set (FR-011).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4) — or none for Setup/Foundational/Polish
- Exact NovaFlow file paths are included in every task

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Land the additive storage primitive and the shared serialization/types that every story builds on.

- [ ] T001 Append an additive migration to `packages/database/src/migrations.ts`: create a durable `view_shares` token table (`id`, `view_id`, `workspace_id`, `token`, `created_by`, `revoked_at`, `created_at`) for read-only link shares, and add a unique index on `edges` for `(workspace_id, source_id, target_id, type)` so a `shared_with` edge carries a natural key `(view_id, recipient)`. No destructive change; bump the migration list only.
- [ ] T002 [P] Extend `packages/api-client/src/types.ts` with `SavedView`, `ShareGrant`, `RenderClause` (re-exported from novaql) and a `QueryWithFilters` input type (`collection` + `Predicate[]` + sort + limit); re-export them from `packages/api-client/src/index.ts`.
- [ ] T003 [P] Add the `view_shares` table + `shared_with` unique index assertions to `packages/database/src/schema.integration.test.ts` so the migration is verified (skips when `TEST_DATABASE_URL` unset).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Server-side read enforcement and the bounded-query guarantee that EVERY user story depends on. Closes the latent leak on `POST /v1/query` and provides the default `LIMIT` before any UI reads a collection.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T004 Extend `packages/novaql/src/planner.ts` to inject a default `LIMIT` (default page size 100) when `query.limit` is undefined, so an empty filter cannot pull an unbounded result set (FR-011). Keep `workspace_id = $1` injection as-is.
- [ ] T005 Add the bounded-result invariant `INV-QUERY-BOUNDED` to `packages/novaql/src/planner.unit.test.ts`: asserts every planned SQL carries a `LIMIT` (explicit or default) and that an explicit `limit` is never overridden.
- [ ] T006 Retrofit per-row read enforcement onto `POST /v1/query` in `apps/sync-server/src/routes.ts`: after the planner/executor returns rows, filter them through `PolicyService.canReadNode` for the request principal before enveloping — closing the latent leak for all reads (FR-028, Principle III). Reuse the principal from `apps/sync-server/src/context.ts`; do not trust client claims.
- [ ] T007 Confirm `me()`/`now()` are resolved server-side from the principal/clock in `packages/novaql/src/context.ts` and the `POST /v1/query` handler in `apps/sync-server/src/routes.ts`; add a guard rejecting `me()` when no principal is present with a machine-readable code (no 500), per the edge case.

**Checkpoint**: Query path is read-enforced and bounded — user stories can now begin.

---

## Phase 3: User Story 1 - Filter any collection across every view (Priority: P1) 🎯 MVP

**Goal**: A filter bar + collection selector above all four layouts emits NovaQL via `POST /v1/query`; views read any of the six collections (Task, Epic, Doc, Goal, Person, Team), not just `'tasks'`.

**Independent Test**: Open Table, switch collection to Epic, add `status = "open"`, confirm only open epics show; switch to Kanban with the same filter and confirm the identical result set.

### Tests for User Story 1 ⚠️

> Write these tests FIRST; ensure they FAIL before implementation.

- [ ] T008 [P] [US1] Unit test the filter model (UI-control predicates ⇄ NovaQL string, `me()`/`now()` literals, `contains` on title, the full `Operator` set) in `packages/view-blocks/src/filter-model.unit.test.ts`.
- [ ] T009 [P] [US1] Add the **layout-independent-filter invariant** `INV-FILTER-LAYOUT` to `packages/view-blocks/src/view-blocks.invariant.test.ts`: the same filter state yields a byte-identical result-id set across kanban/table/timeline/calendar (SC-002).
- [ ] T010 [P] [US1] Integration test query→render across all six collections (24 layout×collection combos) and the inline-error/empty-state paths against `TEST_DATABASE_URL` in `apps/sync-server/src/routes.integration.test.ts` (SC-001, SC-007).
- [ ] T011 [P] [US1] Unit test `<FilterBar>` (add/edit/remove predicate chips, collection selector, free-text box) in `apps/web/src/components/filter-bar.unit.test.tsx`.

### Implementation for User Story 1

- [ ] T012 [P] [US1] Create the framework-agnostic filter model in `packages/view-blocks/src/filter-model.ts`: build `Predicate[]` from UI controls → NovaQL query string (reuse `novaql` `Operator`/`Predicate`); map free-text to a `title contains` predicate; emit `me()`/`now()` call literals (resolved server-side, never client values). No parallel query engine.
- [ ] T013 [US1] Export `filter-model` and the existing `SelectionModel` from `packages/view-blocks/src/index.ts`.
- [ ] T014 [P] [US1] Extend `packages/api-client/src/client.ts` with a `query(collection, filters?)` builder that composes the filter model and calls `POST /v1/query`, unwrapping `.data` and mapping `{ error: { code } }` to typed errors (parser line/col preserved).
- [ ] T015 [US1] Edit `apps/web/src/hooks/use-nodes.ts` to accept `(collection, filters)`, build NovaQL via the filter model, keep a workspace-scoped TanStack Query key, and purge cached results on workspace switch (FR-010).
- [ ] T016 [P] [US1] Create `apps/web/src/components/filter-bar.tsx`: predicate chips + collection selector (Task/Epic/Doc/Goal/Person/Team) + free-text box — a thin shell over `filter-model`.
- [ ] T017 [US1] Create `apps/web/src/components/view-shell.tsx`: shared chrome wrapping each layout — mounts `<FilterBar>`, holds collection state, renders an inline error banner (machine-readable code + parser line/col) that retains last good results, and an explicit empty state distinct from loading/error (FR-008, FR-009).
- [ ] T018 [P] [US1] Edit `apps/web/src/components/board-view.tsx` to drop the hardcoded `'tasks'` collection and consume `collection` + `filters` from the shell.
- [ ] T019 [P] [US1] Edit `apps/web/src/components/table-view.tsx` — same un-hardcode + consume collection/filters.
- [ ] T020 [P] [US1] Edit `apps/web/src/components/timeline-view.tsx` — same.
- [ ] T021 [P] [US1] Edit `apps/web/src/components/calendar-view.tsx` — same.
- [ ] T022 [US1] Edit `apps/web/src/components/app-shell.tsx` to mount `ViewShell` around the four layouts and wire the collection selector to the active view (depends on T017–T021).
- [ ] T023 [P] [US1] Wire the same `filter-model` into the mobile shell selectors under `apps/mobile/src/selectors/` (shared logic only; full RN filter UI may land incrementally per the spec's mobile assumption).

**Checkpoint**: All four layouts render any of the six collections, filterable end-to-end via the server. MVP is shippable.

---

## Phase 4: User Story 2 - Save, name, and reopen a view (Priority: P2)

**Goal**: Persist the current collection + filter + sort + layout as a named `View` node (storing the NovaQL query and the `RenderClause`); list, reopen (full restore), rename, edit (in place), and delete owned views.

**Independent Test**: Build a filtered Kanban, save as "My open epics", reload, reopen from the list, confirm collection/filter/sort/Kanban layout restored exactly.

### Tests for User Story 2 ⚠️

- [ ] T024 [P] [US2] Unit test saved-view (de)serialization (collection + query + `RenderClause` ⇄ `View`-node properties, round-trip fidelity, unknown-renderer → `table` fallback) in `packages/view-blocks/src/saved-view.unit.test.ts`.
- [ ] T025 [P] [US2] Add the **idempotent-save invariant** `INV-VIEW-IDEMPOTENT` to `apps/sync-server/src/idempotency.invariant.test.ts`: a retried Save with the same `Idempotency-Key` produces exactly one `View` node (FR-018, SC-008).
- [ ] T026 [P] [US2] Integration test saved-view CRUD (create/list/reopen/rename/edit-in-place/delete; two same-named views remain distinct; Epic-collection view reopens as `epics(...)`) in `apps/sync-server/src/routes.integration.test.ts`.
- [ ] T027 [P] [US2] Unit test the saved-views panel (list/open/rename/delete, Save button) in `apps/web/src/components/saved-views-panel.unit.test.tsx`.

### Implementation for User Story 2

- [ ] T028 [P] [US2] Create `packages/view-blocks/src/saved-view.ts`: serialize/deserialize a Saved View ⇄ `View`-node properties (`name`, `collection`, `query`, `render`); export a stable `RenderClause` serialize/parse helper. Export from `packages/view-blocks/src/index.ts`.
- [ ] T029 [P] [US2] Extend `packages/novaql/src/ast.ts` with a stable serialize/parse helper for the `RenderClause` consumed by the `View` node (no grammar change).
- [ ] T030 [US2] Extend `packages/api-client/src/client.ts` with saved-view CRUD (`createView`/`listViews`/`getView`/`updateView`/`deleteView`) over the existing `/v1/nodes` routes, attaching an `Idempotency-Key` on create (FR-018).
- [ ] T031 [US2] Gate `View` mutation (edit/delete) on `created_by` ownership via `PolicyService.canModifyNode` for `type='View'` in `apps/sync-server/src/routes.ts` (depends on Foundational principal seam).
- [ ] T032 [P] [US2] Create `apps/web/src/components/saved-views-panel.tsx`: Save current view, list views, open (restore collection/filters/sort + drive the renderer from the stored `RenderClause`, options reapplied), rename, edit-in-place, delete.
- [ ] T033 [US2] Edit `apps/web/src/components/app-shell.tsx` to mount `SavedViewsPanel` and route an opened saved view → the renderer named in its `RenderClause` (`kanban|table|timeline|calendar`, unknown → `table` with a non-blocking notice) (FR-017, depends on T032).

**Checkpoint**: Saved views persist as graph nodes, restore exactly across reload, and are idempotent under retry. US1 + US2 both work independently.

---

## Phase 5: User Story 3 - Cross-block selection that follows the node (Priority: P2)

**Goal**: Wire the existing immutable `SelectionModel` so selecting a node in one block highlights it in every block displaying it; support toggle, multi-select, clear; prune to the current result set.

**Independent Test**: With Kanban + Table visible, click a card in Kanban → matching Table row shows selected; click again → both deselect; delete the selected node → selection becomes empty.

### Tests for User Story 3 ⚠️

- [ ] T034 [P] [US3] Add the **selection-prune invariant** `INV-SELECTION-PRUNE` to `packages/view-blocks/src/view-blocks.invariant.test.ts`: after delete/filter, the selection contains only ids still in the result set, and every op returns a new immutable model (FR-021, FR-022, SC-006).
- [ ] T035 [P] [US3] Unit test the Zustand selection slice (toggle/multi-select/clear/prune delegating to `SelectionModel`, ephemeral) in `apps/web/src/store/selection.unit.test.ts`.

### Implementation for User Story 3

- [ ] T036 [P] [US3] Create the ephemeral Zustand selection slice holding a `SelectionModel` (toggle/clear/prune; per session, never persisted) in `apps/web/src/store/selection.ts`.
- [ ] T037 [US3] Pass `selectedIds` + an `onSelect` toggle into `apps/web/src/components/board-view.tsx` and render selected cards (depends on T036).
- [ ] T038 [US3] Pass `selectedIds` + `onSelect` into `apps/web/src/components/table-view.tsx` and render selected rows (depends on T036).
- [ ] T039 [US3] Pass `selectedIds` + `onSelect` into `apps/web/src/components/timeline-view.tsx` where applicable (depends on T036).
- [ ] T040 [US3] In `apps/web/src/components/view-shell.tsx`, call `selection.prune(resultIds)` whenever the result set changes (delete/filter/collection switch), so the selection never references an absent node (FR-021, depends on T036).

**Checkpoint**: Cross-block selection reflects within one render cycle and is pruned on every result-set change. US1–US3 all work independently.

---

## Phase 6: User Story 4 - Share a view, leak-proof (Priority: P3)

**Goal**: Share a saved view with a member or via a read-only link; the recipient sees only the intersection of (query matches) and (sharer can read), workspace-isolated and recomputed on each open; revocation denies access; mutations through a share are rejected.

**Independent Test**: As A, save a view whose query matches a node A cannot read; share with B; B sees only A's readable subset, never the restricted node; a W2 principal cannot resolve a W1 share.

### Tests for User Story 4 ⚠️

- [ ] T041 [P] [US4] Add the **share-leak-proof invariant** `INV-SHARE-LEAK` to `apps/sync-server/src/authz.invariant.test.ts`: a shared view's visible set ⊆ sharer's readable set; a node the sharer cannot read is absent; a later-revoked node stops appearing on recompute (FR-024, FR-027, SC-005).
- [ ] T042 [P] [US4] Add the **cross-workspace share-denied invariant** to `apps/sync-server/src/authz.invariant.test.ts` (or extend `apps/sync-server/src/api-tenant-scope.invariant.test.ts`): a view shared in W1 is unresolvable from a W2 context across read/query/traverse (FR-025).
- [ ] T043 [P] [US4] Extend `packages/permissions/src/share-scope.invariant.test.ts` to assert `ShareScope.forShare` is recomputed against the sharer's *current* visibility (revoked node drops on next open).
- [ ] T044 [P] [US4] Integration test `GET /v1/views/:id/resolve` (member share + read-only token link, mutation-through-share rejected, revoked link denied) in `apps/sync-server/src/routes.integration.test.ts`.

### Implementation for User Story 4

- [ ] T045 [US4] Add a `shared_with` edge from the `View` node to a recipient principal, and a `view_shares` token row for read-only links, via `POST /v1/edges` / a share route in `apps/sync-server/src/routes.ts`; carry the natural key `(view_id, recipient)` with the unique constraint from T001 (idempotent share).
- [ ] T046 [US4] Implement `GET /v1/views/:id/resolve` in `apps/sync-server/src/routes.ts`: run the stored query, recompute `ShareScope.forShare(sharer, policy, matchedNodes)` on every open, enforce workspace isolation, deny revoked shares, and reject mutation attempts (read-only) — all via `{ data, meta }` codes, never a 500 (FR-024–FR-027).
- [ ] T047 [P] [US4] Extend `packages/api-client/src/client.ts` with `shareView(id, recipient)`, `createShareLink(id)`, `revokeShare(...)`, and `resolveSharedView(id|token)` returning the leak-proof result set.
- [ ] T048 [US4] Add share/open-link affordances to `apps/web/src/components/saved-views-panel.tsx` (share with member, copy read-only link, revoke) — client role drives affordances only; the server is the authority (depends on T047).

**Checkpoint**: Shares are leak-proof, workspace-isolated, recomputed per open, and read-only. All four user stories are independently functional.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Validate end-to-end, confirm gate-green, and remove any residual hardcode.

- [ ] T049 [P] Grep the view layer to confirm zero remaining hardcoded `'tasks'` collection references under `apps/web/src/components/` and `apps/web/src/hooks/use-nodes.ts` (SC-001); fix any stragglers.
- [ ] T050 [P] Run the quickstart end-to-end (filter → save → share) per `specs/045-views-filters-saved/quickstart.md`; record results.
- [ ] T051 Run the full gate — `pnpm turbo run typecheck lint build` plus Vitest `unit` + `integration` + `invariants` projects — and ensure all five named invariants pass.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately. T001 (migration) blocks the share storage in US4; T002 (types) is used by US1/US2/US4 clients.
- **Foundational (Phase 2)**: Depends on Setup. **BLOCKS all user stories** — read enforcement (T006) and the bounded `LIMIT` (T004) must exist before any UI reads a collection.
- **User Stories (Phases 3–6)**: All depend on Foundational completion.
  - US1 (P1) → US2 (P2): US2 persists what US1 produces (saved-view serialization needs the filter model + collection from US1).
  - US3 (P2): depends only on Foundational + the US1 view shell (shares chrome, not save/share machinery); independent of US2/US4.
  - US4 (P3): depends on US2 (saved `View` node must exist to share) and on Setup T001 (share storage) + Foundational read enforcement.
- **Polish (Phase 7)**: Depends on all desired user stories being complete.

### User Story Dependencies

- **US1 (P1)**: After Foundational. No dependency on other stories. The MVP.
- **US2 (P2)**: After US1 (serializes US1's collection + filter + sort + render).
- **US3 (P2)**: After Foundational + the US1 view shell; independent of US2 and US4.
- **US4 (P3)**: After US2 (needs a `View` node) and Setup T001.

### Within Each User Story

- Tests are written FIRST and must FAIL before implementation.
- Shared-package logic (`view-blocks`, `novaql`, `api-client`) before the client components that consume it.
- `view-shell` before the per-layout edits that mount inside it; `app-shell` wiring last.
- Server routes before the client methods that call them; client methods before the UI affordances.

### Parallel Opportunities

- **Setup**: T002 and T003 run in parallel ([P]); T001 (migration) should land first.
- **Foundational**: T004→T005 (planner then its test) sequence; T006/T007 (route enforcement) can proceed alongside T004 since they touch different files.
- **US1**: All four test tasks (T008–T011) are [P]. After T012/T013/T014, the four per-layout edits (T018–T021) and the mobile wiring (T023) are all [P] (different files); T017 (shell) precedes T022 (app-shell).
- **US2**: Tests T024–T027 are [P]; T028/T029 (serialization) are [P]; T032 (panel) is [P] with server work T030/T031.
- **US3**: T034/T035 [P]; T037–T039 (per-layout selection) all [P] after T036.
- **US4**: Tests T041–T044 are [P]; T047 (client) [P] with server T045/T046.
- **Cross-story**: Once Foundational completes, US1 and US3 can be staffed in parallel (US3 only needs the view shell from US1); US2 follows US1; US4 follows US2.

---

## Notes

- [P] = different files, no dependencies.
- [Story] label maps each task to a user story for traceability; Setup/Foundational/Polish carry none.
- Five named safety invariants gate this epic: `INV-SHARE-LEAK`, `INV-SELECTION-PRUNE`, `INV-FILTER-LAYOUT`, `INV-VIEW-IDEMPOTENT`, `INV-QUERY-BOUNDED`.
- DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset.
- Server is the sole authority for filter resolution, `me()`, share-scope, and read enforcement; client role drives UI affordances only.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
