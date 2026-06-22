# Tasks: Backend Analytics Service — Forecasting API, CFD & Aging-WIP

**Input**: Design documents from `/specs/048-backend-analytics-forecasting/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED by the NovaFlow constitution (Art. I "every feature proves at least one safety
property with a named invariant test"; Development Workflow "invariant-first"). Unit, integration, and
invariant test tasks are therefore included and are not optional.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing.

## Named safety invariants this epic proves

1. **Workspace-isolation** (Art. II, FR-009, SC-007): an analytics request over workspace A never reads or
   reflects any workspace-B node — proven by `apps/sync-server/src/analytics-tenant-scope.invariant.test.ts`.
2. **No-raw-node-leakage** (FR-003, SC-003): the analytics response payload contains zero node ids /
   node properties / raw nodes, and its size is bounded by the period/bucket/age-band config rather than by
   the node count — proven by `apps/sync-server/src/analytics-tenant-scope.invariant.test.ts`.
3. **Single-source-of-math** (FR-004/FR-005, SC-002/SC-004): the server route and the shared derivation
   helpers agree byte-for-byte on identical inputs, and each metric has exactly one implementation in the
   repo — proven by `packages/analytics/src/single-source.invariant.test.ts`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- All paths are repo-relative to `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the new `@novaflow/analytics` domain package so all metric code has a home.

- [ ] T001 Create the new package directory and manifest `packages/analytics/package.json` (`name`
  `@novaflow/analytics`, `type` module, `exports`/`main`/`types` pointing at `dist`, scripts
  `typecheck`/`lint`/`build`, deps `@novaflow/forecasting`, `@novaflow/shared-kernel`, `@novaflow/api-client`
  (for the `GraphNode` type), and `zod`) — mirror `packages/forecasting/package.json`.
- [ ] T002 [P] Add `packages/analytics/tsconfig.json` extending `../../tsconfig.base.json` with
  `"include": ["src"]` (mirror `packages/forecasting/tsconfig.json`).
- [ ] T003 [P] Add `packages/analytics/tsup.config.ts` (esm, dts, clean, sourcemap, target node20 — mirror
  `packages/forecasting/tsup.config.ts`).
- [ ] T004 [P] Create the package barrel `packages/analytics/src/index.ts` (empty re-export stub initially;
  populated as contract/compute land) so `pnpm -w install` resolves the workspace package.

**Checkpoint**: `pnpm -w install` resolves `@novaflow/analytics`; `pnpm --filter @novaflow/analytics build`
runs (even with an empty barrel).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared contract, the promoted derivation helpers, and the `analytics:read` authorization
action — the spine every user story depends on. No user-story work can begin until these are in place.

**⚠️ CRITICAL**: US1–US4 all read the contract types and the `computeAnalytics` entry point; the route
in US1 cannot be authorized without `analytics:read`.

- [ ] T005 [US1+US2] Define the shared analytics contract in `packages/analytics/src/contract.ts`:
  the `AnalyticsRequest` DTO (`collection`/`type`, `now`, `periods`, `periodMs`, `doneStatus`, `seed`,
  optional `metrics` selector for single-metric requests per FR-016, CFD `range`/`bucketMs`, aging
  `ageBands`) and the `AnalyticsSummary` response DTO with `ForecastMetric`
  (`{ p50, p85, runs, samplesUsed, distribution } | { unavailable: true, reason: 'INSUFFICIENT_HISTORY' }`),
  `CycleTimeStats` (`p50/p85/p95/count`), `ThroughputSeries`, `CfdSeries`, `AgingWipSummary`. Include the
  Zod boundary schemas for request validation (range/bucket/period clamping + reject end-before-start /
  non-positive bucket) and the inferred TS types. (FR-001, FR-004, FR-011, FR-016)
- [ ] T006 [P] [US1+US2] Promote the derivation helpers out of `apps/web/src/lib/insights.ts` into
  `packages/analytics/src/derive.ts`: `backlogCount`, `throughputByPeriod`, `cycleTimes` (verbatim
  behavior, retyped against the shared `GraphNode`, keeping the soft-delete / unparseable / inverted-time
  guards). (FR-005, FR-013)
- [ ] T007 [P] [US3] Add the third action to the authorization matrix in
  `packages/permissions/src/roles.ts`: extend the `Action` union with `'analytics:read'` and set
  `MIN_ROLE['analytics:read'] = 'member'`. (FR-008, FR-015)

**Checkpoint**: contract types + derivation helpers + `analytics:read` action exist; the package typechecks.

---

## Phase 3: User Story 1 — Server-computed forecast & delivery metrics over the API (Priority: P1) 🎯 MVP

**Goal**: A single authenticated `POST /v1/analytics/summary` call returns the forecast, cycle-time
percentiles, and throughput computed server-side from the workspace graph, in a `{ data, meta }` envelope,
with no raw nodes in the response.

**Independent Test**: Seed a workspace with task nodes producing known completions, call the route, assert
returned forecast P50/P85, cycle-time P50/P85/P95, and 12-period throughput match the pure functions for the
same inputs — and that no task node appears in the response.

### Tests for User Story 1 (write first; must FAIL before implementation)

- [ ] T008 [P] [US1] Unit test the compute entry point in
  `packages/analytics/src/compute.unit.test.ts`: `computeAnalytics(nodes, request)` returns forecast +
  cycle-time + throughput equal to `monteCarloCompletion`/`cycleTimeStats`/`throughputByPeriod` for fixed
  inputs; deterministic given a fixed `seed` (two calls byte-equal); `INSUFFICIENT_HISTORY` marker (not a
  throw) when <10 throughput windows; empty-graph → zeroed metrics. (FR-002, FR-010, FR-012, SC-008)
- [ ] T009 [P] [US1] Integration test the route in
  `apps/sync-server/src/analytics-routes.integration.test.ts` (`describe.skipIf(!hasTestDb)`): DB-backed
  happy path asserts `{ data, meta }` shape with forecast/cycle-time/throughput and NO raw nodes; same
  `now`/`seed` twice → identical responses; single-metric vs full-summary selection (FR-016);
  insufficient-history → forecast `unavailable`/`INSUFFICIENT_HISTORY` with other metrics present (no 500);
  a role lacking `analytics:read` → typed `ForbiddenError` and no compute. (FR-001, FR-003, FR-008, FR-010,
  SC-001, SC-006)

### Implementation for User Story 1

- [ ] T010 [US1] Implement `computeAnalytics(nodes, request): AnalyticsSummary` in
  `packages/analytics/src/compute.ts`, composing `derive.ts` + the unchanged `@novaflow/forecasting`
  `monteCarloCompletion`/`cycleTimeStats`; catch the `ValidationFailedError` from `monteCarloCompletion`
  and emit the `INSUFFICIENT_HISTORY` `unavailable` marker; honor the `metrics` selector so only requested
  sections are computed. (FR-002, FR-010, FR-012, FR-016)
- [ ] T011 [US1] Export the contract + compute entry points from `packages/analytics/src/index.ts`
  (re-export `contract`, `derive`, `compute`). (FR-004)
- [ ] T012 [US1] Register `POST /v1/analytics/summary` in `apps/sync-server/src/routes.ts`:
  `requirePrincipal(req)` → `policy.assertCan(policyPrincipal(p), 'analytics:read')` **before any compute**
  → Zod-parse the body via the shared request schema (machine-readable `VALIDATION_FAILED`, never 500) →
  `graph.query(p.workspaceId, { type: req.collection })` (workspace-scoped) → `computeAnalytics(...)` →
  `envelope(summary)`. The route MUST take the workspace id from the resolved principal only, never from
  the body. (FR-001, FR-003, FR-008, FR-009, FR-011)
- [ ] T013 [US1] Add request-scoped structured logging to the route (request id, workspace id, target
  collection, matched node count, compute duration ms) and ensure raw node contents are never logged.
  (FR-014)
- [ ] T014 [P] [US1] Add the typed client method `getAnalyticsSummary(req): Promise<AnalyticsSummary>` to
  `packages/api-client/src/client.ts` (POST `/v1/analytics/summary`, unwrap `.data`, map
  `{ error: { code } }` to typed errors) and export its types from `packages/api-client/src/index.ts`,
  typed against the shared `@novaflow/analytics` contract. (FR-004, FR-016)

**Checkpoint**: US1 fully functional — the route returns forecast/cycle-time/throughput server-side; T008
and T009 pass; MVP demoable.

---

## Phase 4: User Story 2 — Shared analytics contract reused by every client (Priority: P1)

**Goal**: The request shape, response shape, and metric math are defined exactly once in
`@novaflow/analytics`; the web Insights screen sources its numbers from the route/shared contract and the
app-local math in `apps/web/src/lib/insights.ts` is no longer the source of the metric definitions.

**Independent Test**: In a standalone test (no web/mobile app present), import the shared request/response
types and derivation helpers from `@novaflow/analytics` and assert they produce the documented result shape
for fixed node inputs — proving the contract is consumable without re-implementing anything in a client.

### Tests for User Story 2 (write first; must FAIL before implementation)

- [ ] T015 [P] [US2] Unit test the promoted helpers in `packages/analytics/src/derive.unit.test.ts`:
  assert `backlogCount`/`throughputByPeriod`/`cycleTimes` reproduce the old `apps/web/src/lib/insights.ts`
  behavior (port the existing cases) including soft-delete, unparseable, and inverted-time exclusions.
  (FR-005, FR-013, SC-002)
- [ ] T016 [P] [US2] Unit test the boundary schemas in `packages/analytics/src/contract.unit.test.ts`:
  the Zod request schema accepts valid requests, rejects unknown collection / end-before-start range /
  non-positive bucket with machine-readable codes, and clamps pathological bucket/period counts to the
  safe maximum (never unbounded). (FR-011, SC-006)
- [ ] T017 [US2] **Invariant test** `packages/analytics/src/single-source.invariant.test.ts`: for a fixed
  node set + `now` + period config + seed, `computeAnalytics(...)` and the standalone derivation helpers
  produce byte-for-byte identical metric values, and assert each metric has exactly one implementation
  (the helpers/compute are the only source) — proves **single-source-of-math**. (FR-004, FR-005, SC-002,
  SC-004, SC-005)

### Implementation for User Story 2

- [ ] T018 [US2] Re-point `apps/web/src/components/insights-view.tsx` to obtain its numbers from the route
  via `@novaflow/api-client` `getAnalyticsSummary(...)` (TanStack Query), rendering an `ErrorBanner` on
  error (never blank-screen); stop importing the forecasting/insights math directly. (FR-005, SC-005)
- [ ] T019 [US2] Convert `apps/web/src/lib/insights.ts` to a thin re-export shim from `@novaflow/analytics`
  (transition) or delete it once `insights-view.tsx` no longer imports it; move its existing invariant
  coverage into `packages/analytics` (T017). Ensure no app-local copy of the metric math remains. (FR-005,
  SC-004)

**Checkpoint**: web sources numbers from the shared contract/route; exactly one implementation of each
metric in the repo; T015–T017 pass.

---

## Phase 5: User Story 3 — Cumulative Flow Diagram (CFD) metric (Priority: P2)

**Goal**: For a requested time range and bucket size, the service returns an ordered series of buckets each
carrying a per-status cumulative count, plus the ordered status bands.

**Independent Test**: Seed task nodes with known status/timing, request CFD for a range + bucket size,
assert each bucket's per-status cumulative count is correct and the cumulative arrived count per band is
non-decreasing across buckets.

### Tests for User Story 3 (write first; must FAIL before implementation)

- [ ] T020 [P] [US3] Unit test `packages/analytics/src/cfd.unit.test.ts`: ordered buckets with correct
  per-status cumulative counts and stable band order; empty range → all-zero/empty series (not an error);
  end-before-start / non-positive bucket → rejected/validated (no throw of an untyped error); unknown
  custom statuses appear as their own bands; cumulative-per-band is non-decreasing. (FR-006, SC-006)
- [ ] T021 [US3] Extend `apps/sync-server/src/analytics-routes.integration.test.ts` with a CFD case:
  request the CFD metric via the route, assert the bucketed series shape and that bad range / non-positive
  bucket return a typed machine-readable error (never 500). (FR-006, FR-011, SC-006)

### Implementation for User Story 3

- [ ] T022 [US3] Implement the pure metric `cumulativeFlow(nodes, opts): CfdSeries` in
  `packages/analytics/src/cfd.ts` (status-transition timing approximated from `created`/`updated`/`status`
  per Assumptions; soft-delete/unparseable/inverted excluded; bucket count clamped to the safe maximum).
  (FR-006, FR-013)
- [ ] T023 [US3] Wire CFD into `computeAnalytics` in `packages/analytics/src/compute.ts` (honoring the
  `metrics` selector and CFD `range`/`bucketMs` from the request) and export it from
  `packages/analytics/src/index.ts`. (FR-006, FR-016)

**Checkpoint**: CFD available via the route and the shared compute; T020–T021 pass.

---

## Phase 6: User Story 4 — Aging work-in-progress (aging-WIP) metric (Priority: P2)

**Goal**: The service returns each currently-not-done item's open age plus a per-age-band summary, computed
against an explicit `now`.

**Independent Test**: Seed open (not-done) task nodes with known `created` relative to a fixed `now`,
request aging-WIP, assert each item's age equals `now - created` and the age-band counts are correct.

### Tests for User Story 4 (write first; must FAIL before implementation)

- [ ] T024 [P] [US4] Unit test `packages/analytics/src/aging.unit.test.ts`: each in-progress item's age
  equals `now - created` in the documented unit; configurable age bands count correctly; all-done → empty
  list (not an error); items with unparseable / inverted timestamps are excluded rather than corrupting the
  result. (FR-007, FR-013)
- [ ] T025 [US4] Extend `apps/sync-server/src/analytics-routes.integration.test.ts` with an aging-WIP case:
  request the metric with an explicit `now`, assert the in-progress list + age-band summary shape and the
  done-only → empty-list behavior. (FR-007)

### Implementation for User Story 4

- [ ] T026 [US4] Implement the pure metric `agingWip(nodes, opts): AgingWipSummary` in
  `packages/analytics/src/aging.ts` (not-done items only; age = `now - created`; per-band counts from the
  request's `ageBands` with safe defaults <1w / 1–2w / 2–4w / >4w; exclude soft-deleted/unparseable/
  inverted). (FR-007, FR-013)
- [ ] T027 [US4] Wire aging-WIP into `computeAnalytics` in `packages/analytics/src/compute.ts` (honoring
  the `metrics` selector and `ageBands`/`now` from the request) and export it from
  `packages/analytics/src/index.ts`. (FR-007, FR-016)

**Checkpoint**: All four user stories independently functional; the full summary returns forecast +
cycle-time + throughput + CFD + aging-WIP.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Prove the cross-cutting safety invariants and finalize permission/contract coverage.

- [ ] T028 [US1+US3+US4] **Invariant test** `apps/sync-server/src/analytics-tenant-scope.invariant.test.ts`
  (`describe.skipIf(!hasTestDb)`): seed two workspaces; an analytics request authenticated for workspace A
  reflects only A's nodes and zero B data (**workspace-isolation**, FR-009/SC-007); assert the response
  payload contains no node ids / properties / raw nodes and that payload size is bounded by period/bucket
  config rather than node count (**no-raw-node-leakage**, FR-003/SC-003). (SC-003, SC-007)
- [ ] T029 [P] [US3] Update the permissions tests in `packages/permissions/src/roles.unit.test.ts`:
  assert `analytics:read` is gated at `member` (a `guest` is denied, a `member`+ is allowed). (FR-008,
  FR-015)
- [ ] T030 [P] Update the coding-agent context / quickstart so a second client can call the route and read
  the payload: refresh `specs/048-backend-analytics-forecasting/quickstart.md` with the request/response
  example and run it as a sanity check. (SC-005)
- [ ] T031 Run the full gate (`pnpm turbo run typecheck lint build` + Vitest `unit`/`integration`/
  `invariants`) and confirm green; verify no second implementation of any metric remains in the repo
  (`apps/web/src/lib/insights.ts` no longer holds the math). (SC-004)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — start immediately.
- **Foundational (Phase 2)**: depends on Setup. **BLOCKS all user stories** (contract, helpers, and the
  `analytics:read` action are prerequisites for every story).
- **US1 (Phase 3)**: depends on Foundational. The route + client + compute entry point — the MVP and the
  spine US3/US4 extend.
- **US2 (Phase 4)**: depends on Foundational; the web rewire (T018/T019) depends on the client method
  (T014, US1). US2 tests (T015–T017) depend only on Foundational and can begin alongside US1.
- **US3 (Phase 5)** and **US4 (Phase 6)**: depend on Foundational and on US1's `computeAnalytics`
  (T010) + route (T012) into which they wire. US3 and US4 are independent of each other.
- **Polish (Phase 7)**: depends on US1 (route) for T028; on the `analytics:read` action for T029; on all
  desired stories for T031.

### Within each user story

- Tests are written first and must FAIL before implementation (constitution: invariant-first).
- In US1: compute (T010) before route (T012) before logging (T013); client (T014) is parallel-safe.
- In US3/US4: the pure metric (T022 / T026) before wiring into `computeAnalytics` (T023 / T027).
- A story is complete and independently testable before moving to the next priority.

### Parallel opportunities

- **Setup**: T002, T003, T004 run in parallel (different files) after T001.
- **Foundational**: T006 (`derive.ts`) and T007 (`roles.ts`) run in parallel with each other and with the
  contract (T005); T005 is the only one US1's compute strictly waits on.
- **Story tests**: within each story the `[P]` test tasks run together — T008+T009 (US1), T015+T016 (US2),
  T020 (US3), T024 (US4).
- **Cross-story**: once Foundational completes, US3 (T020/T022) and US4 (T024/T026) can be built in
  parallel by different developers; US2's package-level tests (T015–T017) can proceed alongside US1.
- **Polish**: T028, T029, T030 are independent files and run in parallel; T031 (the gate) runs last.

---

## Notes

- `[P]` = different files, no dependency on an unfinished task.
- DB-backed integration/invariant tests use `describe.skipIf(!hasTestDb)` and skip cleanly when
  `TEST_DATABASE_URL` is unset (constitution Development Workflow).
- The route is a safe read (`POST` only carries the body), so no `Idempotency-Key` is required; repeated
  calls are deterministic given inputs.
- No database migration, no new table, no new edge type — analytics is a read-only projection over `nodes`.
