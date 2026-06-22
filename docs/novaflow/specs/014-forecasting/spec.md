# Feature Specification: Monte Carlo Completion Forecasting

**Feature Branch**: `014-forecasting`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Monte Carlo completion forecasting — `@novaflow/forecasting`, a pure, no-ML, fully explainable package that turns the project's deliberate no-AI stance into a feature. Forecast P50/P85 periods-to-complete a backlog by sampling historical throughput with replacement, plus cycle-time and throughput summary statistics. (Art. I, PRD §9.5.)"

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow takes a deliberate no-AI / no-ML stance: forecasts must be explainable, reproducible, and
  auditable, not the output of an opaque model. This package delivers a probabilistic completion
  forecast the classic Monte Carlo way — resample the team's own past throughput and count the periods
  it takes to burn down a backlog — so the answer is a distribution the team can read and trust, with a
  seeded RNG that makes any single result reproducible. It is a pure domain package: no I/O, no storage,
  no framework, no graph dependency beyond the shared-kernel error type.
-->

### User Story 1 - Forecast periods-to-complete a backlog from history (Priority: P1)

A planner (or any internal consumer: a roadmap view, a slip-risk panel, a future dashboard) has a
backlog of N remaining items and the team's empirical throughput history — how many items were
completed in each of the past periods. They want a probabilistic answer to "how many more periods
until this is done?" expressed as a P50 (typical) and P85 (conservative) figure, plus the full
distribution behind those numbers — without an opaque model, and reproducibly so the same inputs always
yield the same forecast.

**Why this priority**: This is the package's reason to exist and the PRD §9.5 deliverable — turning the
no-AI stance into a shippable, explainable forecasting capability. The percentile and summary helpers
exist to support it; everything else in the package is in service of this story.

**Independent Test**: Call `monteCarloCompletion({ backlog, throughputSamples, random })` with a backlog,
at least ten throughput samples, and a seeded RNG; confirm it returns `{ p50, p85, runs, samplesUsed,
distribution }`, that `p85 >= p50`, that the same seed yields identical `p50`/`p85` on a second call, and
that a larger backlog never yields a smaller `p50`.

**Acceptance Scenarios**:

1. **Given** a backlog of 50 and ten throughput samples `[1,2,3,4,5,2,3,4,1,3]` with a seeded RNG,
   **When** `monteCarloCompletion` is called, **Then** it returns a `Forecast` with numeric `p50` and
   `p85` periods, `runs` equal to the run count used (default 1000), `samplesUsed` equal to 10, and a
   `distribution` histogram mapping each observed period-count to the number of runs that produced it.
2. **Given** the same backlog, samples, and seed, **When** `monteCarloCompletion` is called twice,
   **Then** both calls return identical `p50` and `p85` (reproducible under a seeded RNG).
3. **Given** a fixed sample set and seed, **When** the forecast is computed for a backlog of 10 and again
   for a backlog of 100, **Then** the larger backlog's `p50` is greater than or equal to the smaller
   backlog's `p50` (monotonic in backlog size).
4. **Given** any valid forecast, **When** the result is inspected, **Then** `p85 >= p50` (the
   conservative percentile is never optimistic relative to the typical one).
5. **Given** an explicit `runs` count, **When** `monteCarloCompletion` is called with it, **Then** that
   many simulation runs are performed and reported in `runs`; omitting it defaults to 1000.

---

### User Story 2 - Summarize cycle time and throughput (Priority: P2)

A consumer holding a set of observed cycle times (how long items took) or per-period completion counts
wants quick summary statistics — the median and tail percentiles of cycle time, and the mean
throughput — to display alongside or feed into the completion forecast.

**Why this priority**: Supporting analytics around the headline forecast. Independently useful (a panel
can show p50/p85/p95 cycle time without running a simulation) but secondary to Story 1.

**Independent Test**: Call `cycleTimeStats([...])` and confirm it returns ordered `p50 <= p85 <= p95`
with the correct `count`; call `throughputAverage([...])` and confirm it returns the arithmetic mean,
and `0` for an empty array.

**Acceptance Scenarios**:

1. **Given** ten cycle-time values, **When** `cycleTimeStats` is called, **Then** it returns
   `{ p50, p85, p95, count }` with `count` equal to the number of values and `p50 <= p85 <= p95`.
2. **Given** an unsorted input, **When** `cycleTimeStats` is called, **Then** it sorts internally so the
   percentiles are computed on ascending order regardless of input order.
3. **Given** per-period completion counts `[2, 4]`, **When** `throughputAverage` is called, **Then** it
   returns the mean `3`.
4. **Given** an empty array, **When** `throughputAverage` is called, **Then** it returns `0` (no division
   by zero).
5. **Given** a sorted array and a percentile `p`, **When** `percentile(sorted, p)` is called, **Then** it
   returns the nearest-rank value (rank = `ceil(p * N)`, 1-based, clamped to `[1, N]`); `p = 0` returns
   the minimum and `p = 1` the maximum.

---

### Edge Cases

- **Too little history**: `monteCarloCompletion` called with fewer than ten throughput samples throws a
  `ValidationFailedError` (it refuses to forecast on insufficient data) rather than returning a
  low-confidence number.
- **Degenerate history (all zeros)**: if no throughput sample is positive, the burn-down loop would never
  terminate; `monteCarloCompletion` detects this and throws a `ValidationFailedError` instead of looping
  forever.
- **Pathological draws / non-terminating runs**: each simulation run is additionally bounded by a safety
  bound of `backlog + 1000` periods, so even an unexpected input cannot spin a run indefinitely.
- **Empty percentile input**: `percentile` on an empty array throws a `RangeError`.
- **Out-of-range percentile**: `percentile` with `p` outside `[0, 1]` or `NaN` throws a `RangeError`.
- **Empty throughput for the mean**: `throughputAverage([])` returns `0` rather than `NaN`.
- **Zero backlog**: a backlog already at or below zero completes in zero periods (the burn-down loop's
  `remaining > 0` guard does not execute), which the monotonicity property accommodates.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide `monteCarloCompletion(input)` that forecasts how many periods are
  needed to burn down a `backlog`, returning a `Forecast` with `p50`, `p85`, `runs`, `samplesUsed`, and a
  `distribution` histogram.
- **FR-002**: The forecast MUST be produced by Monte Carlo simulation that samples the empirical
  `throughputSamples` with replacement — no ML model, fully explainable from the team's own history.
- **FR-003**: The forecast MUST be reproducible: when an injectable seeded RNG (`random: () => number` in
  `[0, 1)`) is supplied, identical inputs MUST yield identical `p50` and `p85`. The RNG defaults to
  `Math.random` when not supplied.
- **FR-004**: The number of simulation `runs` MUST be configurable via `input.runs` and MUST default to
  1000; the returned `runs` MUST report the count actually performed.
- **FR-005**: `monteCarloCompletion` MUST reject insufficient history by throwing `ValidationFailedError`
  when fewer than ten throughput samples are provided.
- **FR-006**: `monteCarloCompletion` MUST reject degenerate history by throwing `ValidationFailedError`
  when no throughput sample is positive (which would otherwise loop forever).
- **FR-007**: Each simulation run MUST be bounded by a safety bound of `backlog + 1000` periods so no run
  can iterate indefinitely.
- **FR-008**: The returned `p85` MUST be greater than or equal to `p50`, and the forecast MUST be
  monotonic in backlog size (a larger backlog never produces a smaller `p50` under the same seed and
  samples) — the named FORECAST safety invariant.
- **FR-009**: The system MUST provide `percentile(sorted, p)` computing the nearest-rank percentile
  (`rank = ceil(p * N)`, 1-based, clamped to `[1, N]`) over an ascending-sorted array, throwing a
  `RangeError` on an empty array or a `p` outside `[0, 1]` / `NaN`.
- **FR-010**: The system MUST provide `cycleTimeStats(cycleTimes)` returning `{ p50, p85, p95, count }`,
  sorting its input internally so percentiles are computed on ascending order.
- **FR-011**: The system MUST provide `throughputAverage(perPeriodCompleted)` returning the arithmetic
  mean, and `0` for an empty array (no division by zero, never `NaN`).
- **FR-012**: The package MUST be a pure domain library — no I/O, no storage, no framework, no graph
  dependency — depending only on `@novaflow/shared-kernel` for the `ValidationFailedError` type, and MUST
  export its public surface from `index.ts`.

### Key Entities *(include if feature involves data)*

- **ForecastInput**: the simulation input — `backlog` (items remaining), `throughputSamples` (the
  empirical per-period completion history), optional `runs` (default 1000), and optional `random` (a PRNG
  returning a float in `[0, 1)`, default `Math.random`).
- **Forecast**: the simulation result — `p50` and `p85` (periods-to-complete at the 50th/85th
  percentile), `runs` (simulation runs performed), `samplesUsed` (number of throughput samples), and
  `distribution` (a histogram mapping period-count to how many runs produced it).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a backlog of at least one item and ten or more throughput samples, `monteCarloCompletion`
  returns a complete `Forecast` (`p50`, `p85`, `runs`, `samplesUsed`, `distribution`) in 100% of valid
  calls.
- **SC-002**: For any fixed inputs and a fixed seed, two `monteCarloCompletion` calls produce identical
  `p50` and `p85` in 100% of cases (reproducibility).
- **SC-003**: `p85 >= p50` holds for 100% of forecasts, and a larger backlog yields a `p50` no smaller
  than that of a smaller backlog under the same seed and samples (monotonicity).
- **SC-004**: 100% of calls with fewer than ten samples, and 100% of calls with no positive sample, throw
  `ValidationFailedError` rather than returning a number or looping.
- **SC-005**: `cycleTimeStats` returns `p50 <= p85 <= p95` with the correct `count`, and
  `throughputAverage` returns the exact mean (and `0` for an empty array), in 100% of calls.

## Assumptions

- A "period" is whatever unit the throughput history is expressed in (sprint, week, day); the package is
  unit-agnostic and treats each sample as one period's completed-item count.
- The throughput history is the empirical basis for the forecast — the package samples it with
  replacement and does not weight, decay, or otherwise adjust samples; consumers supply the history they
  want resampled.
- The minimum-history threshold is ten samples; this is a fixed package-level guard, not configurable.
- The default run count (1000) and the per-run safety bound (`backlog + 1000`) are package-internal
  constants; consumers may override the run count via `input.runs` but not the safety bound.
- The package is pure and synchronous — it performs no I/O and reads no storage; persistence, scheduling,
  and presentation of forecasts belong to consumers, not to this package.
- Reproducibility relies on the consumer passing a seeded RNG; with the default `Math.random`, results
  are correct but not reproducible across calls (by design).
- Safety invariant guarding this feature: **FORECAST** — the forecast is reproducible under a seeded RNG,
  `p85 >= p50`, monotonic in backlog, and rejects insufficient/degenerate history (constitution
  Principle I). Proven by the package's own named invariant test.
