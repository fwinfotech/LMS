# Implementation Plan: Monte Carlo Completion Forecasting

**Branch**: `014-forecasting` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/014-forecasting/spec.md`

## Summary

Ship `@novaflow/forecasting` — a pure, no-ML, fully explainable completion-forecasting package that turns
NovaFlow's deliberate no-AI stance into a feature (PRD §9.5). The headline capability is
`monteCarloCompletion`: it forecasts how many periods are needed to burn down a backlog by Monte Carlo
simulation that resamples the team's empirical throughput history with replacement, returning P50 and P85
periods-to-complete plus the full distribution histogram. The RNG is injectable so any single forecast is
reproducible under a seed. Two hard guards keep it honest and terminating: it requires at least ten
throughput samples and at least one positive sample (otherwise the burn-down loop could never end), and
each run is additionally capped by a `backlog + 1000` safety bound. The package also ships supporting
statistics — `percentile` (nearest-rank), `cycleTimeStats` (p50/p85/p95), and `throughputAverage`.

**Technical approach**: one new domain package, no infrastructure. The whole feature is `forecast.ts`
(pure functions), an `index.ts` barrel, and the standard package scaffolding (`package.json`,
`tsconfig.json`, `tsup.config.ts`). Its only dependency is `@novaflow/shared-kernel` for the
`ValidationFailedError` type, so a too-small/degenerate history surfaces as the same machine-readable
validation error the rest of the platform uses. The named safety invariant — **FORECAST** — is proven by
the package's own `forecast.invariant.test.ts`.

## Technical Context

**Language/Version**: TypeScript (strict, `noUncheckedIndexedAccess`) targeting Node 20 / ESM, per the
locked stack. Pure library — runs equally in the Node sync-server and the browser web client.

**Primary Dependencies**: `@novaflow/shared-kernel` (`ValidationFailedError` → `VALIDATION_FAILED`/422)
only. No Fastify, no `pg`, no graph-core, no React. Build tooling is `tsup` (ESM + dts); typecheck is
`tsc --noEmit`; lint is `eslint src`.

**Storage**: None. The package is pure and synchronous — it reads no database and performs no I/O. The
throughput history is passed in by the caller; persistence and presentation of forecasts belong to
consumers.

**Testing**: Vitest projects — `unit` (`forecast.unit.test.ts`: `percentile` nearest-rank/clamping/empty,
`cycleTimeStats` ordering and count, `throughputAverage` mean and empty case) and `invariants`
(`forecast.invariant.test.ts`: the named FORECAST invariant — reproducible under a seeded `mulberry32`
RNG, `p85 >= p50`, monotonic in backlog, and rejects fewer-than-ten / all-zero history). No DB-backed
integration test: there is no I/O surface to integrate.

**Target Platform**: Platform-agnostic TypeScript library consumed by Node (sync-server) and the browser
(web). No runtime of its own.

**Project Type**: Domain package (`packages/forecasting`) in the NovaFlow monorepo — pure functions, no
app, no route, no migration.

**Performance Goals**: A forecast is `runs` (default 1000) simulation runs, each a `while`-loop bounded by
`backlog + 1000` draws — O(runs x periods) integer arithmetic with no allocation in the hot path beyond
the per-run period count and the distribution histogram. No per-feature latency target beyond "completes
in bounded time for any input", which the safety bound and the positive-sample guard guarantee.

**Constraints**: No ML and no opaqueness — the forecast must be explainable from the team's own history
(Monte Carlo resampling, not a model). Reproducible under a seeded RNG. Must reject insufficient or
degenerate history rather than return a misleading number or loop forever. Strict TS with
`noUncheckedIndexedAccess` (hence the explicit `?? 0` / out-of-bounds guards on indexed reads).

**Scale/Scope**: Tiny, self-contained surface — one source file (`forecast.ts`, ~154 lines), one barrel,
four exported functions and two interfaces, two test files. No new app, route, migration, or schema.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. The constitution requires every feature to
  prove at least one safety property with a named invariant test. This feature ships its own:
  `packages/forecasting/src/forecast.invariant.test.ts` proves the **FORECAST** invariant — the forecast
  is reproducible under a seeded RNG (identical `p50`/`p85` for identical inputs), `p85 >= p50`, monotonic
  in backlog size, and rejects insufficient (<10 samples) and degenerate (no positive sample) history.
  This is a derived analytics package, so it touches no nodes/edges directly; the invariant it owns is the
  correctness-and-termination property of the forecast itself.
- **IX. API & error discipline** — PASS. Bad input is never a silent or undefined result: too-little or
  degenerate history throws `@novaflow/shared-kernel`'s `ValidationFailedError`, which maps to the
  platform's machine-readable `VALIDATION_FAILED`/422 code — the same error grammar consumers already
  unwrap. Out-of-range/empty inputs to `percentile` throw `RangeError`. No path returns `NaN` or an
  undefined number.
- **X. Clean / hexagonal architecture** — PASS. The forecasting logic is a framework-agnostic domain
  package with no infrastructure dependency (no I/O, no storage, no app coupling), reusable unchanged by
  both the web and the sync-server — exactly the "logic lives in shared packages" mandate. Strict
  TypeScript with `noUncheckedIndexedAccess`; the RNG is injected as a port-shaped `() => number` so the
  simulation is deterministic and testable without any global state.

Not touched by this feature (no gate impact): II Multi-tenancy, III Authorization, IV CRDT correctness,
V Temporal/append-only, VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE. This package owns no
workspace-scoped rows, no protected action, no collaborative ops, no audit/history mutation, no untrusted
code, and no personal-data path — it is a pure, stateless computation over caller-supplied numbers.

## Project Structure

### Documentation (this feature)

```text
specs/014-forecasting/
├── spec.md              # Feature spec (this as-built backfill)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/: no open research question, no persisted schema, and the two
data shapes — `ForecastInput`, `Forecast` — are TypeScript interfaces in `forecast.ts`, summarized in the
spec's Key Entities.)

### Source Code (repository root) — real monorepo paths

```text
packages/forecasting/
├── package.json                       # @novaflow/forecasting; dep: @novaflow/shared-kernel; tsup build
├── tsconfig.json                      # extends ../../tsconfig.base.json; include: src
├── tsup.config.ts                     # ESM + dts, target node20, clean, sourcemap
└── src/
    ├── forecast.ts                    # percentile, monteCarloCompletion, cycleTimeStats,
    │                                  #   throughputAverage + ForecastInput / Forecast interfaces
    ├── index.ts                       # barrel: export * from './forecast'
    ├── forecast.unit.test.ts          # unit: percentile, cycleTimeStats, throughputAverage
    └── forecast.invariant.test.ts     # NAMED INVARIANT (FORECAST): reproducible / p85>=p50 /
                                       #   monotonic / rejects insufficient & degenerate history
```

**Structure Decision**: A single new pure domain package, `packages/forecasting`, following the monorepo's
standard package scaffolding (`tsup` ESM build, `tsconfig` extending the base, Vitest via the root project
config). No app, route, migration, or schema is added. The package depends only on
`@novaflow/shared-kernel`, in line with Principle X (logic in framework-agnostic packages reused by web
and mobile/server) and the no-ML, fully-explainable stance of PRD §9.5.

## Complexity Tracking

No constitutional deviations. This feature is a self-contained pure package with a single external
dependency (`@novaflow/shared-kernel`) and ships its own named safety-invariant test. It introduces no new
architectural pattern, no migration, and no infrastructure. Complexity Tracking is therefore not
applicable.
