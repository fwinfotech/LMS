# Feature Specification: Bind FetchTransport's fetch to globalThis (browser Illegal invocation)

**Feature Branch**: `036-fetch-binding`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Bind FetchTransport's fetch to globalThis so the browser SPA stops failing every data fetch with `Failed to execute 'fetch' on 'Window': Illegal invocation`. Real-browser verification finding: `FetchTransport` stored `globalThis.fetch` on the instance and called `this.fetchImpl(...)`, so `this` became the transport, not the `Window`; Node/undici and jsdom tolerate the wrong `this`, so only a real browser surfaces it. Small fix in `packages/api-client`."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow's web (React 19 + Vite) and mobile (bare React Native) shells share one HTTP client
  (`packages/api-client`). Every read and write goes through `NovaFlowClient`, whose default
  production adapter is `FetchTransport` over the platform `fetch`. A spec-binding bug made that
  adapter call `fetch` with the wrong receiver, so the WHATWG `fetch` brand check threw "Illegal
  invocation" in a real browser. The unit/integration suites passed because Node/undici and jsdom
  do not enforce the receiver — so the bug was invisible until the SPA ran in a real browser. This
  feature is a one-line fix plus a regression test that records the receiver and would re-catch it.
-->

### User Story 1 - Every data fetch from the web app actually works in a real browser (Priority: P1)

A workspace member opens the NovaFlow web SPA in a real browser (Chrome/Safari/Firefox). The shell
constructs `NovaFlowClient` with no explicit transport, so the client builds the default
`FetchTransport`, which resolves the browser's `globalThis.fetch`. Before this fix, the very first
data fetch — health, nodes, edges, impact, query, anything — rejected with
`TypeError: Failed to execute 'fetch' on 'Window': Illegal invocation`, because the WHATWG `fetch`
implementation requires its `this` to be the `Window`/`WorkerGlobalScope`, and the transport was
calling `this.fetchImpl(...)` with `this` bound to the `FetchTransport` instance. The whole app was
unusable: nothing loaded.

**Why this priority**: This is a total outage of the web product in its only real runtime. No screen
loads, no list renders, no write completes — the entire browser SPA is dead on arrival. There is no
larger-effort change with a larger unlock: one binding restores every web data path at once. It is
the headline blocker that the 035 CORS work (which let the browser reach the API at all) exposed.

**Independent Test**: Construct a `FetchTransport` over a `fetch` spy that records whether its
receiver `this === globalThis`, send any request through it, and confirm the recorded receiver is
`globalThis` (not the transport instance). With the fix reverted the spy records `false` and a real
browser throws "Illegal invocation"; with the fix it records `true`. This is exactly the shipped
regression test in `packages/api-client/src/transport.unit.test.ts`.

**Acceptance Scenarios**:

1. **Given** a `FetchTransport` constructed over an injected `fetch` that records its receiver,
   **When** `transport.send(...)` invokes the resolved `fetch`, **Then** the recorded receiver is
   `globalThis`, never the `FetchTransport` instance (so a real browser's `fetch` brand check passes
   instead of throwing "Illegal invocation").
2. **Given** a `FetchTransport` constructed with no argument in a real browser, **When** the client
   issues any request, **Then** the call resolves through the browser's `Window.fetch` and returns a
   response, rather than rejecting with `TypeError: Failed to execute 'fetch' on 'Window': Illegal
   invocation`.
3. **Given** a successful response carrying a JSON body and response headers, **When** the transport
   reads it, **Then** the body is parsed JSON and the header keys are lower-cased (existing transport
   behavior is preserved by the fix).
4. **Given** an empty-body response (e.g. a `204` to a delete), **When** the transport reads it,
   **Then** the parsed body is `null` (existing behavior preserved).

---

### User Story 2 - The bug can never silently come back through node/jsdom-only tests (Priority: P2)

A NovaFlow engineer changes `FetchTransport` (or refactors how the platform `fetch` is resolved).
Because the original defect was invisible to Node/undici and jsdom — the runtimes the Vitest suites
use — a future regression of the same kind would pass every existing test and only break in a real
browser again. This story adds a runtime-agnostic guard: a regression test that asserts the receiver
the transport hands to `fetch` is `globalThis`, so the spec-binding contract is enforced under Node,
where the suite actually runs, without needing a browser in CI.

**Why this priority**: The fix itself (US1) restores the product; this guard prevents the most
expensive failure mode — a real-browser-only outage that the entire test suite green-lights. It is
P2 only because the product is already restored by US1; the test is the durable insurance.

**Independent Test**: Stash the one-line binding fix and run the `unit` Vitest project. The new
regression test in `transport.unit.test.ts` fails (the recorded receiver is the transport instance,
not `globalThis`). Restore the fix and it passes. The commit author verified exactly this by stashing
the fix.

**Acceptance Scenarios**:

1. **Given** the binding fix is present, **When** the `unit` Vitest project runs
   `transport.unit.test.ts`, **Then** the "calls fetch bound to globalThis" regression test passes.
2. **Given** the binding fix is reverted, **When** the same test runs (even under Node/jsdom which
   tolerate the wrong receiver at the network layer), **Then** the regression test fails because the
   recorded receiver is the `FetchTransport` instance rather than `globalThis`.

---

### Edge Cases

- **Injected `fetch` in tests**: a fake/spy `fetch` passed to the constructor is also bound to
  `globalThis`. The shipped regression test relies on this — the spy reads `this === globalThis` and
  expects `true` — so binding applies uniformly whether `fetch` is the platform default or injected.
- **No `fetch` available**: when neither an injected `fetch` nor `globalThis.fetch` exists, the
  constructor still throws the existing `No fetch implementation available; pass one to FetchTransport`
  error before any bind is attempted (the missing-fetch guard is unchanged).
- **React Native runtime**: bare React Native provides a global `fetch`; binding to `globalThis` is
  the correct receiver there as well, so the fix is safe on mobile, not only the browser.
- **Node / undici / jsdom**: these tolerate the wrong receiver, so they never threw — meaning the
  fix changes nothing observable for them at the network layer, while still satisfying the regression
  test's receiver assertion.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `FetchTransport` MUST invoke the resolved `fetch` with `globalThis` as its receiver,
  never the `FetchTransport` instance, so a real browser's `fetch` brand check (`this` must be the
  `Window`/`WorkerGlobalScope`) does not throw "Illegal invocation".
- **FR-002**: `FetchTransport` MUST perform the binding once, in its constructor, on the resolved
  `fetch` (whether injected or taken from `globalThis.fetch`), so every `send(...)` call site is safe
  without per-call handling.
- **FR-003**: The missing-`fetch` guard MUST be preserved: when neither an injected `fetch` nor
  `globalThis.fetch` is available, the constructor MUST throw `No fetch implementation available;
  pass one to FetchTransport` (no behavior change to that path).
- **FR-004**: The existing response handling MUST be preserved unchanged by the fix — JSON bodies are
  parsed, non-JSON text is returned as text, an empty body yields `null`, and response header keys are
  lower-cased.
- **FR-005**: The fix MUST be confined to the shared `packages/api-client` transport adapter so both
  the web (React 19 + Vite) and mobile (React Native) shells, which construct `NovaFlowClient` with the
  default `FetchTransport`, are fixed by the same change (no per-platform duplication).
- **FR-006**: A regression test MUST prove the receiver contract at the layer the suite runs (Node):
  an injected `fetch` records whether `this === globalThis`; the test MUST fail without the binding fix
  and pass with it.

### Key Entities *(include if feature involves data)*

- **FetchTransport** (production HTTP adapter): the `Transport`-port implementation over the platform
  `fetch`. Holds a single `fetchImpl` resolved in the constructor (injected `fetch` or
  `globalThis.fetch`) and used by `send(req)`. The fix changes how `fetchImpl` is stored: it is now
  the resolved `fetch` `.bind(globalThis)` rather than the raw reference.
- **`globalThis.fetch`** (platform fetch): the WHATWG `fetch` provided by the host — `Window.fetch`
  in a browser, the RN global in React Native, undici in Node. Its receiver must be the global object;
  this is the constraint the fix satisfies.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a real browser, the percentage of data fetches from the web SPA that fail with
  "Illegal invocation" goes from 100% (every fetch, pre-fix) to 0% (post-fix).
- **SC-002**: The shipped regression test records the `fetch` receiver as `globalThis` in 100% of
  runs with the fix present, and records the transport instance (test fails) in 100% of runs with the
  fix reverted — proven by the author stashing the fix.
- **SC-003**: The existing transport response behavior is unchanged: JSON-body parsing, empty-body →
  `null`, and lower-cased response headers all still pass (0 regressions in the transport's other
  tests).
- **SC-004**: The full gate stays green after the change (commit-verified: 54 tasks, 169
  unit/integration, 108 invariants), confirming no other package regressed.

## Assumptions

- The defect was a receiver-binding bug only: the transport already resolved the correct `fetch`
  reference; it simply called it with the wrong `this`. The fix is the minimal binding, not a rewrite
  of the transport or the resolution logic.
- `globalThis` is the correct receiver in every NovaFlow runtime — browser (`Window`), React Native
  global, and Node/undici — so a single `.bind(globalThis)` is safe across all of them.
- Node/undici and jsdom tolerate a wrong `fetch` receiver at the network layer, which is why the
  pre-existing unit/integration/component suites passed despite the real-browser breakage; the new
  regression test therefore asserts the *receiver* (observable under Node), not a thrown network error.
- This feature ships **no `*.invariant.test.ts` of its own**. The receiver contract is guarded by the
  unit-project regression test in `packages/api-client/src/transport.unit.test.ts`; the broader safety
  invariants (108, per the commit) are covered by the existing repo-wide `invariants` Vitest project,
  which this change keeps green.
- Discovery was a real-browser verification finding (gap analysis / 035-CORS follow-up): CORS (035)
  first let the browser reach the API, which then exposed this client-side binding bug.
