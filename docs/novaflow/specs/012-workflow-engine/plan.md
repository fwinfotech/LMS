# Implementation Plan: Workflow Engine — Sandboxed Code Steps with Hard Quotas

**Branch**: `012-workflow-engine` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/012-workflow-engine/spec.md`

**Status**: Built — as-built plan (backfilled 2026-06-20)

## Summary

Stand up `@novaflow/workflow-engine`, the enforcement core for the workflow sandbox SAFETY quotas that
Constitution Principle VII and PRD §8.3 require for author-supplied code steps — a PRD-flagged critical gap.
The package is a single framework-agnostic domain module (`runner.ts`) exporting two classes:

1. **`WorkflowRunner.run(step, quotas, egress)`** — runs a code step under a wall-clock budget
   (`Promise.race` against an injected `sleep`; an async runaway is quarantined with no output), a per-run
   `maxExternalCalls` cap, and a deny-by-default egress allow-list matched on the URL `host`. The step is
   handed a bounded `StepContext` (`fetchExternal` + `log`) and nothing else. Every outcome is captured in a
   structured `RunLog` (`steps`, `externalCalls`, `durationMs`, `status`, `error`); the runner never rejects.
   The clock, fetcher, and timeout `sleep` are injected through `RunnerDeps` so behavior is fully
   deterministic.
2. **`RateLimiter(maxPerWindow, windowMs, now)`** — a fixed-window counter (injected clock) for `runs/min`,
   admitting `maxPerWindow` acquisitions per window and resetting once `now()` advances past `windowMs`.

**Honest scope (carried straight from the commit and the runner's file-level comment)**: because the step
runs in-process on the same JS event loop, the wall-clock guard CANNOT preempt a synchronous infinite loop —
it covers ASYNC / IO-bound runaways, which is exactly what the invariant exercises. True CPU-bound /
memory isolation needs an out-of-process isolated runtime (isolate-vm or Deno isolates) and is a deliberate
follow-up, not implemented here. The named safety invariant — **SANDBOX-QUOTA** — proves the four properties
that this in-process enforcement core guarantees: runaway quarantine, deny-by-default egress (fetcher never
called), allowed egress, and per-run quota isolation.

**Technical approach**: one new leaf package, no route, no DB, no migration. The enforcement is pure
domain logic depending only on `@novaflow/shared-kernel` for the shared `QuotaExceededError`
(`QUOTA_EXCEEDED` / 429) and `ForbiddenError` (`FORBIDDEN` / 403) domain error types. Determinism is achieved
by injecting `now` / `fetcher` / `sleep`. Coverage is a Vitest `unit` suite plus the named `invariant` suite.

## Technical Context

**Language/Version**: TypeScript (strict) targeting Node 20 (`tsup` `target: 'node20'`), ESM (`"type":
"module"`), per the locked stack.

**Primary Dependencies**: `@novaflow/shared-kernel` (workspace) for the `QuotaExceededError` and
`ForbiddenError` domain error classes (from `packages/shared-kernel/src/errors.ts`); no other runtime
dependency. Web platform globals `URL`, `performance.now()`, and `setTimeout` are used directly (Node 20
provides all three). Build via `tsup` (ESM, `dts`, sourcemaps); types via `tsc --noEmit`.

**Storage**: None. This feature persists nothing — no table, no migration, no repository. The egress
allow-list and quotas are passed in per `run()`; the `RateLimiter` is an in-memory counter. Durable /
shared rate-limit storage is the caller's responsibility (out of scope here).

**Testing**: Vitest projects — `unit` (`packages/workflow-engine/src/runner.unit.test.ts`: successful run,
`maxExternalCalls` enforcement with a counting fetcher, `RateLimiter` window behavior) and `invariants`
(`packages/workflow-engine/src/sandbox-quota.invariant.test.ts`: the named SANDBOX-QUOTA invariant —
runaway quarantine, deny-by-default egress, allowed egress, per-run isolation). No DB-backed `integration`
suite is needed: the package has no infrastructure. All tests are deterministic via injected
`now` / `fetcher` / `sleep`.

**Target Platform**: Node 20 (the runtime any future workflow execution service runs on). The package is
runtime-agnostic domain code with no Fastify, no React, no `pg`.

**Project Type**: Single shared domain package in the NovaFlow monorepo (`packages/workflow-engine`),
consumed in the future by a workflow execution service. No app/UI surface in this feature.

**Performance Goals**: No throughput target for this enforcement core. The wall-clock guard adds one
`Promise.race` and one injected `sleep` per run; the egress check is an `Array.includes` on `allowedDomains`
plus a `new URL(...)` host parse per external call; the `RateLimiter` is O(1) per `tryAcquire`.

**Constraints**: Deny-by-default egress (nothing reachable unless allow-listed); runaways killed and
quarantined; quotas reuse shared-kernel domain errors with their machine-readable codes; the runner never
throws to the caller (every outcome is a structured `RunLog`); full determinism via injected clock / IO.
HONEST CONSTRAINT: in-process execution cannot preempt a synchronous loop — async-only runaway containment,
with isolation deferred to a follow-up runtime (Principle VII "isolate before exposing", stack rule "ports
before runtimes").

**Scale/Scope**: Small, self-contained: one source module (`runner.ts`, 210 lines), a one-line barrel
(`index.ts`), package/build/tsconfig scaffolding, and two test files. 429 lines total added.

## Constitution Check

*GATE: re-checked against the as-built code. All touched principles PASS.*

- **VII. Sandbox & egress safety** — PASS. This feature IS the Principle VII enforcement core. Code steps run
  under hard quotas: a wall-clock budget (`Quotas.wallClockMs`, enforced by `Promise.race` against the
  injected `sleep`), a per-run external-call cap (`Quotas.maxExternalCalls`), and a deny-by-default egress
  allow-list matched on URL `host` (`EgressPolicy.allowedDomains`). Runaways are killed and quarantined
  (`quarantined: true`, no output). The named safety invariant **SANDBOX-QUOTA**
  (`packages/workflow-engine/src/sandbox-quota.invariant.test.ts`) proves runaway containment, egress
  deny-by-default (fetcher never called for a blocked host), allowed egress, and per-run isolation. The
  principle's "MUST NOT share the API process's event loop where a synchronous runaway could starve it —
  isolate before exposing" is honored honestly: the file-level comment, the commit, and the spec state that
  this in-process runner covers async runaways only and that synchronous-loop preemption / true VM isolation
  is a deliberate follow-up (isolate-vm / Deno isolates) — i.e. this core is not yet wired to run untrusted
  code in the API process; it is the quota engine that an isolated runtime will sit behind.
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS (per-run isolation). Each `run()`
  allocates its own `steps` array and `externalCalls` counter; there is no shared mutable state across runs,
  so exhausting one run's quota cannot leak into or starve another. The SANDBOX-QUOTA invariant's "TENANT
  ISOLATION" case proves a second run gets a fresh budget after the first exhausts its own. (This package has
  no `workspace_id` rows of its own; the property it upholds is per-run state isolation, which the caller
  composes with workspace context.)
- **IX. API & error discipline** — PASS. Quota and egress violations reuse the shared-kernel domain error
  types — `QuotaExceededError` (`QUOTA_EXCEEDED` / 429) for budget breaches and `ForbiddenError`
  (`FORBIDDEN` / 403) for blocked / invalid egress — rather than ad-hoc errors, so when a caller surfaces a
  violation over HTTP it carries a machine-readable code and a precise status, never a bare 500. The runner
  itself never throws to its caller: every outcome is a structured `RunLog` with a `status` of
  `ok | quarantined | error`.
- **X. Clean / hexagonal architecture** — PASS. The enforcement is a framework-agnostic domain package
  (`@novaflow/workflow-engine`) with zero infrastructure dependency — no Fastify, no `pg`, no React. Its only
  dependency is `@novaflow/shared-kernel`'s error types. The clock, network fetcher, and timeout `sleep` are
  injected through `RunnerDeps` (ports), never read ambiently, so the domain has no hard binding to
  `performance.now()` / `fetch` / `setTimeout` (those are only the defaults). Strict TypeScript throughout;
  the bounded `StepContext` is the explicit capability boundary handed to step code.

Not touched by this feature (no gate impact): I Graph integrity (no graph nodes/edges), III Authorization
(no RBAC surface — the caller authorizes invoking a run), IV CRDT correctness (no collaborative ops),
V Temporal/append-only (no audit/history mutation here), VI Idempotency (no unsafe write/replay path), VIII
Privacy & E2EE (no personal-data subgraph). The egress allow-list's admin UI/persistence, real auth, and a
durable rate-limit store are caller concerns tracked elsewhere.

## Project Structure

### Documentation (this feature)

```text
specs/012-workflow-engine/
├── spec.md              # Feature spec (this backfill)
├── plan.md              # This file
└── tasks.md             # As-built task breakdown
```

(No research.md / data-model.md / contracts/ exist or are needed: no schema, no HTTP contract, and the one
open design question — in-process vs. isolated execution — is resolved and documented honestly in the code
and spec as a deferred follow-up.)

### Source Code (repository root) — real monorepo paths

```text
packages/workflow-engine/
├── package.json                              # @novaflow/workflow-engine; ESM; dep: @novaflow/shared-kernel;
│                                             #   scripts: typecheck (tsc --noEmit), lint (eslint src), build (tsup)
├── tsconfig.json                             # extends ../../tsconfig.base.json; types: ['node']; include: src
├── tsup.config.ts                            # entry src/index.ts; format esm; dts; clean; sourcemap; target node20
└── src/
    ├── index.ts                              # barrel: export * from './runner'
    ├── runner.ts                             # CORE (210 lines):
    │                                         #   - Quotas, EgressPolicy, StepContext, RunLog, RunResult, RunnerDeps types
    │                                         #   - WorkflowRunner.run<T>(step, quotas, egress):
    │                                         #       per-run state; egress host-check + maxExternalCalls in
    │                                         #       ctx.fetchExternal; Promise.race wall-clock guard; quarantine on
    │                                         #       runaway; structured RunLog; never rethrows
    │                                         #   - RateLimiter(maxPerWindow, windowMs, now): fixed-window tryAcquire
    │                                         #   - defaults: defaultNow=performance.now, defaultFetcher (throws),
    │                                         #       defaultSleep=setTimeout
    ├── runner.unit.test.ts                   # unit: ok run captures output/steps/duration; maxExternalCalls caps
    │                                         #   (2nd call errors, fetcher runs once); RateLimiter window + recovery
    └── sandbox-quota.invariant.test.ts       # NAMED INVARIANT — SANDBOX-QUOTA:
                                              #   RUNAWAY quarantined; EGRESS deny-by-default (fetcher never called);
                                              #   ALLOWED egress reaches fetcher once; TENANT ISOLATION across runs

packages/shared-kernel/src/
└── errors.ts                                 # REUSED (no change): QuotaExceededError (QUOTA_EXCEEDED/429),
                                              #   ForbiddenError (FORBIDDEN/403)
```

**Structure Decision**: A single new leaf package, `packages/workflow-engine`, holding the entire quota
enforcement core in one module (`runner.ts`). This is the smallest faithful unit for a domain enforcement
engine: no app, no route, no DB, no UI. It depends only on `@novaflow/shared-kernel` (reused unchanged for
error types) and is built with the standard repo `tsup` + `tsconfig.base.json` scaffolding, matching every
other `packages/*` domain package. A future workflow execution service composes this package behind an
isolated runtime (the deferred follow-up) and supplies the admin allow-list, real authorization, and a
durable rate-limit store.

## Complexity Tracking

One constitutional tension is tracked honestly rather than papered over:

| Item | Why it deviates from the ideal | Why the simpler/full alternative was rejected (for now) |
| --- | --- | --- |
| In-process step execution (no isolate-vm / Deno isolate) | Principle VII says untrusted code MUST NOT share the API process's event loop where a synchronous runaway could starve it. This runner executes in-process, so it cannot preempt a synchronous `while(true){}`; the wall-clock guard covers async/IO-bound runaways only. | Standing up a true isolated runtime (isolate-vm or a Deno-isolate worker) is a substantial, separate piece of infrastructure ("ports before runtimes"). This feature builds the quota-enforcement core — wall-clock, external-call cap, deny-by-default egress, runs/min, structured logs, runaway quarantine — that the isolated runtime will sit behind, and it does NOT yet expose untrusted code on the API event loop. The limitation is documented in the runner's file-level comment, the commit message, and this plan; the SANDBOX-QUOTA invariant proves the async-runaway + egress + isolation properties this core does guarantee. The full isolated-runtime kill switch is a flagged follow-up. |

No other deviations: no new architectural pattern, no migration, no extra dependency beyond
`@novaflow/shared-kernel`.
