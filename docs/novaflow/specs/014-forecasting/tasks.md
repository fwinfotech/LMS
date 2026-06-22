# Tasks: Monte Carlo Completion Forecasting

**Feature Branch**: `014-forecasting`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20)

**Input**: Design documents from `/specs/014-forecasting/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is **FORECAST**
— reproducible under a seeded RNG, `p85 >= p50`, monotonic in backlog, and rejects insufficient/degenerate
history (constitution Principle I), proven by `packages/forecasting/src/forecast.invariant.test.ts`. This
pure package has no I/O surface, so no DB-backed integration project applies.

**Organization**: Tasks are grouped by user story so each story is independently testable. US1 (the Monte
Carlo completion forecast) is the MVP and the package's reason to exist. US2 (cycle-time and throughput
summary statistics) layers supporting analytics on the same `forecast.ts`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the new pure domain package with the monorepo's standard build/typecheck/lint
wiring before any logic is written. No app, route, or migration is involved.

- [x] T001 Create `packages/forecasting/package.json` as `@novaflow/forecasting` (private, ESM `type:
  module`, `exports`/`main`/`types` → `dist`), with scripts `typecheck` (`tsc --noEmit`), `lint`
  (`eslint src`), `build` (`tsup`), and the single dependency `@novaflow/shared-kernel` at
  `workspace:*`.
- [x] T002 [P] Create `packages/forecasting/tsconfig.json` extending `../../tsconfig.base.json` with
  `include: ["src"]` (inherits strict + `noUncheckedIndexedAccess`).
- [x] T003 [P] Create `packages/forecasting/tsup.config.ts`: entry `src/index.ts`, format `esm`, `dts`,
  `clean`, `sourcemap`, target `node20`.

**Checkpoint**: The package builds, typechecks, and lints empty — the standard NovaFlow package shell is
in place.

---

## Phase 2: Foundational (Shared Helper)

**Purpose**: Implement the nearest-rank `percentile` primitive that BOTH the Monte Carlo forecast (US1)
and the cycle-time summary (US2) depend on. No user-story logic begins until this primitive exists.

**⚠️ CRITICAL**: `monteCarloCompletion` and `cycleTimeStats` both compute their percentiles through this
one function — it is shared foundation.

- [x] T004 Implement `percentile(sorted, p)` in `packages/forecasting/src/forecast.ts`: nearest-rank
  method (`rank = ceil(p * N)`, 1-based, clamped to `[1, N]`) over an ascending-sorted array; throw a
  `RangeError` on an empty array or a `p` outside `[0, 1]` / `NaN`; guard the indexed read so
  `noUncheckedIndexedAccess` is satisfied. (FR-009.)

**Checkpoint**: `percentile` exists and typechecks; both user stories can build on it.

---

## Phase 3: User Story 1 - Forecast periods-to-complete a backlog from history (Priority: P1) 🎯 MVP

**Goal**: Provide `monteCarloCompletion(input)` — a pure, no-ML Monte Carlo simulation that resamples the
team's empirical throughput history with replacement to forecast P50/P85 periods-to-complete a backlog,
returning the full distribution, reproducible under an injectable seeded RNG, and rejecting
insufficient/degenerate history.

**Independent Test**: Call `monteCarloCompletion({ backlog: 50, throughputSamples: [1,2,3,4,5,2,3,4,1,3],
random: mulberry32(42) })`; confirm `{ p50, p85, runs, samplesUsed, distribution }`, `p85 >= p50`,
identical results on a second seeded call, a larger backlog never yields a smaller `p50`, and that <10 or
all-zero samples throw `ValidationFailedError`.

### Tests for User Story 1 ⚠️ (the named safety invariant)

- [x] T005 [US1] **NAMED SAFETY INVARIANT — FORECAST**: author
  `packages/forecasting/src/forecast.invariant.test.ts` with a seeded `mulberry32` RNG proving:
  (a) reproducible — two seeded calls return identical `p50`/`p85`; (b) `p85 >= p50`; (c) monotonic — a
  backlog of 100 has `p50 >= ` that of a backlog of 10 under the same seed; (d) throws
  `ValidationFailedError` for fewer than ten samples; (e) throws `ValidationFailedError` when no sample is
  positive. (FR-003, FR-005, FR-006, FR-008; Principle I.)

### Implementation for User Story 1

- [x] T006 [US1] Define the `ForecastInput` and `Forecast` interfaces in
  `packages/forecasting/src/forecast.ts`: `ForecastInput` = `{ backlog, throughputSamples, runs?,
  random? }`; `Forecast` = `{ p50, p85, runs, samplesUsed, distribution }`. (spec Key Entities.)
- [x] T007 [US1] Implement `monteCarloCompletion(input)` in `packages/forecasting/src/forecast.ts`:
  default `runs` to 1000 and `random` to `Math.random` (FR-004, FR-003); throw `ValidationFailedError`
  (from `@novaflow/shared-kernel`) when `throughputSamples.length < 10` (FR-005) or when no sample is
  positive (FR-006); for each run, draw a sample by index `floor(random() * sampleCount)`, decrement
  `remaining`, count `periods`, bounded by a `backlog + 1000` safety bound (FR-002, FR-007); accumulate a
  `distribution` histogram; sort the per-run periods and return `percentile(..., 0.5)` / `percentile(...,
  0.85)` as `p50`/`p85` with `runs` and `samplesUsed` (FR-001, FR-008). Guard the indexed sample read
  (`?? 0`) for `noUncheckedIndexedAccess`.
- [x] T008 [US1] Run the invariant test (T005) green and confirm typecheck/lint/build pass for the
  package.

**Checkpoint**: `monteCarloCompletion` is live — reproducible, monotonic, bounded, and validating — the
MVP and the PRD §9.5 no-AI forecasting deliverable.

---

## Phase 4: User Story 2 - Summarize cycle time and throughput (Priority: P2)

**Goal**: Provide `cycleTimeStats` (p50/p85/p95 of observed cycle times) and `throughputAverage` (mean
per-period completion, `0` for empty) as supporting analytics over the same `percentile` primitive.

**Independent Test**: `cycleTimeStats([5,1,3,2,4,6,8,7,10,9])` returns `count = 10` with `p50 <= p85 <=
p95`; `throughputAverage([2,4])` returns `3` and `throughputAverage([])` returns `0`.

### Tests for User Story 2

- [x] T009 [P] [US2] Author `packages/forecasting/src/forecast.unit.test.ts`: `percentile` nearest-rank
  values, extreme clamping (`p=0`→min, `p=1`→max), and empty-array `RangeError` (FR-009); `cycleTimeStats`
  returns the expected `count` and ordered `p50 <= p85 <= p95` (FR-010); `throughputAverage` computes the
  mean and returns `0` for an empty array (FR-011).

### Implementation for User Story 2

- [x] T010 [US2] Implement `cycleTimeStats(cycleTimes)` in `packages/forecasting/src/forecast.ts`: sort a
  copy ascending and return `{ p50, p85, p95, count }` via `percentile`. (FR-010.)
- [x] T011 [US2] Implement `throughputAverage(perPeriodCompleted)` in
  `packages/forecasting/src/forecast.ts`: return `0` for an empty array, else the arithmetic mean
  (FR-011).
- [x] T012 [US2] Run the unit test (T009) green and confirm typecheck/lint/build pass for the package.

**Checkpoint**: Cycle-time and throughput summaries are available alongside the headline forecast.

---

## Phase 5: Package Wiring & Gate

**Purpose**: Expose the public surface and prove the whole package green under the hard gate.

- [x] T013 Create `packages/forecasting/src/index.ts` re-exporting the public surface:
  `export * from './forecast'` (`percentile`, `monteCarloCompletion`, `cycleTimeStats`,
  `throughputAverage`, and the `ForecastInput` / `Forecast` types). (FR-012.)
- [x] T014 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects at repo root, confirming `@novaflow/forecasting` is green
  (the `invariants` project picks up `forecast.invariant.test.ts`; the `unit` project picks up
  `forecast.unit.test.ts`; `integration` passes with no tests for this package).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. T004 (`percentile`) BLOCKS both `monteCarloCompletion`
  (US1) and `cycleTimeStats` (US2).
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (uses `percentile`).
- **User Story 2 (Phase 4, P2)**: Depends on Foundational (uses `percentile`); independent of US1 — both
  add sibling functions to the same `forecast.ts`.
- **Wiring & Gate (Phase 5)**: Depends on all desired stories being complete.

### User Story Dependencies

- **US1 (P1)**: Standalone after Foundational. The package's reason to exist and the MVP.
- **US2 (P2)**: Standalone after Foundational. Supporting analytics; shares only the `percentile` helper
  and the `forecast.ts` file with US1.

### Within Each User Story

- The named FORECAST invariant test (T005) is the proof of US1's correctness/termination properties.
- Interfaces (T006) before the simulation (T007); both functions land in the same `forecast.ts`.
- `percentile` (T004) before everything that computes a percentile.

### Parallel Opportunities

- **Setup**: T002 and T003 run in parallel ([P]); T001 is the package manifest.
- **US1 vs US2**: both extend `packages/forecasting/src/forecast.ts`, so their implementation tasks
  (T006/T007 and T010/T011) serialize against that one file; their test files
  (`forecast.invariant.test.ts` and `forecast.unit.test.ts`) are independent and can be authored in
  parallel ([P]).

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational (`percentile`) → Phase 3 US1 (`monteCarloCompletion`).
2. STOP and VALIDATE: the FORECAST invariant is green — reproducible, `p85 >= p50`, monotonic, rejects
   insufficient/degenerate history.
3. Ship — the no-AI completion forecast (PRD §9.5) is available to any consumer.

### Incremental Delivery

1. Setup + Foundational → `percentile` ready.
2. US1 → invariant green → ship (Monte Carlo completion forecast).
3. US2 → unit green → ship (cycle-time / throughput summaries).
4. Wiring + full gate → `@novaflow/forecasting` exported and gate-green.

### Named Safety Invariant

**FORECAST** — reproducible under a seeded RNG, `p85 >= p50`, monotonic in backlog, and rejects
insufficient/degenerate history — proven by
`packages/forecasting/src/forecast.invariant.test.ts` (constitution Principle I).

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature is a single new pure package: NO app, NO route, NO migration, NO schema, NO new
  architectural pattern; its only dependency is `@novaflow/shared-kernel` (`ValidationFailedError`).
- No DB-backed integration test exists or is needed — the package performs no I/O.
- Reproducibility is achieved via an injectable `random: () => number` port; tests inject a seeded
  `mulberry32` PRNG.
- Keep the gate green; the package was built and merged green under the full Vitest + turbo gate.
