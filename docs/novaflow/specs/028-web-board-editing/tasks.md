# Tasks: Web Board Editing — Inline Status Moves & Per-Column Quick-Add

**Feature Branch**: `028-web-board-editing`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20)

**Input**: Design documents from `/specs/028-web-board-editing/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit
coverage (Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is
**BOARD-MOVE** — a board move resolves to exactly one adjacent status, or `null` at a boundary / for an
off-board card (constitution Principle I). It is proven by
`apps/web/src/components/board-actions.invariant.test.ts`.

**Organization**: Tasks are grouped by user story so each story can be implemented, tested, and shipped
independently. US1 (inline status moves) and US2 (per-column quick-add) are co-equal P1 slices of the
"board is editable" deliverable; both reuse already-built foundations and share only `board-view.tsx`.

**As-built note**: This feature is BUILT and MERGED (commit `a401088`). Every task below is marked
complete `[x]` and describes the work that WAS performed.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Foundations — reuse check)

**Purpose**: Confirm the foundations this feature reuses exist and are green; this feature adds no new
package, no new hook, no new route, and no migration.

- [x] T001 Confirm baseline gate is green before changes: `pnpm turbo run typecheck lint build` and the
  Vitest `unit` + `integration` + `invariants` projects, with `apps/web` passing (the display-only
  `board-view.tsx` from 024 builds and tests).
- [x] T002 [P] Confirm reuse surfaces in `apps/web` (no edits): `useNodes('tasks')` in
  `apps/web/src/hooks/use-nodes.ts` (workspace-scoped task read), `useCreateNode` (offline-capable, routes
  to `SyncEngine.createNode`, 027) and `useUpdateNode` (`PATCH /v1/nodes/{id}`) in
  `apps/web/src/hooks/use-node.ts`, and the theme primitives `card` / `input` / `STATUS_COLOR` / `theme`
  (incl. `panelAlt`) in `apps/web/src/theme.ts`.
- [x] T003 [P] Confirm the kanban view-model reuse (no edits): `buildKanban` and `ViewNode` exported from
  `@novaflow/view-blocks` (`packages/view-blocks/src/kanban.ts`) — declared `columns` render in order even
  when empty and every node lands in exactly one column.

---

## Phase 2: Foundational (Blocking — pure move logic + its invariant)

**Purpose**: Extract the move-target decision into a pure, framework-agnostic module so it is deterministic
and directly testable, and pin the BOARD-MOVE safety property — BOTH user stories build on the declared
status order this module encodes.

**⚠️ CRITICAL**: US1's move controls call `moveTarget`; the BOARD-MOVE invariant is the trust spine of the
feature. This phase lands before the component rework.

- [x] T004 [Foundational] Create `apps/web/src/components/board-actions.ts` with the pure
  `moveTarget(current: string, dir: -1 | 1, statuses: readonly string[]): string | null` —
  `indexOf(current)`; return `null` if the status is off-board (`-1`) or the move would cross a boundary
  (`j < 0 || j >= length`); otherwise the adjacent status. Add `canMove(...)` mirroring it as a boolean.
  (FR-002, FR-003, FR-005; Principle X.)
- [x] T005 [Foundational] **NAMED SAFETY INVARIANT — "BOARD-MOVE"**: create
  `apps/web/src/components/board-actions.invariant.test.ts` asserting `moveTarget` resolves to exactly one
  adjacent status (`open→in_progress`, `in_progress→blocked`, `in_progress→open`), returns `null` at the
  boundaries (`open` left, `done` right), returns `null` for an off-board / unknown status (`'weird'`,
  `'__unassigned__'`), and that `canMove` mirrors `moveTarget`. (FR-002, FR-005, SC-002; Principle I.)

**Checkpoint**: Move-target logic + BOARD-MOVE invariant exist and pass. The component can wire them.

---

## Phase 3: User Story 1 - Move a card to an adjacent status column (Priority: P1) 🎯

**Goal**: Give each task card inline ◀/▶ controls that move it to the adjacent declared status, disabled at
the board ends, issuing exactly one PATCH per move via the existing `useUpdateNode`.

**Independent Test**: Render the board with an `open` task, click ▶, and confirm exactly one
`PATCH /v1/nodes/{id}` with `{ properties: { status: 'in_progress' } }`; confirm ◀ on an `open` card and ▶
on a `done` card are disabled.

**Reuses**: `useUpdateNode` (`PATCH /v1/nodes/{id}`) unchanged; the pure `moveTarget` from Phase 2.

### Tests for User Story 1

- [x] T006 [P] [US1] Add a component test to `apps/web/src/components/board-view.unit.test.tsx`: mount
  `BoardView` with a capturing in-memory `Transport` (answers `/v1/query`, PATCH, POST) and a single
  `open` task; click the card's `Move "Alpha" right` control and assert exactly one PATCH to
  `/v1/nodes/t1` with body `{ properties: { status: 'in_progress' } }`. (FR-001, FR-006, SC-002.)
- [x] T007 [P] [US1] In the same test file, retain/adapt the "groups task cards into status columns"
  assertion (Alpha in `open`, Beta in `done`, declared `in_progress` header renders). (FR-001.)

### Implementation for User Story 1

- [x] T008 [US1] In `apps/web/src/components/board-view.tsx`, add the `BoardCard` component: render the
  card title, compute `left = moveTarget(columnKey, -1, TASK_STATUSES)` and `right = moveTarget(columnKey,
  1, TASK_STATUSES)`, render ◀ and ▶ buttons disabled when their target is `null`, each with an accessible
  label `Move "<title>" left` / `... right`, and on click call `onMove(target)` only when the target is
  non-null. (FR-001, FR-003, FR-004, FR-005, FR-013.)
- [x] T009 [US1] In `BoardView`, render a `BoardCard` per card and wire `onMove` to
  `update.mutate({ id: node.id, properties: { status: target } })` using `useUpdateNode` — exactly one
  PATCH per move. (FR-006, Principle II cache invalidation.)

**Checkpoint**: Cards move between adjacent columns with one PATCH each; ends are disabled; off-board cards
are not movable. BOARD-MOVE holds.

---

## Phase 4: User Story 2 - Quick-add a task into a column (Priority: P1)

**Goal**: Give each declared status column a "+ Add task" input that creates a `Task` with the typed title
and that column's status, through the offline-capable create hook; drop the blanket empty state so an empty
board stays editable.

**Independent Test**: With zero tasks, find the `blocked` column's `Add task to blocked` input, type
"Fix it" and submit, and confirm one `POST /v1/nodes` with body matching
`{ type: 'Task', properties: { title: 'Fix it', status: 'blocked' } }`.

**Reuses**: `useCreateNode` (offline-capable, routes to `SyncEngine.createNode`, 027) unchanged.

### Tests for User Story 2

- [x] T010 [P] [US2] Add a component test to `apps/web/src/components/board-view.unit.test.tsx`: mount
  `BoardView` with zero tasks and assert the declared columns render with a quick-add — `Add task to open`
  and `Add task to done` inputs are present (replacing the old "shows an empty state when there are no
  tasks" test). (FR-010, FR-011, SC-004.)
- [x] T011 [P] [US2] In the same file, add the quick-add behavior test: type "Fix it" into
  `Add task to blocked`, submit, and assert one `POST /v1/nodes` whose body matches
  `{ type: 'Task', properties: { title: 'Fix it', status: 'blocked' } }`. (FR-007, FR-009, SC-003.)

### Implementation for User Story 2

- [x] T012 [US2] In `apps/web/src/components/board-view.tsx`, add the `QuickAdd` component: a controlled
  input (`useState`) with accessible label `Add task to <status>` and placeholder `+ Add task`; on submit,
  guard against empty value (no-op), call `useCreateNode().mutate({ type: 'Task', properties: { title,
  status } })`, and clear the field. (FR-007, FR-008, FR-009, FR-013.)
- [x] T013 [US2] In `BoardView`, render `<QuickAdd status={col.key} />` only when
  `TASK_STATUSES.includes(col.key)` (declared columns only — no quick-add on appended/unassigned columns).
  (FR-010.)
- [x] T014 [US2] Remove the blanket "No tasks yet…" empty state from `BoardView` (drop the `total === 0`
  early return and the `Empty` import) so declared columns + quick-adds render even on an empty board, while
  keeping the `Loading` indicator and `ErrorBanner` for the loading/error paths. (FR-011, FR-012, SC-004.)

**Checkpoint**: A member can quick-add a task into any declared column (status pinned to the column),
offline-safe exactly-once; an empty board is fully editable.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Final verification and gate.

- [x] T015 [P] Confirm no board surface blank-screens: loading shows `Loading`, query error shows
  `ErrorBanner` (both from `apps/web/src/components/status.tsx`); empty board renders columns + quick-adds.
  (FR-012, SC-004; Principle IX.)
- [x] T016 Run the full gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `integration`
  + `invariants` projects, including the 4 `board-view` component tests and the 4 BOARD-MOVE invariant
  assertions. (Gate reported green: 54 tasks, 155 unit/integration, 85 invariants.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — reuse-surface confirmation only.
- **Foundational (Phase 2)**: Depends on Setup. T004 (`moveTarget`/`canMove`) BLOCKS US1's move controls;
  T005 pins the BOARD-MOVE invariant.
- **User Story 1 (Phase 3, P1)**: Depends on Foundational (needs `moveTarget`). Edits `board-view.tsx`.
- **User Story 2 (Phase 4, P1)**: Depends on Setup; needs no new foundation beyond the reused
  `useCreateNode`. Edits the SAME `board-view.tsx` as US1, so the two stories' component edits are
  serialized against each other.
- **Polish (Phase 5)**: Depends on both user stories.

### Within Each User Story

- US1: pure `moveTarget` (Phase 2) before `BoardCard` (T008) before wiring `onMove` to `useUpdateNode`
  (T009).
- US2: `QuickAdd` (T012) before gating it to declared columns (T013) and removing the blanket empty state
  (T014).
- Component tests (T006/T007, T010/T011) accompany their story's implementation in
  `board-view.unit.test.tsx`.

### Parallel Opportunities

- **Setup**: T002 and T003 touch different areas — parallel.
- **Foundational**: T004 (`board-actions.ts`) and T005 (`board-actions.invariant.test.ts`) are separate
  files — the implementation precedes/accompanies its invariant.
- **Cross-story serialization**: US1 and US2 BOTH edit `apps/web/src/components/board-view.tsx` (and share
  `board-view.unit.test.tsx`), so their component changes must be serialized — do not edit `board-view.tsx`
  concurrently across the two stories.

---

## Named Safety Invariant

**BOARD-MOVE** — a board move resolves to exactly one adjacent status, or `null` at a boundary / for an
off-board card; a card can never be sent to two columns or slid off the ends. Proven by
`apps/web/src/components/board-actions.invariant.test.ts` over the pure `moveTarget`/`canMove` in
`apps/web/src/components/board-actions.ts`. (Constitution Principle I.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO new hook, NO new HTTP route, NO new client method, and NO
  migration — it adds one pure-logic module + its invariant and reworks one component.
- Quick-add creation reuses the offline-capable `useCreateNode` → `SyncEngine.createNode` path (027), so an
  offline quick-add replays to exactly one server effect.
- As-built: all tasks complete; the gate was green at merge (commit `a401088`).
