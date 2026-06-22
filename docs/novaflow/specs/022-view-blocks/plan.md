# Implementation Plan: View Blocks — Pure Kanban / Table / Timeline / Calendar View-Models + Inter-Block Selection

**Branch**: `022-view-blocks` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/022-view-blocks/spec.md`

## Summary

`@novaflow/view-blocks` is the pure client core for the four canonical NovaFlow views: it turns a flat
array of graph nodes into a Kanban board, a sortable table, a timeline of fractional bars, or a month
calendar, and provides an immutable cross-block `SelectionModel`. It is **dependency-free and DOM-free** —
no React/RN, no `@novaflow/api-client`, no I/O — so the identical logic is reused by the web SPA (023) and
the mobile app (029); the React/RN components are thin presentation over these transforms (Frontend
constitution Art. 6 "Pure view models", Art. 7 "Shared core, thin shells"; platform Principle X).

Four pure builders plus helpers:

1. **`buildKanban`** groups nodes by a property into declared (ordered, shown-when-empty) + discovered +
   trailing `Unassigned` columns. Every node lands in exactly one column.
2. **`buildTable`** projects nodes to rows over column defs with an optional **stable, total** sort
   (`undefined` last). The row set is always a permutation of the input.
3. **`buildTimeline`** lays dated nodes as fractional bars within a range, **clamped to `[0,1]`** (BOUNDS);
   undated nodes go to `unscheduled`.
4. **`buildCalendar`** buckets nodes into a month's day cells in **UTC** (timezone-stable, leap-year-correct);
   out-of-month → `outside`, undated → `undated`.

Plus **`SelectionModel`**, an immutable id-set with `toggle`/`with`/`without`/`withMany`/`cleared`/`prune`
(no-ops return the same instance) for inter-block highlight.

**Technical approach**: a new pure package under `packages/view-blocks`, built by `tsup` to ESM + `.d.ts`,
extending the base tsconfig. Shared readers (`readString`, `readComparable`, `readDate`, `parseDate`) and the
`ViewNode` type live in `types.ts`; each builder is its own file with co-located `*.unit.test.ts`. The named
safety property — **PARTITION** (every node in exactly one cell across Kanban/Calendar/Timeline) plus the
timeline **BOUNDS** property — is proven by a dedicated `view-blocks.invariant.test.ts` over a mixed fixture
(`test-support.ts`) that exercises every bucket. No backend, no migration, no api-client change.

## Technical Context

**Language/Version**: TypeScript (strict, per the locked stack), targeting `es2022`, emitted as ESM. Runs in
the Node Vitest environment (the package is pure — no jsdom needed) and unchanged in the browser/RN runtimes.

**Primary Dependencies**: **None at runtime** — `package.json` declares no `dependencies`; the source imports
only its own modules. Dev/build tooling only: `tsup` (build → ESM + dts), `tsc` (typecheck), `eslint` (lint),
and Vitest (tests) from the workspace root. The `ViewNode` shape is intentionally structurally compatible with
`@novaflow/api-client`'s `GraphNode` **without** importing it, preserving the zero-dependency boundary.

**Storage**: None. This package is pure compute over in-memory node arrays — no database, no file, no network.

**Testing**: Vitest projects from the repo root. `unit` — `kanban.unit.test.ts`, `table.unit.test.ts`,
`timeline.unit.test.ts`, `calendar.unit.test.ts`, `selection.unit.test.ts` (23 unit cases). `invariants` —
`view-blocks.invariant.test.ts` proves **PARTITION** for Kanban/Calendar/Timeline and **BOUNDS** for the
timeline (3 invariant cases) over the shared `SAMPLE` fixture in `test-support.ts`. No DB-backed tests (pure
package), so nothing to skip on an unset `TEST_DATABASE_URL`.

**Target Platform**: Platform-agnostic library — consumed by the web SPA (`apps/web`, feature 023) and the
mobile app (`apps/mobile`, feature 029). No DOM/runtime assumptions; runs anywhere a modern JS engine does.

**Project Type**: Shared client-core package in the NovaFlow monorepo (`packages/view-blocks`), built with
`tsup`, consumed by the web and mobile shells via the `@novaflow/view-blocks` workspace package.

**Performance Goals**: O(n) over the input nodes for each builder (single pass into a `Map`/array; table sort
is O(n log n)). No per-feature latency target — these run client-side over a view's worth of nodes.

**Constraints**: Pure and DOM-free (Frontend Art. 6); no runtime dependency, in particular no api-client back-
edge (Art. 7 / Principle X "shared core, thin shells"); deterministic and timezone-stable (all date math via
`Date.UTC`/`getUTC*`); the PARTITION property must hold for every bucketing builder; immutable `SelectionModel`
suitable for React/Zustand state.

**Scale/Scope**: One new package, eight source files plus six test files (5 unit + 1 invariant) and three
config files (`package.json`, `tsconfig.json`, `tsup.config.ts`). No new route, no schema, no api-client edit.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS. This is a client-core package, so the
relevant principles are the Frontend constitution articles (which inherit the platform constitution) plus the
platform principles on invariants and clean architecture.*

- **Frontend Art. 6 — Pure view models** — PASS. The four view renderers' logic is implemented here as pure
  `data → viewmodel` transforms with no DOM and no framework: every node lands in exactly one place and
  nothing is dropped or duplicated. This is the article's literal mandate; it is enforced by the **PARTITION**
  invariant test (`view-blocks.invariant.test.ts`).
- **Frontend Art. 7 — Shared core, thin shells** — PASS. The transforms and selection model live in the
  framework-agnostic `@novaflow/view-blocks` package reused by both web (023) and mobile (029); React/RN
  components are thin presentation over these. The package deliberately keeps zero runtime dependencies and
  does not import `@novaflow/api-client`, even though its `ViewNode` is structurally assignable to `GraphNode`.
- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. The feature ships a **named safety-invariant
  test** — `packages/view-blocks/src/view-blocks.invariant.test.ts`, the `INVARIANT PARTITION` suite — proving
  that every node lands in exactly one cell across Kanban / Calendar / Timeline (none dropped, none
  duplicated), plus the timeline BOUNDS property. A view that silently loses or doubles a task is a data-trust
  bug, so PARTITION is this layer's trust spine, satisfying the platform mandate that every feature prove at
  least one safety property with a named invariant.
- **X. Clean / hexagonal architecture** — PASS. Pure domain logic lives in a framework-agnostic package with
  no infrastructure dependency and no back-edge to api-client; strict TypeScript; the `ViewNode` boundary is a
  minimal explicit input shape. The consuming shells depend on this package, not the reverse.

Not touched by this feature (no gate impact): **II Multi-tenancy** (operates only on node arrays the caller
already scoped — no `workspace_id` handling here), **III Authorization** (no protected action; server-side
concern), **IV CRDT correctness**, **V Temporal/append-only**, **VI Idempotency**, **VII Sandbox & egress**,
**VIII Privacy & E2EE**, **IX API & error discipline** (no HTTP surface — this package makes no requests and
returns no envelopes). This feature adds no route, no persistence, no collaborative op, and no untrusted code
path, so those principles are not engaged.

## Project Structure

### Documentation (this feature)

```text
specs/022-view-blocks/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/: no open research question, no schema, no HTTP contract — the
view-model shapes are the in-code TypeScript types in the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths

```text
packages/view-blocks/
├── package.json                          # @novaflow/view-blocks — ESM, private, NO runtime dependencies;
│                                         #   scripts: typecheck (tsc --noEmit), lint (eslint src), build (tsup)
├── tsconfig.json                         # extends ../../tsconfig.base.json, include: ["src"]
├── tsup.config.ts                        # entry src/index.ts, format esm, dts, clean, sourcemap, target es2022
└── src/
    ├── index.ts                          # barrel: re-exports builders, view-model types, helper readers,
    │                                      #   ViewNode, UNASSIGNED, SelectionModel
    ├── types.ts                          # ViewNode shape + readString / readComparable / readDate / parseDate
    ├── kanban.ts                         # buildKanban + KanbanColumn/KanbanView/KanbanOptions + UNASSIGNED
    ├── kanban.unit.test.ts               # declared order, empty columns, unknown-value column, unassigned
    ├── table.ts                          # buildTable + ColumnDef/TableRow/SortSpec/TableView (stable/total sort)
    ├── table.unit.test.ts                # projection, asc/desc, undefined-last stable, permutation
    ├── timeline.ts                       # buildTimeline + TimelineBar/TimelineView/TimelineOptions (clamp01)
    ├── timeline.unit.test.ts             # positioning, milestone marker, clamp beyond range, unscheduled
    ├── calendar.ts                       # buildCalendar + CalendarDay/CalendarView/CalendarOptions (UTC)
    ├── calendar.unit.test.ts             # month layout, day bucketing, outside, undated, leap-year length
    ├── selection.ts                      # SelectionModel (immutable id set: with/without/toggle/withMany/
    │                                      #   cleared/prune; no-op returns same instance)
    ├── selection.unit.test.ts            # involutive toggle, immutability, referential no-op, withMany, prune
    ├── test-support.ts                   # n() fixture builder + SAMPLE mixed fixture (every bucket)
    └── view-blocks.invariant.test.ts     # NAMED INVARIANT — PARTITION (Kanban/Calendar/Timeline) + BOUNDS
```

```text
pnpm-lock.yaml                            # +2 lines: register the @novaflow/view-blocks workspace package
```

(Files `my-day.ts` / `my-day.unit.test.ts` and the `myDay` export now present in `src/index.ts` were added
by a LATER feature, `030-web-productivity`, and are NOT part of the 022 boundary; the 022 commit's `index.ts`
exported only the four builders, their types, the helper readers, `ViewNode`, `UNASSIGNED`, and
`SelectionModel`.)

**Structure Decision**: A new pure package in the NovaFlow monorepo. No app, no route, no migration, no
api-client change. Each builder is its own file with a co-located unit test; shared readers and the `ViewNode`
boundary type live in `types.ts`; a single `test-support.ts` fixture feeds both the unit tests and the named
PARTITION invariant. The package is built by `tsup` to ESM + declarations and consumed downstream by `apps/web`
(023) and `apps/mobile` (029) via the workspace `@novaflow/view-blocks` name — shared core, thin shells.

## Complexity Tracking

No constitutional deviations. The feature is a self-contained pure package with zero runtime dependencies, no
new architectural pattern, no schema, and no infrastructure. It ships its own named safety-invariant test
(PARTITION + BOUNDS) directly, so it does not rely on another suite for its trust property. Complexity Tracking
is therefore not applicable.
