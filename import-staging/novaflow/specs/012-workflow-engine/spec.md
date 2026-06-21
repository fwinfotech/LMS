# Feature Specification: Workflow Engine — Sandboxed Code Steps with Hard Quotas

**Feature Branch**: `012-workflow-engine`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Sandboxed code steps with hard quotas (CPU / wall-clock / memory / egress) and runaway kill — the `@novaflow/workflow-engine` package that enforces the workflow sandbox SAFETY quotas flagged in PRD §8.3 as a critical gap. Wall-clock timeout with quarantine on runaway, a max-external-calls cap, a deny-by-default egress allow-list, a structured run log, determinism via injected clock/fetcher/sleep, and a runs/min rate limiter."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow lets workflows and connectors run code steps. Code steps can call out to the network and can
  loop. Constitution Principle VII (Sandbox & egress safety) and PRD §8.3 require that such code runs under
  hard quotas — wall-clock, external-call count, deny-by-default egress — and that runaways are killed and
  quarantined. Before this feature there was no enforcement surface at all: a code step could call any host
  and run unbounded. These three slices make the sandbox quotas real and provable in-process, while honestly
  scoping out the part that needs an isolated runtime (true CPU/VM preemption).
-->

### User Story 1 - Contain a runaway code step (Priority: P1)

The platform runs a workflow code step that the author did not write correctly — an `await` that never
resolves, an async call to a service that hangs. The engine MUST NOT let that step run forever and hold its
slot. When the step exceeds its wall-clock budget, the engine abandons it, marks the run quarantined,
returns no output, and records why in a structured log so an operator can see the runaway after the fact.

**Why this priority**: This is the headline safety property — the PRD-flagged critical gap. A workflow
engine that cannot stop a runaway is unsafe to expose to author-supplied code at all. It is the property the
named safety invariant proves, and the precondition for ever running an untrusted step.

**Independent Test**: Construct a `WorkflowRunner` with an injected `sleep` and run a step that never
settles (`new Promise(() => {})`) under a small `wallClockMs`. Confirm the result is `quarantined: true`,
`log.status === 'quarantined'`, no `output`, and `log.error === 'wall-clock limit exceeded'`.

**Acceptance Scenarios**:

1. **Given** a code step whose promise never resolves and a quota of `wallClockMs: 50`, **When** the runner
   executes it, **Then** the wall-clock guard fires first, the run resolves with `quarantined: true` and
   `log.status === 'quarantined'`, `output` is `undefined`, and `log.error` is `'wall-clock limit exceeded'`.
2. **Given** a code step that completes well within its wall-clock budget, **When** the runner executes it,
   **Then** the run resolves with `quarantined: false`, `log.status === 'ok'`, the step's return value in
   `output`, and the logged `steps`, `externalCalls`, and `durationMs` recorded from the injected clock.
3. **Given** a code step that throws a plain error (not a quota breach), **When** the runner executes it,
   **Then** the failure is caught, surfaced as `log.status === 'error'` with the error message in
   `log.error`, the run is NOT quarantined, and the error is NOT rethrown to the caller.

---

### User Story 2 - Deny-by-default network egress (Priority: P1)

A code step wants to call an external host. The platform must reach only hosts an admin has explicitly
allow-listed; every other host is blocked before any network call is made. When a step tries to reach a host
that is not on the allow-list, the engine refuses, records the block in the run log, and never invokes the
underlying fetcher — so a misbehaving or malicious step cannot exfiltrate data to an arbitrary host.

**Why this priority**: Deny-by-default egress is the second half of Principle VII and the other PRD §8.3
safety requirement. An allow-listed host must still work, so the policy is enforced without breaking
legitimate connectors. This is co-equal P1 with runaway containment — both are exercised by the same named
invariant suite.

**Independent Test**: Build a runner with a counting fetcher and an `allowedDomains` of `['api.github.com']`.
Call `ctx.fetchExternal('https://evil.example.com/x')` from a step; confirm `log.status === 'error'`, the
error mentions egress, a `blocked egress: …` entry is in `log.steps`, and the fetcher call count is `0`.
Then call `ctx.fetchExternal('https://api.github.com/x')` and confirm it reaches the fetcher exactly once.

**Acceptance Scenarios**:

1. **Given** an egress policy `{ allowedDomains: ['api.github.com'] }` and a step that fetches
   `https://evil.example.com/x`, **When** the step runs, **Then** the call is rejected with a
   `ForbiddenError` (`egress not allowed for host`), a `blocked egress: evil.example.com` entry is pushed to
   `log.steps`, the run ends `log.status === 'error'`, and the injected fetcher is never called.
2. **Given** the same policy and a step that fetches `https://api.github.com/x`, **When** the step runs,
   **Then** the host check passes, the fetcher is invoked exactly once, `log.externalCalls === 1`, and the
   run ends `log.status === 'ok'`.
3. **Given** a step that fetches a syntactically invalid URL, **When** the step runs, **Then** the URL parse
   failure is rejected with a `ForbiddenError` (`invalid egress URL`) and the fetcher is never called.

---

### User Story 3 - Cap external calls and rate-limit runs (Priority: P2)

The platform must bound how much a single run can do and how often runs may start. A run gets a fixed budget
of external calls; once exhausted, further calls are refused. Separately, the number of runs started within a
time window is capped so a flood of runs cannot overwhelm the host. Each run's budget is its own — exhausting
one run's quota never affects another run's quota (per-run / tenant isolation).

**Why this priority**: External-call capping and runs/min limiting round out the quota set named in the
commit (CPU/wall-clock/memory/egress + runs/min). They are P2 because the P1 stories establish the core
runaway + egress safety; the cap and the limiter are bounded, independently testable additions over that
foundation.

**Independent Test**: With `maxExternalCalls: 1`, run a step that fetches twice from an allow-listed host;
confirm the second call errors (`external call quota exceeded`), the fetcher ran once, and `externalCalls`
is `1`. Run a second, independent `run()` with the same quota and confirm it gets a fresh budget of one. For
the limiter, acquire up to the per-window max, confirm the next acquire returns `false`, advance the injected
clock past the window, and confirm acquisition recovers.

**Acceptance Scenarios**:

1. **Given** a quota `{ maxExternalCalls: 1 }`, an allow-listed host, and a step that calls
   `fetchExternal` twice, **When** the step runs, **Then** the first call succeeds, the second throws
   `QuotaExceededError` (`external call quota exceeded`), the run ends `log.status === 'error'`,
   `log.externalCalls === 1`, and the fetcher ran exactly once.
2. **Given** one run that exhausted its single allowed call, **When** a second independent `run()` is invoked
   with the same quota, **Then** the second run has its own fresh budget of one allowed call and ends
   `log.status === 'ok'` with `log.externalCalls === 1` — no shared counter across runs.
3. **Given** a `RateLimiter(2, 1000ms, injectedClock)`, **When** `tryAcquire()` is called three times within
   one window, **Then** the first two return `true` and the third returns `false`; **When** the injected
   clock advances past `windowMs`, **Then** the next `tryAcquire()` returns `true` again (fresh window).

---

### Edge Cases

- **Synchronous infinite loop (`while (true) {}`)**: HONESTLY OUT OF SCOPE. Because the runner executes the
  step in-process on the same JS event loop, the `Promise.race` wall-clock guard cannot preempt a
  synchronous loop — the loop starves the event loop so the timeout never fires. The wall-clock guard covers
  ASYNC / IO-bound runaways only. True CPU-bound preemption needs an out-of-process / isolated runtime
  (isolate-vm or Deno isolates) and is a documented follow-up, not implemented here. This limitation is
  stated in the runner's file-level comment and the commit message.
- **External-call quota of zero**: a step that never calls `fetchExternal` runs fine under `maxExternalCalls:
  0`; the first call would immediately exceed the quota.
- **Empty allow-list (`allowedDomains: []`)**: every egress attempt is blocked (deny-by-default with nothing
  allowed); a step that performs no egress still runs to `ok`.
- **Host vs. full URL**: the allow-list is matched on the URL's `host` (host + port, e.g. `api.github.com`),
  not the full URL — a path under an allowed host is allowed; a different host is not.
- **Default fetcher when none injected**: if no `fetcher` is provided, the default throws `no fetcher`, so an
  allow-listed call with no configured fetcher surfaces as a step error rather than a silent no-op.
- **Rate-limiter window boundary**: the window resets only once `now()` has advanced `>= windowMs` past
  `windowStart`; within the window the count is hard-capped at `maxPerWindow`.
- **Non-quarantine failures are not rethrown**: egress `ForbiddenError`, the external-call `QuotaExceededError`,
  and step-thrown errors are all caught and surfaced in the structured `RunLog` (`status: 'error'`) rather
  than propagated to the caller — only a clean run returns `output`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The engine MUST execute a workflow code step under a wall-clock budget (`Quotas.wallClockMs`)
  and, when an ASYNC step exceeds that budget, MUST abandon it and resolve the run as quarantined
  (`quarantined: true`, `log.status === 'quarantined'`, `log.error === 'wall-clock limit exceeded'`) with no
  `output`.
- **FR-002**: A successful step MUST resolve with `quarantined: false`, `log.status === 'ok'`, the step's
  return value in `output`, and a structured `RunLog` capturing `steps`, `externalCalls`, and `durationMs`.
- **FR-003**: The engine MUST enforce a deny-by-default egress allow-list keyed on the request URL's `host`;
  a host not present in `EgressPolicy.allowedDomains` MUST be rejected with a `ForbiddenError`, MUST push a
  `blocked egress: <host>` entry to the run log, and MUST NOT invoke the underlying fetcher.
- **FR-004**: An allow-listed host MUST pass the egress check and reach the injected fetcher; a successful
  allow-listed call MUST increment `externalCalls`.
- **FR-005**: A syntactically invalid egress URL MUST be rejected with a `ForbiddenError` (`invalid egress
  URL`) before any fetch, never producing an unhandled crash.
- **FR-006**: The engine MUST cap external calls per run at `Quotas.maxExternalCalls`; an attempt beyond the
  cap MUST throw `QuotaExceededError` (`external call quota exceeded`) and MUST NOT invoke the fetcher.
- **FR-007**: Each `run()` MUST use per-run isolated state (its own `steps` array and `externalCalls`
  counter); exhausting one run's quota MUST NOT affect any other run's quota (per-run / tenant isolation).
- **FR-008**: Non-quarantine failures — egress `ForbiddenError`, the external-call `QuotaExceededError`, and
  errors thrown by the step itself — MUST be caught and surfaced in the structured `RunLog` with
  `status: 'error'` and the message in `log.error`, and MUST NOT be rethrown to the caller.
- **FR-009**: The engine MUST be deterministic: the clock (`now`), the network fetcher (`fetcher`), and the
  timeout driver (`sleep`) MUST be injectable through `RunnerDeps` and MUST never be read ambiently, so that
  the wall-clock and timing behavior are fully reproducible in tests.
- **FR-010**: A code step MUST receive a `StepContext` exposing exactly `fetchExternal(url)` (quota- and
  egress-checked) and `log(message)` (appends to the run log's `steps`); the step MUST NOT be handed ambient
  network or clock access.
- **FR-011**: The package MUST provide a fixed-window `RateLimiter(maxPerWindow, windowMs, now)` whose
  `tryAcquire()` returns `false` while the count within the current window is at/over `maxPerWindow` and
  resets the window once the injected `now()` advances `>= windowMs` past the window start (used for
  `maxRunsPerMin`).
- **FR-012**: Quota and egress violations MUST reuse the shared-kernel domain error types — `QuotaExceededError`
  (`QUOTA_EXCEEDED` / 429) for budget breaches and `ForbiddenError` (`FORBIDDEN` / 403) for blocked egress —
  rather than inventing ad-hoc error shapes.

### Key Entities *(include if feature involves data)*

- **Quotas**: the per-run budget — `wallClockMs` (async runaway timeout) and `maxExternalCalls` (external-call
  cap). Passed into each `run()`.
- **EgressPolicy**: the deny-by-default network policy — `allowedDomains` (a readonly list of permitted
  hosts). Only hosts in this list may be reached.
- **StepContext**: the bounded capability surface handed to a code step — `fetchExternal(url)` (quota- and
  egress-guarded network) and `log(message)` (structured logging). The step gets nothing else.
- **RunLog**: the structured outcome record — `steps` (ordered log/blocked-egress messages), `externalCalls`
  (count consumed), `durationMs` (from the injected clock), `status` (`'ok' | 'quarantined' | 'error'`), and
  optional `error`.
- **RunResult\<T\>**: the value `run()` resolves to — optional `output` (present only on a clean run), the
  `log`, and a `quarantined` boolean.
- **RunnerDeps**: the determinism seam — optional `now`, `fetcher`, and `sleep` injected into the
  `WorkflowRunner`; defaults are `performance.now()`, a throwing no-fetcher, and `setTimeout`-backed sleep.
- **RateLimiter**: a fixed-window counter (`maxPerWindow`, `windowMs`, injected `now`) gating how many runs
  may start per window.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of async steps that exceed their `wallClockMs` budget are quarantined with no output and a
  `wall-clock limit exceeded` log error — proven by the named SANDBOX-QUOTA invariant.
- **SC-002**: 100% of egress attempts to a non-allow-listed host are blocked with the underlying fetcher
  invoked 0 times, and a `blocked egress` entry recorded; 100% of allow-listed calls reach the fetcher
  exactly once.
- **SC-003**: External-call quotas are exact — given `maxExternalCalls: N`, at most `N` fetcher invocations
  occur per run, and the `N+1`-th attempt errors with `external call quota exceeded`.
- **SC-004**: Per-run isolation holds: across two back-to-back runs sharing a runner and quota, exhausting the
  first run's budget leaves the second run a full fresh budget (total fetcher calls = first-run-consumed +
  second-run-consumed, with no carryover).
- **SC-005**: The `RateLimiter` admits exactly `maxPerWindow` acquisitions per window and recovers exactly
  when the injected clock advances past `windowMs` — deterministic, with no reliance on real time.
- **SC-006**: Every run resolves (never rejects): clean → `ok` with output; runaway → `quarantined`;
  any other failure → `error` with a message — the caller always gets a structured `RunLog`, never an
  unhandled rejection.

## Assumptions

- **In-process runner; CPU/VM isolation is a deliberate follow-up.** This package executes the step on the
  API's own JS event loop and therefore CANNOT preempt a synchronous infinite loop; the wall-clock guard
  covers async / IO-bound runaways only. True CPU-bound preemption and memory isolation require an
  out-of-process / isolated runtime (isolate-vm or Deno isolates) and are explicitly out of scope for this
  feature — a documented follow-up, per the "ports before runtimes" stack rule. The commit's quota list
  names CPU/memory as the safety target; the implemented enforcement here is wall-clock + external-call +
  egress + runs/min, which is the in-process-enforceable subset.
- The runner is a framework-agnostic domain package (`@novaflow/workflow-engine`) depending only on
  `@novaflow/shared-kernel` for error types; it wires no HTTP route, no database, and no scheduler in this
  feature — it is the enforcement core that a caller (a future workflow execution service) composes.
- The egress allow-list is supplied per `run()` as `EgressPolicy.allowedDomains`; the admin-managed
  persistence/UI for that list is provided by the caller and is out of scope here.
- The `fetcher`, `now`, and `sleep` seams are injected; the package ships sensible defaults
  (`performance.now()`, a throwing no-fetcher, `setTimeout` sleep) so production callers can omit them while
  tests stay deterministic.
- The `RateLimiter` is an in-memory, single-instance fixed-window counter; a durable / shared rate-limit
  store (per the constitution's durability requirement) is the caller's responsibility before this is trusted
  across instances and is out of scope for this package.
- Safety invariant guarding this feature: **SANDBOX-QUOTA** — an async runaway is killed and quarantined; a
  non-allow-listed egress is blocked and logged (fetcher never called); an allowed egress passes; per-run
  quotas are isolated. Proven by `packages/workflow-engine/src/sandbox-quota.invariant.test.ts`
  (constitution Principle VII; Principle II per-run isolation).
