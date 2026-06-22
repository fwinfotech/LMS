# Tasks: Bind FetchTransport's fetch to globalThis (browser Illegal invocation)

**Feature Branch**: `036-fetch-binding`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task below was performed and merged in commit
`439f92a` (`036-fetch-binding: bind FetchTransport's fetch to globalThis ...`). Checkboxes are marked
complete to reflect the shipped state.

**Input**: Design documents from `/specs/036-fetch-binding/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. This feature ships **no `*.invariant.test.ts` of its own** — the property at stake
is a JavaScript receiver-binding contract on the shared transport, not a graph/tenant/authz invariant.
It is guarded instead by a dedicated, named **regression test** in
`packages/api-client/src/transport.unit.test.ts` that runs in the Vitest `unit` project (Node) — the
runtime that *tolerated* the original bug — so the test asserts the receiver (`this === globalThis`),
which fails without the fix and passes with it. No DB-backed test; nothing to skip on a missing
`TEST_DATABASE_URL`.

**Organization**: Two tightly-coupled user stories. US1 is the one-line binding fix that restores the
web product; US2 is the runtime-agnostic regression test that prevents the same Node/jsdom-invisible
defect from silently returning. US2's test was authored to fail first against the unfixed transport,
then made green by US1 — both verified by stashing the fix.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the touched package is baseline-green and locate the exact defect before changing it.
No new package, no migration, no new dependency is introduced by this feature.

- [x] T001 Verify the baseline gate is green before changes: run `pnpm turbo run typecheck lint build`
  and the Vitest `unit` + `integration` + `invariants` projects at repo root, confirming
  `packages/api-client` (and everything else) is currently passing (no edits yet). This is the
  reference point that the commit later restores ("Full gate green").
- [x] T002 [P] Confirm the defect and its boundary by reading the production adapter:
  `packages/api-client/src/transport.ts` — note the `FetchTransport` constructor resolves
  `fetchImpl ?? (globalThis as { fetch?: FetchLike }).fetch`, stores the raw reference on
  `this.fetchImpl`, and `send(...)` calls `this.fetchImpl(req.url, init)`, so the WHATWG `fetch` runs
  with `this` bound to the transport instance, not the `Window` (the source of the real-browser
  "Illegal invocation").
- [x] T003 [P] Confirm the existing response contract that must NOT change: in the same
  `send(...)` method, JSON bodies are `JSON.parse`d (non-JSON falls back to text), an empty body yields
  `null`, and response header keys are lower-cased via `res.headers.forEach`. These behaviors are pinned
  by US2's non-regression tests.

---

## Phase 2: User Story 1 - Every data fetch from the web app actually works in a real browser (Priority: P1) 🎯 MVP

**Goal**: Make `FetchTransport` invoke the platform `fetch` with `globalThis` as its receiver so a real
browser's `fetch` brand check passes instead of throwing
`TypeError: Failed to execute 'fetch' on 'Window': Illegal invocation`, restoring every web (and mobile)
data path through the default transport at once.

**Independent Test**: Construct a `FetchTransport` over a `fetch` spy that records whether
`this === globalThis`, send any request, and confirm the recorded receiver is `globalThis` (not the
transport instance). Reverted, a real browser throws and the spy records `false`; with the fix it records
`true`. (This is exactly the shipped regression test — authored in US2.)

**Implementation for User Story 1**

- [x] T004 [US1] Apply the binding fix in the `FetchTransport` constructor in
  `packages/api-client/src/transport.ts`: rename the resolved value to `raw`
  (`const raw = fetchImpl ?? (globalThis as { fetch?: FetchLike }).fetch;`), keep the missing-`fetch`
  guard exactly as-is (`if (!raw) throw new Error('No fetch implementation available; pass one to
  FetchTransport');`), and store `this.fetchImpl = raw.bind(globalThis);` instead of the raw reference.
  (FR-001, FR-002, FR-003, FR-005.)
- [x] T005 [US1] Add the explanatory comment above the bind documenting WHY (browser `fetch` throws
  "Illegal invocation" if `this` is the transport instance rather than the `Window`; Node/undici and
  jsdom tolerate it, so only a real browser surfaces it; binding here keeps every call site safe), so a
  future maintainer does not "simplify" the binding away. (Prevents silent reintroduction; see US2.)
- [x] T006 [US1] Confirm the fix is confined to the shared `packages/api-client` adapter and changes no
  port signature, no `send(...)` response handling, and no consumer — so both the web (React 19 + Vite)
  and mobile (React Native) shells, which construct `NovaFlowClient` with the default `FetchTransport`,
  are fixed by this one change with no per-platform duplication. (FR-004, FR-005; Principle X.)

**Checkpoint**: In a real browser, data fetches through the default `FetchTransport` resolve through
`Window.fetch` instead of throwing "Illegal invocation" — the web SPA loads again (SC-001). The product
is restored.

---

## Phase 3: User Story 2 - The bug can never silently come back through node/jsdom-only tests (Priority: P2)

**Goal**: Add a runtime-agnostic guard so a future regression of the same receiver-binding kind — which
would pass every Node/undici/jsdom test and only break in a real browser — is caught by the suite that
actually runs in CI. Also pin the unchanged response contract so the fix is shown to be non-regressive.

**Independent Test**: Stash the one-line binding fix (US1) and run the `unit` Vitest project; the new
regression test in `transport.unit.test.ts` fails (recorded receiver is the transport instance, not
`globalThis`). Restore the fix and it passes. (The commit author verified exactly this by stashing the
fix.)

**Tests for User Story 2** ⚠️ (authored to FAIL against the unfixed transport, then made green by US1)

- [x] T007 [US2] Create `packages/api-client/src/transport.unit.test.ts` with a `fakeResponse(status,
  bodyText, headerPairs)` helper that returns a minimal `Response`-shaped object exposing `status`, a
  `headers.forEach`, and `text()` — enough to drive `FetchTransport.send(...)` without a network or DOM.
- [x] T008 [US2] Add the **named regression test** — `it('REGRESSION: calls fetch bound to globalThis,
  never the transport instance (browser "Illegal invocation")')`: inject a `function spyFetch(this:
  unknown)` that records `thisWasGlobal = this === globalThis` and resolves a 200 JSON response;
  construct `new FetchTransport(spyFetch)`, call `send({ method: 'GET', url: 'http://x/v1/health',
  headers: {} })`, and assert `res.status === 200` and `thisWasGlobal === true`. Without the fix the
  recorded receiver is the `FetchTransport` instance (`false`); with the fix it is `globalThis`.
  (FR-006, SC-002.)
- [x] T009 [US2] Add the non-regression pin for response parsing — `it('parses the JSON body and
  lowercases response headers')`: construct a transport over a `fetch` returning a 201 with body
  `{"data":{"id":"n1"},"meta":{}}` and header `['Idempotent-Replay','true']`; assert `res.body` equals
  the parsed object and `res.headers['idempotent-replay'] === 'true'`. (FR-004, SC-003.)
- [x] T010 [US2] Add the non-regression pin for empty bodies — `it('returns null body for an empty
  response')`: construct a transport over a `fetch` returning a 204 with an empty body; assert
  `res.body` is `null`. (FR-004, SC-003.)
- [x] T011 [US2] Verify the guard is real: stash the US1 fix and confirm T008 FAILS (recorded receiver
  is the transport instance), then restore the fix and confirm all three tests PASS. (Author-verified;
  SC-002.)

**Checkpoint**: The receiver contract is enforced under Node (where the suite runs), so the
real-browser-only outage cannot be silently re-greenlit by the test suite; the response contract is
pinned unchanged.

---

## Phase 4: Polish & Cross-Cutting Concerns

**Purpose**: Final gate verification and real-runtime confirmation.

- [x] T012 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects, confirming the new `transport.unit.test.ts` passes and nothing
  else regressed (commit-verified: 54 tasks, 169 unit/integration, 108 invariants green). (SC-004.)
- [x] T013 Confirm in a real browser (the verification runtime that surfaced the bug) that the web SPA's
  data fetches succeed through the default `FetchTransport` instead of throwing "Illegal invocation" —
  the original real-browser finding that motivated the fix is resolved. (SC-001.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — baseline check and defect confirmation; start immediately.
- **User Story 1 (Phase 2, P1, MVP)**: Depends only on Setup. The one-line binding fix; restores the
  product on its own.
- **User Story 2 (Phase 3, P2)**: The regression test was authored to FAIL against the pre-US1
  transport, then made green by US1 — so the test (T007–T008) is written first, with US1's fix the thing
  that turns it green; T011 explicitly verifies both states (fail-without / pass-with) by stashing.
- **Polish (Phase 4)**: Depends on US1 and US2 being complete.

### User Story Dependencies

- **US1 (P1)**: Standalone — the fix in `transport.ts`. Restores every web/mobile data path through the
  default transport.
- **US2 (P2)**: Targets the same module (`transport.ts`) via a new sibling test file
  (`transport.unit.test.ts`); the test's pass/fail is defined relative to US1's fix.

### Within the feature

- The regression test (T008) is meaningful only relative to the fix (T004): authored failing, made
  green by the fix, and re-confirmed failing-when-stashed (T011).
- The two production-code tasks (T004 fix, T005 comment) touch the same lines and are done together.
- Keep the gate green; the commit ships fix + test together.

### Parallel Opportunities

- **Setup**: T002 and T003 are read-only confirmations of the same file and can be done together ([P]);
  T001 is the baseline check.
- **US2 tests**: T009 and T010 (non-regression pins) are independent of each other and of T008's spy;
  they live in the same new file as T008, so they are authored together rather than in separate files.
- Cross-story: because the test's semantics depend on the fix, US1 and US2 are developed and shipped as
  one coherent change (one commit), not staffed in parallel by different developers.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup (confirm baseline + locate the receiver defect).
2. Phase 2 US1: bind the resolved `fetch` to `globalThis` in the constructor.
3. STOP and VALIDATE: a real browser's data fetches resolve instead of throwing "Illegal invocation".
4. Ship — the web SPA is usable again.

### Incremental Delivery

1. US1 → fix the receiver → product restored (MVP).
2. US2 → add the runtime-agnostic regression guard + non-regression pins → durable insurance against
   the Node/jsdom-invisible failure mode.

### Named Safety Invariant

This feature ships **no `*.invariant.test.ts` of its own** (the property is a JS receiver-binding
contract, not a graph/tenant/authz invariant). The receiver contract is guarded by the named regression
test `it('REGRESSION: calls fetch bound to globalThis, never the transport instance ...')` in
`packages/api-client/src/transport.unit.test.ts` (Vitest `unit` project, Node), which fails without the
fix and passes with it. The repo-wide `invariants` project (108 invariants) is unrelated to this change
and stays green. (See plan.md → Constitution Check.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO migration, NO new persistence logic, NO new dependency, and NO
  API change — it is one edited line (plus a comment) in `transport.ts` and one new test file.
- The test asserts the *receiver* (`this === globalThis`), observable under Node, rather than a thrown
  network error — because Node/undici and jsdom tolerate the wrong receiver and never threw, which is
  exactly why the original bug was invisible to CI.
- The fix lives in the shared `packages/api-client` so both web and mobile shells are corrected by one
  change (Principle X: shared core, thin shells).
