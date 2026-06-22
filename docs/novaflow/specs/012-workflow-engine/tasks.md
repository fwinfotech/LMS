# Tasks: Workflow Engine — Sandboxed Code Steps with Hard Quotas

**Feature Branch**: `012-workflow-engine`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task below was completed and merged in commit
`37796ca` (`012-workflow-engine: sandboxed code steps with hard quotas`). Checkboxes are marked complete
to reflect the shipped state.

**Input**: Design documents from `/specs/012-workflow-engine/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is **SANDBOX-QUOTA**
(`packages/workflow-engine/src/sandbox-quota.invariant.test.ts`) — async runaway is killed + quarantined;
non-allow-listed egress is blocked + logged (fetcher never called); allowed egress passes; per-run quota
isolation (constitution Principle VII; Principle II per-run isolation). This package is pure in-memory domain
logic, so it ships no DB-backed `integration` suite.

**Organization**: Tasks are grouped by user story so each slice can be implemented and tested independently.
US1 (runaway containment) and US2 (deny-by-default egress) are the P1 safety properties the named invariant
proves; US3 (external-call cap + runs/min limiter) layers the remaining quotas over the same core.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the new leaf package so the enforcement core has a home that typechecks, lints, and
builds under the repo gate. One new package; the only runtime dependency is `@novaflow/shared-kernel`.

- [x] T001 Create the package manifest `packages/workflow-engine/package.json`:
  name `@novaflow/workflow-engine`, `"type": "module"`, ESM `exports`/`main`/`types` pointing at `dist`,
  scripts `typecheck` (`tsc --noEmit`), `lint` (`eslint src`), `build` (`tsup`), and the single dependency
  `@novaflow/shared-kernel` at `workspace:*`.
- [x] T002 [P] Add `packages/workflow-engine/tsconfig.json` extending `../../tsconfig.base.json` with
  `compilerOptions.types: ['node']` and `include: ['src']` (strict TS inherited from the base config).
- [x] T003 [P] Add `packages/workflow-engine/tsup.config.ts`: `entry: ['src/index.ts']`, `format: ['esm']`,
  `dts: true`, `clean: true`, `sourcemap: true`, `target: 'node20'`.
- [x] T004 [P] Add the barrel `packages/workflow-engine/src/index.ts`: `export * from './runner';`.

**Checkpoint**: The empty package is wired into the workspace and builds.

---

## Phase 2: Foundational (Shared Types & Determinism Seams)

**Purpose**: Define the public type surface and the injectable clock/IO seams that ALL three user stories
depend on. No runaway/egress/cap behavior begins until these types and the `WorkflowRunner` constructor
exist. These live in `packages/workflow-engine/src/runner.ts`.

**⚠️ CRITICAL**: The `StepContext`, `Quotas`, `EgressPolicy`, `RunLog`, `RunResult`, and `RunnerDeps` types
plus the `WorkflowRunner` constructor (with injected `now`/`fetcher`/`sleep` and their defaults) are shared
foundation for every story below.

- [x] T005 [US1] Define the public types in `packages/workflow-engine/src/runner.ts`: `Quotas`
  (`wallClockMs`, `maxExternalCalls`), `EgressPolicy` (`allowedDomains: readonly string[]`), `StepContext`
  (`fetchExternal(url)`, `log(message)`), `RunLog` (`steps`, `externalCalls`, `durationMs`, `status:
  'ok' | 'quarantined' | 'error'`, optional `error`), `RunResult<T>` (`output?`, `log`, `quarantined`), and
  `RunnerDeps` (`now?`, `fetcher?`, `sleep?`). (FR-001, FR-002, FR-009, FR-010.)
- [x] T006 [US1] Add the default seams and the `WorkflowRunner` constructor in
  `packages/workflow-engine/src/runner.ts`: `defaultNow = performance.now`, `defaultFetcher` (throws
  `no fetcher`), `defaultSleep` (`setTimeout`-backed); the constructor stores injected `now`/`fetcher`/`sleep`
  or these defaults so behavior is deterministic in tests and ambient in production. (FR-009; Principle X.)
- [x] T007 [US1] Import the shared-kernel domain errors at the top of
  `packages/workflow-engine/src/runner.ts`: `QuotaExceededError` and `ForbiddenError` from
  `@novaflow/shared-kernel` (reused, no change). (FR-012; Principle IX.)

**Checkpoint**: Types, defaults, and the runner constructor exist and typecheck. User stories can begin.

---

## Phase 3: User Story 1 - Contain a runaway code step (Priority: P1) 🎯 MVP

**Goal**: `WorkflowRunner.run(step, quotas, egress)` executes a step under a wall-clock budget via
`Promise.race` against the injected `sleep`; an async step that exceeds the budget is abandoned, the run is
marked quarantined with no output, and the reason is recorded in the structured `RunLog`. A clean step
returns its output and an `ok` log; a step-thrown error is caught and surfaced as `error` (never rethrown).

**Independent Test**: Run a never-settling step (`new Promise(() => {})`) under `wallClockMs: 50` with an
injected immediate `sleep`; assert `quarantined: true`, `status === 'quarantined'`, no output, and
`error === 'wall-clock limit exceeded'`.

### Tests for User Story 1 ⚠️ (written FIRST)

- [x] T008 [US1] **NAMED SAFETY INVARIANT — SANDBOX-QUOTA (runaway)**: in
  `packages/workflow-engine/src/sandbox-quota.invariant.test.ts`, add the RUNAWAY case — an async step that
  never resolves, with an injected `sleep` that resolves immediately and `wallClockMs: 50`, resolves with
  `quarantined: true`, `log.status === 'quarantined'`, `output === undefined`, and `log.error ===
  'wall-clock limit exceeded'`. (FR-001, SC-001; Principle VII.)
- [x] T009 [P] [US1] Add the successful-run unit test to `packages/workflow-engine/src/runner.unit.test.ts`:
  with an injected clock advanced inside the step, a step that logs and returns `42` resolves
  `status === 'ok'`, `output === 42`, `quarantined === false`, `steps === ['start','done']`, `durationMs ===
  5`, `externalCalls === 0`. (FR-002, SC-006.)

### Implementation for User Story 1

- [x] T010 [US1] Implement `WorkflowRunner.run<T>(step, quotas, egress)` in
  `packages/workflow-engine/src/runner.ts`: allocate per-run `steps`/`externalCalls`, build the `StepContext`,
  capture `start = this.now()`, and race `step(ctx)` against `this.sleep(quotas.wallClockMs).then(() => throw
  new QuotaExceededError('wall-clock limit exceeded'))`. (FR-001, FR-002, FR-009.)
- [x] T011 [US1] Add the outcome handling in `run`: on success return `{ output, log: { ..., status: 'ok' },
  quarantined: false }`; in `catch`, if the error is the `wall-clock limit exceeded` `QuotaExceededError`
  return `{ log: { ..., status: 'quarantined', error }, quarantined: true }` (no output); otherwise return
  `{ log: { ..., status: 'error', error: message } }` — never rethrow. Compute `durationMs = this.now() -
  start` on every path. (FR-001, FR-002, FR-008, SC-006.)

**Checkpoint**: Async runaways are killed and quarantined; clean runs return output; step errors are
captured. The core safety property is live — the MVP.

---

## Phase 4: User Story 2 - Deny-by-default network egress (Priority: P1)

**Goal**: `ctx.fetchExternal(url)` parses the URL `host`, rejects any host not in
`EgressPolicy.allowedDomains` with a `ForbiddenError`, records a `blocked egress: <host>` entry in the run
log, and NEVER calls the injected fetcher for a blocked host; an allow-listed host passes and reaches the
fetcher; an invalid URL is rejected before any fetch.

**Independent Test**: With `allowedDomains: ['api.github.com']` and a counting fetcher, fetch
`https://evil.example.com/x` → `status === 'error'`, error mentions egress, a `blocked egress` log entry
exists, fetcher count `0`. Then fetch `https://api.github.com/x` → `status === 'ok'`, fetcher called once.

### Tests for User Story 2 ⚠️ (written FIRST)

- [x] T012 [US2] **SANDBOX-QUOTA (egress deny-by-default)**: in
  `packages/workflow-engine/src/sandbox-quota.invariant.test.ts`, add the EGRESS DENY-BY-DEFAULT case — a
  fetch to a non-allow-listed host ends `log.status === 'error'`, `log.error` contains `egress`, a
  `log.steps` entry starts with `blocked egress`, and the injected fetcher is never called (`fetcherCalls ===
  0`). (FR-003, SC-002; Principle VII.)
- [x] T013 [US2] **SANDBOX-QUOTA (allowed egress)**: in the same invariant file, add the ALLOWED EGRESS case
  — a fetch to an allow-listed host ends `log.status === 'ok'`, the fetcher is called exactly once, and
  `log.externalCalls === 1`. (FR-004, SC-002.)

### Implementation for User Story 2

- [x] T014 [US2] Implement the egress check inside `ctx.fetchExternal` in
  `packages/workflow-engine/src/runner.ts`: parse `host = new URL(url).host`, throwing
  `ForbiddenError('invalid egress URL: ...')` on a parse failure (FR-005); if `host` is not in
  `egress.allowedDomains`, push `blocked egress: <host>` to `steps` and throw
  `ForbiddenError('egress not allowed for host: ...')`; otherwise proceed to invoke `this.fetcher(url)` and
  increment `externalCalls`. (FR-003, FR-004, FR-005.)

**Checkpoint**: Egress is deny-by-default and host-checked; blocked hosts never reach the fetcher and are
logged; allow-listed hosts pass. US1 + US2 are the two properties the named invariant headlines.

---

## Phase 5: User Story 3 - Cap external calls and rate-limit runs (Priority: P2)

**Goal**: Bound a run to `Quotas.maxExternalCalls` external calls (the `N+1`-th throws
`QuotaExceededError`, fetcher not called); keep each run's budget isolated (per-run state, no carryover);
and provide a fixed-window `RateLimiter` for `runs/min`.

**Independent Test**: With `maxExternalCalls: 1` and an allow-listed host, a step fetching twice ends
`status === 'error'` (`external call quota exceeded`), fetcher ran once, `externalCalls === 1`; a second
independent `run()` gets a fresh budget of one. A `RateLimiter(2, 1000, clock)` admits two, blocks the
third, and recovers after advancing the clock past the window.

### Tests for User Story 3 ⚠️ (written FIRST)

- [x] T015 [US3] Add the external-call-cap unit test to
  `packages/workflow-engine/src/runner.unit.test.ts`: with `maxExternalCalls: 1` and an allow-listed host, a
  step that fetches twice ends `status === 'error'`, `log.error` contains `external call`,
  `output === undefined`, the fetcher ran once, and `log.externalCalls === 1`. (FR-006, SC-003.)
- [x] T016 [US3] **SANDBOX-QUOTA (tenant isolation)**: in
  `packages/workflow-engine/src/sandbox-quota.invariant.test.ts`, add the TENANT ISOLATION case — a first run
  exhausts its single allowed call (errors on the second), a second independent run still gets a fresh budget
  of one and ends `ok`, and the total fetcher-call count across both runs is `2`. (FR-007, SC-004;
  Principle II per-run isolation.)
- [x] T017 [P] [US3] Add the `RateLimiter` unit test to
  `packages/workflow-engine/src/runner.unit.test.ts`: `RateLimiter(2, 1000, () => t)` admits the first two
  `tryAcquire()` (`true`), blocks the third within the window (`false`), and after advancing `t` past
  `windowMs` admits again (`true`). (FR-011, SC-005.)

### Implementation for User Story 3

- [x] T018 [US3] Implement the external-call cap inside `ctx.fetchExternal` in
  `packages/workflow-engine/src/runner.ts`: before the egress check, if `externalCalls >=
  quotas.maxExternalCalls` throw `QuotaExceededError('external call quota exceeded (max N)')` (the fetcher is
  never reached); increment `externalCalls` only after a successful allow-listed dispatch — keeping per-run
  state isolated. (FR-006, FR-007.)
- [x] T019 [US3] Implement the `RateLimiter` class in `packages/workflow-engine/src/runner.ts`: constructor
  `(maxPerWindow, windowMs, now)` anchors `windowStart = now()` and `count = 0`; `tryAcquire()` resets the
  window when `now() - windowStart >= windowMs`, returns `false` while `count >= maxPerWindow`, else
  increments `count` and returns `true` — injected clock for determinism. (FR-011, SC-005.)

**Checkpoint**: All four quota dimensions enforced in-process — wall-clock, external-call cap,
deny-by-default egress, runs/min — with per-run isolation, the structured `RunLog`, and the named
SANDBOX-QUOTA invariant green.

---

## Phase 6: Polish & Gate

**Purpose**: Document the honest scope and run the full gate.

- [x] T020 Add the file-level documentation comment to `packages/workflow-engine/src/runner.ts` stating the
  honest limitation: in-process execution cannot preempt a synchronous infinite loop (it starves the event
  loop, so the `Promise.race` timeout never fires); the wall-clock guard covers ASYNC / IO-bound runaways
  only; true CPU/VM isolation needs an out-of-process / isolated runtime (isolate-vm or Deno isolates) and is
  a deliberate follow-up. (Principle VII; stack rule "ports before runtimes".)
- [x] T021 Run the full gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` and `invariants`
  projects, confirming `packages/workflow-engine` is green (the SANDBOX-QUOTA invariant and the `runner.unit`
  suite pass).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately (package scaffolding).
- **Foundational (Phase 2)**: Depends on Setup. The shared types + determinism seams + runner constructor
  (T005–T007) BLOCK every user story.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational. Implements `run()` + the wall-clock guard.
- **User Story 2 (Phase 4, P1)**: Depends on Foundational and on US1's `run()` skeleton existing (the egress
  check lives inside the `StepContext.fetchExternal` built in `run()`).
- **User Story 3 (Phase 5, P2)**: Depends on Foundational and on US1's `run()`; the external-call cap shares
  `ctx.fetchExternal` with US2, and the `RateLimiter` is independent of `run()`.
- **Polish (Phase 6)**: Depends on all stories complete.

### User Story Dependencies

- **US1 (P1)**: The core `run()` and wall-clock guard — foundation for US2/US3's quota checks.
- **US2 (P1)**: Egress check inside `fetchExternal`; needs US1's `run()` skeleton.
- **US3 (P2)**: External-call cap (in `fetchExternal`, alongside US2) + the standalone `RateLimiter`.

### Within Each User Story

- Tests (T008/T009, T012/T013, T015–T017) were written FIRST and failed before their implementation tasks.
- US2's egress block and US3's external-call cap both live in `ctx.fetchExternal` (same function) — serialized
  against each other within `run()`.

### Parallel Opportunities

- **Setup**: T002, T003, T004 touch different files — parallel ([P]); T001 is the manifest.
- **US1 tests**: T008 (invariant file) and T009 (unit file) touch different files — parallel.
- **US3 tests**: T017 (`RateLimiter` unit) is independent of `run()` and parallel with the cap tests; T016
  shares the invariant file with US1/US2's cases (serialize within that file).

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: an async runaway is quarantined with no output; a clean run returns output; a thrown
   step error is captured as `error` — the runner never rejects.
3. The core Principle VII runaway-containment property is live.

### Incremental Delivery

1. Setup + Foundational → enforcement core scaffolded.
2. US1 → runaway containment (MVP).
3. US2 → deny-by-default egress.
4. US3 → external-call cap + runs/min limiter.

### Named Safety Invariant

**SANDBOX-QUOTA** — proven by `packages/workflow-engine/src/sandbox-quota.invariant.test.ts` across four
cases: RUNAWAY (async step quarantined by the wall-clock guard), EGRESS DENY-BY-DEFAULT (non-allow-listed
host blocked + logged, fetcher never called), ALLOWED EGRESS (allow-listed host reaches the fetcher once),
and TENANT ISOLATION (one run's exhausted quota does not affect another). (Constitution Principle VII;
Principle II per-run isolation.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates ONE new package (`@novaflow/workflow-engine`), NO migration, NO route, NO persistence,
  and reuses `@novaflow/shared-kernel` error types unchanged.
- HONEST SCOPE: in-process execution cannot preempt a synchronous infinite loop; true CPU/VM isolation
  (isolate-vm / Deno isolates) is a deferred follow-up. The wall-clock guard covers async/IO-bound runaways,
  which the invariant exercises.
- No DB-backed integration suite: the package is pure in-memory domain logic. Determinism comes from injected
  `now` / `fetcher` / `sleep`.
- Keep the gate green: `pnpm turbo run typecheck lint build` + Vitest `unit` + `invariants`.
