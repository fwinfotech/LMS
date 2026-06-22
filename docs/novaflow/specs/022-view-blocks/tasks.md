# Tasks: View Blocks — Pure Kanban / Table / Timeline / Calendar View-Models + Inter-Block Selection

**Feature Branch**: `022-view-blocks`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20). Every task reflects work that WAS performed and merged in
commit `ab47a16` (`022-view-blocks: pure Kanban/Table/Timeline/Calendar view-models + selection (Frontend
Art. 6)`); all checkboxes are therefore complete.

**Input**: Design documents from `/specs/022-view-blocks/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED and shipped. The constitution mandates at least one named safety-invariant test plus
unit coverage (Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is
**PARTITION** — every node lands in exactly one cell across Kanban / Calendar / Timeline (none dropped, none
duplicated) — plus the timeline **BOUNDS** property (bars stay within `[0,1]`), proven by
`packages/view-blocks/src/view-blocks.invariant.test.ts` (Frontend constitution Art. 6; platform Principle I).
This package is pure (no DB), so there are no `TEST_DATABASE_URL`-gated tests.

**Organization**: Tasks are grouped by user story so each can be implemented, tested, and reasoned about
independently. US1 (the four pure view-model builders) is the MVP and the hard dependency of every downstream
client view; US2 (the inter-block `SelectionModel`) is an independent value object that layers on top.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffold)

**Purpose**: Stand up the new pure, dependency-free `@novaflow/view-blocks` package so the builders and tests
have a home that typechecks, lints, and builds to ESM.

- [x] T001 Scaffold the package at `packages/view-blocks`: create `package.json`
  (`@novaflow/view-blocks`, `private`, `type: module`, ESM `exports`/`main`/`types` pointing at `./dist`,
  scripts `typecheck`/`lint`/`build`, **no runtime `dependencies`**), `tsconfig.json` (extends
  `../../tsconfig.base.json`, `include: ["src"]`), and `tsup.config.ts` (entry `src/index.ts`, format `esm`,
  `dts`, `clean`, `sourcemap`, `target es2022`). Register the workspace package in `pnpm-lock.yaml`.
  (FR-001, FR-014, Principle X / Frontend Art. 7.)
- [x] T002 Define the boundary type and shared readers in `packages/view-blocks/src/types.ts`: the minimal
  `ViewNode` (`{ id, type, properties }`, structurally assignable from api-client's `GraphNode` but NOT
  importing it), `readString` (missing/null → `undefined` so callers can bucket "unassigned"),
  `readComparable` (number/string/boolean→0|1/else String, for sorting), `parseDate` (ISO string or epoch-ms
  → epoch ms, `NaN`→`undefined`), and `readDate` (property → epoch ms or `undefined`). (FR-002, FR-010.)
- [x] T003 Add the shared test fixture `packages/view-blocks/src/test-support.ts`: the `n(id, type, props)`
  fixture builder and the mixed `SAMPLE` array exercising every bucket — known/unknown/missing group value,
  dated-in-month / dated-outside / undated — used by both the unit and the PARTITION invariant tests.

**Checkpoint**: Package scaffold, boundary type, helper readers, and the shared fixture exist, typecheck, and
build. Builders can be added.

---

## Phase 2: User Story 1 - Turn graph nodes into board / table / timeline / calendar shapes (Priority: P1) 🎯 MVP

**Goal**: Implement the four pure `data → viewmodel` builders — `buildKanban`, `buildTable`, `buildTimeline`,
`buildCalendar` — so any client renderer can present a node array as a board, table, timeline, or calendar,
with the guarantee that every node lands in exactly one place (PARTITION) and timeline bars stay in `[0,1]`
(BOUNDS).

**Independent Test**: Feed the mixed `SAMPLE` fixture into all four builders and assert each returns a
view-model whose union of buckets equals the input set, once each — and that timeline bars satisfy
`offset ≥ 0`, `offset + length ≤ 1`.

### Implementation for User Story 1

- [x] T004 [P] [US1] Implement `buildKanban` in `packages/view-blocks/src/kanban.ts`: group nodes by
  `options.groupBy` via `readString`; seed declared `options.columns` so they render in order even when empty;
  give values outside the declared set their own appended columns; route nodes missing the field into a single
  trailing `UNASSIGNED` column (label from `options.unassignedLabel ?? 'Unassigned'`). Export `KanbanColumn`,
  `KanbanView`, `KanbanOptions`, and the `UNASSIGNED` sentinel. Every node lands in exactly one column.
  (FR-003, FR-004.)
- [x] T005 [P] [US1] Implement `buildTable` in `packages/view-blocks/src/table.ts`: project nodes to
  `TableRow`s (`{ id, node, cells }`) over `ColumnDef[]` (each `field` defaults to `key`; cells via
  `readString` → display string), with an optional `SortSpec` that is **stable** (decorate-with-index
  tiebreak) and **total** (`undefined` always sorts last regardless of `dir`, via `readComparable`). The row
  set is always a permutation of the input. Export `ColumnDef`, `TableRow`, `SortSpec`, `TableView`.
  (FR-005, FR-006.)
- [x] T006 [P] [US1] Implement `buildTimeline` in `packages/view-blocks/src/timeline.ts`: resolve the range
  via `parseDate`; for each node read `endField` (undated → `unscheduled`), read optional `startField`
  (absent → zero-length marker at end), normalise `lo=min/hi=max`, and compute `offset`/`length` as fractions
  of the span **clamped to `[0,1]`** via `clamp01` with `length = max(0, rawEnd - offset)`; guard span ≤ 0 →
  `offset=0,length=0`. Export `TimelineBar`, `TimelineView`, `TimelineOptions`. `bars ∪ unscheduled` = input,
  once each. (FR-007, FR-008.)
- [x] T007 [P] [US1] Implement `buildCalendar` in `packages/view-blocks/src/calendar.ts`: compute
  `daysInMonth` and bucket via **UTC** (`Date.UTC` / `getUTCFullYear`/`getUTCMonth`/`getUTCDate`) so it is
  timezone-stable and leap-year-correct; lay out one `CalendarDay` (`{ date: 'YYYY-MM-DD', day, nodes }`) per
  day; route dated-outside-month → `outside`, undated → `undated`. Export `CalendarDay`, `CalendarView`,
  `CalendarOptions`. `days ∪ outside ∪ undated` = input, once each. (FR-009, FR-010.)
- [x] T008 [US1] Wire the barrel `packages/view-blocks/src/index.ts` to re-export the four builders, their
  view-model/option types, the helper readers (`readString`, `readComparable`, `readDate`, `parseDate`), the
  `ViewNode` type, and the `UNASSIGNED` sentinel from a single entry point. (FR-014.)

### Tests for User Story 1

- [x] T009 [P] [US1] Unit-test `buildKanban` in `packages/view-blocks/src/kanban.unit.test.ts`: cards land in
  declared columns keeping declared order; declared columns render even when empty; an unknown group value
  appends its own column after the declared ones; a node missing the field lands in a trailing `UNASSIGNED`
  column. (FR-003, FR-004.)
- [x] T010 [P] [US1] Unit-test `buildTable` in `packages/view-blocks/src/table.unit.test.ts`: projects nodes
  to rows/cells; sorts ascending and descending; sorts `undefined` last under both directions, stably
  (preserving input order among undefined); never drops or duplicates a node. (FR-005, FR-006.)
- [x] T011 [P] [US1] Unit-test `buildTimeline` in `packages/view-blocks/src/timeline.unit.test.ts`: positions
  a bar by start/end within the range (`0 < offset < 1`, `offset+length ≤ 1`); treats an end-only node as a
  zero-length milestone marker; clamps a bar extending beyond the range to `[0,1]`; routes a dateless node to
  `unscheduled`. (FR-007, FR-008.)
- [x] T012 [P] [US1] Unit-test `buildCalendar` in `packages/view-blocks/src/calendar.unit.test.ts`: lays out
  all days of the month (June → 30, correct first/last `date`); buckets a node into its day cell; puts
  dated-outside-month nodes into `outside` and undated nodes into `undated`; handles February leap-year length
  (2028 → 29, 2026 → 28). (FR-009, FR-010, SC-003.)

**Checkpoint**: The four pure builders are implemented, exported, and unit-tested — the reusable view layer
the web and mobile shells consume. The MVP is in place.

---

## Phase 3: User Story 2 - Share one selection across every view block (Priority: P2)

**Goal**: Provide an immutable `SelectionModel` that every view block can read so selecting a node in one
view highlights it in the others, with safe no-op semantics and a `prune` that drops ids of deleted nodes.

**Independent Test**: Construct a `SelectionModel`, apply `toggle`/`with`/`without`/`withMany`/`prune`/
`cleared`, and assert immutability (source unchanged), referential no-ops (unchanged → same instance), and
that `prune` restricts to surviving ids.

### Implementation for User Story 2

- [x] T013 [US2] Implement `SelectionModel` in `packages/view-blocks/src/selection.ts`: an immutable wrapper
  over a `ReadonlySet<string>` with `has`/`size`/`ids` plus `with`, `without`, `toggle`, `withMany`,
  `cleared`, and `prune(existing)` — every mutator returns a **new** model, and `with`/`without`/`cleared`/
  `prune` return the **same instance** when membership would not change (referential no-op). `prune` restricts
  the selection to ids still present so it never references a deleted node. (FR-011, FR-012, FR-013.)
- [x] T014 [US2] Export `SelectionModel` from the barrel `packages/view-blocks/src/index.ts`. (FR-014.)

### Tests for User Story 2

- [x] T015 [US2] Unit-test `SelectionModel` in `packages/view-blocks/src/selection.unit.test.ts`: `toggle` is
  involutive (twice = identity) and immutable; ops return new models leaving the original unchanged;
  `with`/`without` are referential no-ops when membership already matches; `withMany` unions ids; `prune`
  drops ids that no longer exist (no ghost selection); `cleared` empties the selection. (FR-011, FR-012,
  FR-013, SC-005.)

**Checkpoint**: One immutable selection value object is shared across the view blocks, ready to drop into
React/Zustand state — inter-block highlight is implementable by the consuming shells.

---

## Phase 4: Named Safety Invariant & Gate

**Purpose**: Prove the layer's trust property directly and confirm the package is gate-green.

- [x] T016 **NAMED SAFETY INVARIANT — PARTITION + BOUNDS**: author
  `packages/view-blocks/src/view-blocks.invariant.test.ts` (suite `INVARIANT PARTITION`) over the `SAMPLE`
  fixture: assert that for **Kanban** (cards across all columns), **Calendar** (`days ∪ outside ∪ undated`),
  and **Timeline** (`bars ∪ unscheduled`) the collected ids equal the input set with no duplicates and no
  omissions (PARTITION); and that every timeline bar satisfies `offset ≥ 0` and `offset + length ≤ 1`
  (BOUNDS). (Frontend Art. 6; platform Principle I; SC-001, SC-002.)
- [x] T017 Run the gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `invariants` projects,
  confirming the package builds to ESM + declarations and all 23 unit + 3 invariant cases are green within the
  full suite. (SC-006.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — the package scaffold, `types.ts` readers, and `test-support.ts`
  fixture come first; every builder imports from `types.ts`, and the tests import from `test-support.ts`.
- **User Story 1 (Phase 2, P1, MVP)**: Depends on Setup (needs `ViewNode`/readers and the fixture). The four
  builders are independent of each other and of US2.
- **User Story 2 (Phase 3, P2)**: Depends on Setup only (`SelectionModel` uses no builder). Fully independent
  of US1 — could be built before, after, or alongside it.
- **Invariant & Gate (Phase 4)**: Depends on US1's builders and the `SAMPLE` fixture existing.

### User Story Dependencies

- **US1 (P1)**: Standalone after Setup. The hard dependency of every downstream client view (web foundation
  023, web surfaces 024, mobile 029).
- **US2 (P2)**: Independent of US1. Shares only the barrel `index.ts` with US1's export task.

### Within Each User Story

- Setup `types.ts` (T002) and `test-support.ts` (T003) before any builder or test.
- Each builder (T004–T007) before its co-located unit test (T009–T012); builders and barrel export (T008)
  before the PARTITION invariant (T016) which imports them.
- `SelectionModel` (T013) and its export (T014) before its unit test (T015).

### Parallel Opportunities

- **US1 builders**: `kanban.ts`, `table.ts`, `timeline.ts`, `calendar.ts` (T004–T007) are four different files
  with no inter-dependency — all run in parallel ([P]).
- **US1 unit tests**: `kanban.unit.test.ts`, `table.unit.test.ts`, `timeline.unit.test.ts`,
  `calendar.unit.test.ts` (T009–T012) are different files — run all four in parallel ([P]).
- **Cross-story**: US2 (`selection.ts` + `selection.unit.test.ts`, T013/T015) touches different files from US1
  and can be staffed fully in parallel; the only shared file is `index.ts` (T008 and T014), serialized against
  each other.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 US1 (the four builders + their unit tests).
2. STOP and VALIDATE: `buildKanban`/`buildTable`/`buildTimeline`/`buildCalendar` turn a node array into each
   view shape, lossless and bounded.
3. The reusable pure view layer is in place — web/mobile renderers can consume it.

### Incremental Delivery

1. Setup → boundary type, readers, fixture ready.
2. US1 → the four builders → the MVP view layer.
3. US2 → `SelectionModel` → inter-block selection ready for the shells.
4. Phase 4 → PARTITION + BOUNDS invariant proven; full gate green.

### Named Safety Invariant

**PARTITION** — every node lands in exactly one cell across Kanban / Calendar / Timeline (none dropped, none
duplicated) — plus the timeline **BOUNDS** property (bars stay within `[0,1]`), proven by
`packages/view-blocks/src/view-blocks.invariant.test.ts` over the mixed `SAMPLE` fixture. (Frontend
constitution Art. 6 "Pure view models"; platform Principle I "every feature proves at least one safety
property with a named invariant test".)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates a NEW pure package (`@novaflow/view-blocks`) with **zero runtime dependencies**: NO
  backend, NO route, NO migration, NO persistence, and NO `@novaflow/api-client` import (the `ViewNode`
  boundary is structurally compatible with `GraphNode` without importing it).
- All date math is UTC for determinism; undated/unparseable values are bucketed (unscheduled/undated), never
  dropped or turned into `NaN` positions.
- As-built: shipped in commit `ab47a16` with 23 unit + 3 invariant cases green inside the full gate (the run's
  reported totals were 48 tasks / 135 unit+integration / 64 invariants across the build). The later
  `my-day.ts`/`myDay` additions to this package belong to feature `030-web-productivity`, not 022.
