# Tasks: Living Critical Path (CPM) & Slip Risk

**Feature Branch**: `013-scheduling`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20). Every task below was performed and merged on `main`
(commit `48e517e`); all checkboxes are marked complete to reflect the shipped state.

**Input**: Design documents from `/specs/013-scheduling/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is **CRITICAL-PATH**
— raising a critical task's estimate moves the milestone, raising a non-critical task within its slack does
not, and a dependency cycle errors rather than looping forever (Constitution Article I). This pure
computation package ships no DB- or HTTP-backed `integration` test (there is nothing to integrate).

**Organization**: Tasks are grouped by user story so each slice is independently implementable and testable.
US1 (`criticalPath`) is the foundation the others build on: US2 (`slipImpact`) calls it twice, US3
(`fromDependsOn`) feeds it. US1 is the MVP.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the new pure-domain package so the engine can be written, typechecked, linted, and
built. One new package, one new dependency (`@novaflow/shared-kernel`), no migration.

- [x] T001 Create the package manifest `packages/scheduling/package.json`: name `@novaflow/scheduling`,
  `private`, `type: module`, ESM `exports`/`main`/`types` pointing at `./dist`, scripts `typecheck`
  (`tsc --noEmit`), `lint` (`eslint src`), `build` (`tsup`), and the single dependency
  `@novaflow/shared-kernel: workspace:*`.
- [x] T002 [P] Add `packages/scheduling/tsconfig.json` extending `../../tsconfig.base.json` with
  `include: ["src"]` (strict TypeScript via the shared base config).
- [x] T003 [P] Add `packages/scheduling/tsup.config.ts`: ESM `format`, `dts: true`, `clean: true`,
  `sourcemap: true`, `target: 'node20'`, entry `src/index.ts`.
- [x] T004 Install/refresh the workspace lockfile so `pnpm-lock.yaml` carries the new package and its
  `@novaflow/shared-kernel` workspace link.

**Checkpoint**: The empty package builds and is wired into the monorepo; implementation can begin.

---

## Phase 2: User Story 1 - Compute the critical path of a task network (Priority: P1) 🎯 MVP

**Goal**: Given tasks (`{ id, duration }`) and precedences (`{ predecessor, successor }`), compute the
project duration, each task's ES/EF/LS/LF and slack, and the critical set — via Kahn topological sort plus a
forward and backward pass — and detect dependency cycles by throwing `ValidationFailedError` instead of
looping.

**Independent Test**: Call `criticalPath` on the canonical A(2)/B(3)/C(1) network with `A→C`, `B→C` and
assert `duration === 4`, A slack `1` (not critical), B slack `0` (critical), C critical; and assert a
two-node cycle throws.

### Tests for User Story 1 (written FIRST, must FAIL before implementation)

- [x] T005 [P] [US1] Add `criticalPath` DAG coverage in `packages/scheduling/src/cpm.unit.test.ts`: for
  A(2)/B(3)/C(1) with `A→C`/`B→C`, assert `duration === 4`, `schedule.A.slack === 1`, `schedule.B.slack === 0`,
  and that `critical` contains `B` and `C` but not `A`. (FR-001, FR-003, FR-004, FR-005; SC-001.)
- [x] T006 [P] [US1] Add a cycle-detection unit test in `packages/scheduling/src/cpm.unit.test.ts`: a
  two-node network `A→B`, `B→A` makes `criticalPath` throw (`ValidationFailedError`), not loop. (FR-006; SC-003.)

### Implementation for User Story 1

- [x] T007 [US1] Define the public types in `packages/scheduling/src/cpm.ts`: `Task` (`id`, `duration`),
  `Precedence` (`predecessor`, `successor`), `TaskSchedule` (`es`, `ef`, `ls`, `lf`, `slack`), and
  `CpmResult` (`duration`, `critical`, `schedule`). (Spec Key Entities.)
- [x] T008 [US1] Implement `criticalPath(tasks, precedences)` in `packages/scheduling/src/cpm.ts`:
  index tasks by id (last-write-wins for duplicate ids, FR-008); build successor/predecessor adjacency and an
  in-degree map, ignoring precedences whose endpoints are unknown task ids (FR-007); run Kahn's algorithm for
  a topological order. (FR-002.)
- [x] T009 [US1] In the same function, throw `ValidationFailedError` from `@novaflow/shared-kernel` when the
  topological order does not cover every task (`topo.length !== taskById.size`) — the cycle case — before any
  pass runs, so the algorithm cannot loop. (FR-006; SC-003; Constitution I, IX.)
- [x] T010 [US1] Implement the forward pass (earliest start = max predecessor EF, earliest finish =
  ES + duration; project `duration` = max EF) and the backward pass in reverse topo order (latest finish =
  min successor LS, or the project duration for a sink; latest start = LF − duration). (FR-002, FR-003, FR-004.)
- [x] T011 [US1] Assemble the result in topological order: per task compute `slack = ls − es`, populate the
  `schedule` record, and push ids with `slack === 0` into `critical`; return `{ duration, critical, schedule }`.
  (FR-003, FR-005.)
- [x] T012 [US1] Export the public surface from `packages/scheduling/src/index.ts` (`export * from './cpm'`).
- [x] T013 [US1] Run the US1 unit tests (T005, T006) green and confirm typecheck/lint/build pass for the
  package.

**Checkpoint**: `criticalPath` is correct over an acyclic network and cycle-safe — the MVP. The engine can
schedule any task network supplied in memory.

---

## Phase 3: User Story 2 - Measure whether a task's slip moves the milestone (Priority: P1)

**Goal**: Add `slipImpact(tasks, precedences, taskId, newDuration)` that recomputes the project duration with
one task's estimate changed and reports `{ baselineDuration, newDuration, movedMilestone }`, inheriting cycle
detection from `criticalPath` and never mutating the caller's input.

**Independent Test**: On A(2)/B(3)/C(1) with `A→C`/`B→C`: slipping critical `B` to `5` yields
`movedMilestone === true`, `newDuration === 6`; slipping non-critical `A` to `3` (within slack) yields
`movedMilestone === false`, `newDuration === 4`; slipping a task in a cyclic network throws.

**Depends on**: US1 — `slipImpact` calls `criticalPath` twice.

### Tests for User Story 2 (written FIRST, must FAIL before implementation) — NAMED SAFETY INVARIANT

- [x] T014 [US2] **NAMED SAFETY INVARIANT — "CRITICAL-PATH"**: create
  `packages/scheduling/src/critical-path.invariant.test.ts` asserting, over A(2)/B(3)/C(1) with `A→C`/`B→C`:
  (a) `slipImpact(tasks, prec, 'B', 5)` returns `movedMilestone === true` and `newDuration === 6` (a critical
  slip moves the milestone); (b) `slipImpact(tasks, prec, 'A', 3)` returns `movedMilestone === false` and
  `newDuration === 4` (a non-critical slip within slack does not); (c) `slipImpact` on a two-node cycle
  throws instead of looping forever. (FR-009, FR-010; SC-002, SC-003; Constitution Article I.)

### Implementation for User Story 2

- [x] T015 [US2] Define the `SlipImpact` result type (`baselineDuration`, `newDuration`, `movedMilestone`)
  and implement `slipImpact(tasks, precedences, taskId, newDuration)` in `packages/scheduling/src/cpm.ts`:
  compute `baselineDuration` via `criticalPath`; map over `tasks` to produce an adjusted array with
  `taskId`'s duration replaced (non-destructive — caller input not mutated, FR-010); compute the new project
  duration via `criticalPath`; return `{ baselineDuration, newDuration, movedMilestone: newDuration !== baselineDuration }`.
  (FR-009, FR-010.)
- [x] T016 [US2] Run the named invariant test (T014) green; confirm a cyclic network propagates the
  `criticalPath` throw through `slipImpact` (no hang). Keep typecheck/lint/build green.

**Checkpoint**: Slip risk is computable and proven by the CRITICAL-PATH invariant — the product's headline
"will this estimate change move the deadline?" signal.

---

## Phase 4: User Story 3 - Drive the schedule from `depends_on` edges (Priority: P2)

**Goal**: Add `fromDependsOn(edges)` mapping each `depends_on` edge `{ from, to }` to a precedence
`{ predecessor: to, successor: from }`, so a graph-backed caller can feed the CPM engine directly with the
dependency direction inverted correctly (the depended-upon task precedes the dependent task).

**Independent Test**: `fromDependsOn([{ from: 'X', to: 'Y' }])` returns exactly
`[{ predecessor: 'Y', successor: 'X' }]`.

**Depends on**: US1 — its output is consumed by `criticalPath`.

### Tests for User Story 3 (written FIRST, must FAIL before implementation)

- [x] T017 [P] [US3] Add a `fromDependsOn` direction unit test in `packages/scheduling/src/cpm.unit.test.ts`:
  `fromDependsOn([{ from: 'X', to: 'Y' }])` equals `[{ predecessor: 'Y', successor: 'X' }]`. (FR-011; SC-004.)

### Implementation for User Story 3

- [x] T018 [US3] Implement `fromDependsOn(edges)` in `packages/scheduling/src/cpm.ts`: map each
  `{ from, to }` edge to `{ predecessor: edge.to, successor: edge.from }` (inverting direction so `to` — the
  depended-upon task — is scheduled before `from`). (FR-011; SC-004.)
- [x] T019 [US3] Run the US3 unit test (T017) green; keep typecheck/lint/build green.

**Checkpoint**: A caller holding the graph's `depends_on` edges can convert them and run the full CPM engine
over the real dependency structure.

---

## Phase 5: Polish & Gate

**Purpose**: Final verification and gate-green sign-off for the merged package.

- [x] T020 Confirm `cpm.ts` carries clear doc comments on `criticalPath` (Kahn + forward/backward pass, cycle
  → throw), `fromDependsOn` (direction semantics), and `slipImpact` (baseline vs. recomputed, milestone move)
  for downstream consumers.
- [x] T021 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` and
  `invariants` projects, confirming `packages/scheduling/src/cpm.unit.test.ts` and
  `packages/scheduling/src/critical-path.invariant.test.ts` are green before the `--no-ff` merge to `main`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — scaffolds the package.
- **US1 (Phase 2, P1, MVP)**: Depends on Setup. `criticalPath` is the foundation; US2 and US3 both consume it.
- **US2 (Phase 3, P1)**: Depends on US1 — `slipImpact` calls `criticalPath` twice. Carries the NAMED
  CRITICAL-PATH invariant.
- **US3 (Phase 4, P2)**: Depends on US1 — `fromDependsOn`'s output is fed into `criticalPath`. Independent of
  US2.
- **Polish (Phase 5)**: Depends on all stories complete.

### User Story Dependencies

- **US1 (P1)**: Standalone after Setup; the hard prerequisite of US2 and US3.
- **US2 (P1)**: After US1; reuses `criticalPath` unchanged.
- **US3 (P2)**: After US1; independent of US2. Shares the `cpm.ts` and `cpm.unit.test.ts` files with US1/US2,
  so its edits are serialized against them.

### Within Each User Story

- Tests (T005/T006, T014, T017) were written before their implementation tasks and failed first.
- Types before the function that returns them (T007 before T008–T011; T015's `SlipImpact` before its return).
- Cycle detection (T009) is in place before the passes (T010) so the algorithm cannot loop on a cyclic input.

### Parallel Opportunities

- **Setup**: T002 (`tsconfig.json`) and T003 (`tsup.config.ts`) touch different files — parallel ([P]).
- **US1 tests**: T005 and T006 are independent assertions in `cpm.unit.test.ts` — written together ([P]).
- **US3 test**: T017 ([P]) is independent of the US1/US2 assertions in the same unit file but, sharing
  `cpm.unit.test.ts`, is serialized against concurrent edits to that file.
- All of `cpm.ts` (`criticalPath`, `slipImpact`, `fromDependsOn`) lives in one file, so the implementation
  tasks (T007–T011, T015, T018) are serialized against each other.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 US1.
2. STOP and VALIDATE: `criticalPath` returns the correct duration/slack/critical set for a DAG and throws on a
   cycle.
3. The CPM engine is usable — any caller can schedule a task network in memory.

### Incremental Delivery

1. Setup → package scaffolded.
2. US1 → `criticalPath` (MVP: schedule a network).
3. US2 → `slipImpact` (slip risk; the CRITICAL-PATH invariant).
4. US3 → `fromDependsOn` (drive the engine from `depends_on` edges).

### Named Safety Invariant

**CRITICAL-PATH** — proven in `packages/scheduling/src/critical-path.invariant.test.ts` (T014, Vitest
`invariants` project): a critical task's slip moves the milestone, a non-critical task's slip within slack
does not, and a dependency cycle errors instead of looping forever. (Constitution Article I.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature is a **new pure-domain package** — no app, no route, no UI, no migration, no persistence. Its
  only dependency is `@novaflow/shared-kernel` (for `ValidationFailedError`).
- No `integration` test ships — there is nothing DB- or HTTP-backed to integrate; the package is exercised
  in-memory by the `unit` and `invariants` projects.
- `slipImpact` has no production caller yet; wiring this engine to a scheduling route and a CPM dashboard (over
  the live `depends_on` edges read via `GET /v1/edges`) is a separate downstream epic.
- All boxes are checked because the feature is built and merged on `main` (commit `48e517e`).
