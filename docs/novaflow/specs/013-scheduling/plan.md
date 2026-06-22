# Implementation Plan: Living Critical Path (CPM) & Slip Risk

**Branch**: `013-scheduling` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/013-scheduling/spec.md`

**Note**: As-built plan, backfilled 2026-06-20 from the merged code on `main` (commit `48e517e`,
`013-scheduling: living critical path (CPM) + slip risk`). It describes what was actually built.

## Summary

Build `@novaflow/scheduling` — a **pure** domain package that computes the Critical Path Method (CPM) over a
task dependency network and reports slip risk. NovaFlow roadmap §013 / PRD §8.4; Constitution Article I (a
project's finish date is a derived property of the dependency graph + estimates, computed not stored). The
package is three small functions in one file (`cpm.ts`), exported through a single barrel (`index.ts`):

1. **`criticalPath(tasks, precedences)` (P1)** — topologically orders the precedence DAG with Kahn's
   algorithm, runs a forward pass (earliest start/finish) and a backward pass (latest finish/start), and
   returns the project `duration`, per-task `schedule` of `{ es, ef, ls, lf, slack }`, and the `critical`
   set (slack 0, in topological order). A cycle (Kahn leaves nodes unvisited) throws `ValidationFailedError`
   — detected, never looped over.
2. **`slipImpact(tasks, precedences, taskId, newDuration)` (P1)** — the slip-risk signal. It calls
   `criticalPath` for the baseline, applies the new duration non-destructively (maps over `tasks`), calls
   `criticalPath` again, and returns `{ baselineDuration, newDuration, movedMilestone }` where
   `movedMilestone === (newDuration !== baselineDuration)`. It inherits cycle detection from `criticalPath`.
3. **`fromDependsOn(edges)` (P2)** — the graph adapter. Maps each `depends_on` edge `{ from, to }`
   ("from depends on to") to a precedence `{ predecessor: to, successor: from }`, inverting the direction so
   the depended-upon task is scheduled first.

**Technical approach**: a new framework-agnostic package under `packages/scheduling`. No persistence, no
HTTP, no UI, no graph repository. Its only runtime dependency is `@novaflow/shared-kernel` (for
`ValidationFailedError`/`VALIDATION_FAILED`). It builds to ESM with declarations via `tsup` (target node20),
typechecks under the strict base config, and ships its proof — the named **CRITICAL-PATH** invariant test
(`critical-path.invariant.test.ts`) plus a unit test (`cpm.unit.test.ts`). It is consumed by no other package
yet (a scheduling route / CPM dashboard is a downstream epic); this slice delivers the correct, tested
computation engine.

## Technical Context

**Language/Version**: TypeScript (strict, `tsconfig.base.json`) on Node, per the locked stack. Build target
`node20`.

**Primary Dependencies**: `@novaflow/shared-kernel` (`workspace:*`) — the sole runtime dependency, used only
for `ValidationFailedError` (which maps to `VALIDATION_FAILED` / 422). No other NovaFlow package, no graph
repository, no Fastify, no React — this is a pure domain library. Dev/build tooling: `tsup` (ESM bundle +
`dts`), `tsc` (typecheck), `eslint` (lint), Vitest (test).

**Storage**: None. The package stores nothing and reads nothing; tasks, precedences, and `depends_on` edges
are supplied in-memory by the caller. No table, no migration, no schema change.

**Testing**: Vitest projects — `unit` (`cpm.unit.test.ts`: `criticalPath` duration/slack/critical for a DAG;
`fromDependsOn` direction; cycle → throw) and `invariants` (`critical-path.invariant.test.ts`: the named
CRITICAL-PATH safety property over `slipImpact`). No `integration` test ships here — there is nothing DB- or
HTTP-backed to integrate; the package is exercised entirely in-memory.

**Target Platform**: Node (ESM, target node20). The package is also browser-safe (no Node built-ins, no
I/O) — the frontend reports note the CPM package is "browser-safe and ready" for a future dashboard — but it
is built and gated as a node ESM library.

**Project Type**: Pure domain library (one of the `packages/*` shared cores), framework-agnostic, reusable by
web and mobile per Principle X.

**Performance Goals**: `criticalPath` is `O(V + E)` over the task/precedence network — Kahn's topological
sort plus one forward and one backward pass, each linear. `slipImpact` is two `criticalPath` runs. No
per-feature latency target beyond linear-time computation and finite-time cycle detection (no hang).

**Constraints**: Pure (no side effects, no I/O); non-destructive (`slipImpact` does not mutate the caller's
`tasks`); cycles are detected and surfaced as `ValidationFailedError`, never computed over or looped on;
strict TypeScript with `readonly` inputs at the API boundary.

**Scale/Scope**: Small — three exported functions, five exported types, ~219 lines in `cpm.ts`, one barrel,
one unit test, one invariant test, and the package manifest/config. No new dependency beyond shared-kernel.

## Constitution Check

*GATE: re-checked against the as-built code. Only the principles this feature genuinely touches are listed;
each PASSES.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. This feature computes a *derived* property of
  the dependency graph (the project finish date / critical path) rather than denormalizing or storing it, and
  it treats dependency cycles the constitution's way: **detected, not stored / not computed over** —
  `criticalPath` throws `ValidationFailedError` when Kahn's algorithm cannot order the graph
  (`cpm.ts:99-103`). The feature ships its own named safety property: the **CRITICAL-PATH** invariant
  (`packages/scheduling/src/critical-path.invariant.test.ts`) proves that raising a critical task's estimate
  moves the milestone, raising a non-critical task within its slack does not, and a cycle errors instead of
  looping forever. `fromDependsOn` maps the graph's only dependency model (`depends_on` edges) into the CPM
  precedences, with the dependency direction inverted correctly.
- **IX. API & error discipline** — PASS (at the domain-error layer). Bad input — a dependency cycle — produces
  a typed, machine-readable domain error (`ValidationFailedError` → code `VALIDATION_FAILED`, HTTP 422 when
  surfaced by a route), never a thrown-string or an unbounded loop. The error type is the shared-kernel one
  that every NovaFlow route already maps to the `{ error: { code } }` envelope, so when a future scheduling
  route consumes this package a cyclic network becomes a clean 422, not a 500.
- **X. Clean / hexagonal architecture** — PASS. The package is pure domain logic with **no infrastructure
  dependency** — its only import is `@novaflow/shared-kernel` for the error type; no Fastify, no `pg`, no
  React, no Node I/O. The CPM computation lives in a framework-agnostic `packages/*` library reusable by web
  and mobile (it is browser-safe), exactly the "shared core, thin shells" shape Principle X prescribes.
  Strict TypeScript with `readonly` inputs at the boundary; built and gated (typecheck, lint, build, Vitest).

**Named safety-invariant test**: this feature **does** ship its own —
`packages/scheduling/src/critical-path.invariant.test.ts` (the **CRITICAL-PATH** invariant, in the Vitest
`invariants` project). It is the trust spine the gate enforces, alongside `cpm.unit.test.ts` in the `unit`
project.

Not touched by this feature (no gate impact): II Multi-tenancy (no rows, no `workspace_id` — pure in-memory
computation), III Authorization (no protected action, no route), IV CRDT correctness (no collaborative ops),
V Temporal/append-only (no `crdt_ops`/`audit_log`), VI Idempotency (no write), VII Sandbox & egress (no
untrusted code, no network), VIII Privacy & E2EE (no personal data). This is a pure math package; those
principles will engage when a route/UI consumes it in a later epic.

## Project Structure

### Documentation (this feature)

```text
specs/013-scheduling/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/ — no open research question, no schema, no HTTP contract. The
data shapes are the exported TypeScript interfaces in `cpm.ts` and the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths from the git diff

```text
packages/scheduling/
├── package.json                          # NEW: @novaflow/scheduling, private ESM pkg; dep
│                                         #   @novaflow/shared-kernel (workspace:*); scripts
│                                         #   typecheck / lint / build (tsup)
├── tsconfig.json                         # NEW: extends ../../tsconfig.base.json, include ["src"]
├── tsup.config.ts                        # NEW: ESM bundle, dts, clean, sourcemap, target node20
└── src/
    ├── index.ts                          # NEW: barrel — export * from './cpm'
    ├── cpm.ts                            # NEW: the engine — Task/Precedence/TaskSchedule/CpmResult/
    │                                     #   SlipImpact types; criticalPath (Kahn topo-sort +
    │                                     #   forward/backward pass, cycle → ValidationFailedError);
    │                                     #   fromDependsOn (depends_on → precedence); slipImpact
    ├── cpm.unit.test.ts                  # NEW (unit project): criticalPath duration/slack/critical
    │                                     #   for a DAG; fromDependsOn direction; cycle → throw
    └── critical-path.invariant.test.ts   # NEW (invariants project): NAMED SAFETY INVARIANT
                                          #   CRITICAL-PATH — critical slip moves milestone, slack
                                          #   slip does not, cycle errors (no infinite loop)

pnpm-lock.yaml                            # CHANGED: lockfile entry for the new package
```

**Structure Decision**: A **new** `packages/scheduling` pure-domain library. No app, no route, no UI, no
migration is added — the feature is computation only. It follows the standard NovaFlow package shape
(`package.json` + `tsconfig.json` extending the strict base + `tsup.config.ts` + `src/index.ts` barrel) and
sits at the same architectural tier as the other `packages/*` shared cores. Its only dependency is
`@novaflow/shared-kernel`; it is consumed by no other package on `main` yet (a scheduling route / CPM
dashboard that wires it to the live `depends_on` edges is a separate downstream epic).

## Complexity Tracking

No constitutional deviations. The feature is a single small pure-domain package with one dependency
(`@novaflow/shared-kernel`), no persistence, no framework coupling, and a linear-time algorithm; it introduces
no new architectural pattern and no justified-complexity entry. Complexity Tracking is not applicable.
