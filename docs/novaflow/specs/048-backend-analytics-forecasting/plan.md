# Implementation Plan: Backend Analytics Service — Forecasting API, CFD & Aging-WIP

**Branch**: `048-backend-analytics-forecasting` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/048-backend-analytics-forecasting/spec.md`

## Summary

Move NovaFlow's delivery analytics off the browser and behind a versioned server route. Today the web
`InsightsView` downloads every `task` node and runs `@novaflow/forecasting` + `apps/web/src/lib/insights.ts`
in-component, so mobile gets nothing, large workspaces ship every node to the client, the derivation math is
web-only, and two product-required metrics (CFD, aging-WIP) do not exist anywhere.

Approach: (1) create a new framework-agnostic domain package `@novaflow/analytics` that owns the *shared
analytics contract* (request/response DTOs + Zod boundary schemas) and the derivation helpers
(backlog, throughput-by-period, cycle-times) **promoted out of** `apps/web/src/lib/insights.ts`, plus two
**new** pure metric functions (CFD, aging-WIP). It composes the existing `@novaflow/forecasting` pure
functions (`monteCarloCompletion`, `cycleTimeStats`) unchanged for parity. (2) Add a read-only
`POST /v1/analytics/summary` route to `apps/sync-server` that loads workspace-scoped nodes via the existing
`GraphService.query(workspaceId, { type })`, runs the shared `computeAnalytics(...)` projection, and returns
a `{ data, meta }` envelope containing only the metric payload (never the raw nodes). (3) Add an
`analytics:read` action to `@novaflow/permissions` so the capability is grantable independently of node
mutation, enforced via the existing `PolicyService.assertCan` before any compute. (4) Re-point the web
`InsightsView` at the route through `@novaflow/api-client`, deleting the app-local metric math so the
derivation lives in exactly one place. Mobile rendering is a later frontend epic; this epic ships the
contract + route mobile will consume.

## Technical Context

**Language/Version**: TypeScript (strict; `noUncheckedIndexedAccess` already in force per `forecast.ts`),
Node for the sync-server, React 19 for web.

**Primary Dependencies**: Fastify + `ws` sync-server (`apps/sync-server`); raw `pg` + the hand-written SQL
migration runner (`packages/database`); existing domain packages `@novaflow/forecasting` (reused as-is),
`@novaflow/graph-core` (`GraphService.query`, `PgNodeRepository`), `@novaflow/permissions` (`PolicyService`,
`Action` union), `@novaflow/shared-kernel` (`envelope`, `ValidationFailedError`, `ForbiddenError`,
`UnauthorizedError`, `systemClock`); Zod for boundary validation; `@novaflow/api-client` for the typed web
client; React 19 + Vite + TanStack Query + Zustand (web); bare React Native (mobile, contract-only this epic).

**Storage**: PostgreSQL via the existing `nodes` table, read-only and workspace-scoped through
`GraphService.query`. **No new tables, no migration, no new edges, no persisted analytics nodes** — analytics
is a pure read/projection (synchronous in the request path for the dataset sizes in scope; a materialized /
cached pipeline is an out-of-scope future enhancement per Assumptions).

**Testing**: Vitest projects `unit` / `integration` / `invariants`. Pure metric functions and DTO schemas
are unit-tested in `@novaflow/analytics`; the route is integration-tested in `apps/sync-server` (DB-backed,
skips cleanly when `TEST_DATABASE_URL` is unset per the constitution); workspace-isolation and
"raw nodes never leave the server" / "single implementation of the math" are invariant-tested.

**Target Platform**: Linux/Node sync-server (server compute); browser (web client consuming the route);
React Native (contract consumer, deferred UI). All metric code is browser-safe and server-safe (no Node-only
APIs), matching the existing browser-safe `@novaflow/forecasting`.

**Project Type**: Monorepo (pnpm workspaces + Turborepo): a new shared domain package + a new sync-server
route + a web client edit. No standalone new app.

**Performance Goals**: Analytics response payload size is bounded by the configured period/bucket/age-band
counts, **independent of node count** (SC-003: a 50k-node workspace returns only the metric payload). Compute
is a single bounded pass over the workspace's matching nodes plus the existing 1000-run Monte-Carlo.

**Constraints**: Never a 500 on bad input (Art. IX) — malformed range / non-positive bucket / unknown
collection / insufficient forecast history all return typed machine-readable codes (`VALIDATION_FAILED`,
`INSUFFICIENT_HISTORY`). Deterministic given inputs: the only randomness (Monte-Carlo draw) is caller-seedable
(FR-012). Pathological bucket parameters are clamped/rejected, never allowed to allocate unboundedly. No raw
node contents in logs (FR-014).

**Scale/Scope**: One new route, one new package (~5 source files + tests), an `analytics:read` action, and a
web refactor removing `apps/web/src/lib/insights.ts` as the math source. (This web refactor of `InsightsView`
is **interim** — superseded by epic 049's dashboard canvas, which consumes this package's `@novaflow/analytics`
contract; 048 remains the owner of the package, route, and `analytics:read` action.) Targets workspaces up to
tens of thousands of task nodes computed synchronously.

## Constitution Check

*GATE: must pass before Phase 0 research; re-checked after Phase 1 design.*

| Principle | Relevance | Status |
|---|---|---|
| **II. Workspace isolation** (NON-NEGOTIABLE) | Analytics reads nodes; it MUST read only the caller's workspace. | **PASS** — compute is scoped to `principal.workspaceId` via `GraphService.query(workspaceId, { type })`, which is workspace-scoped at the repository port (`ports.ts:20`). The route never accepts a workspace id from the body; it uses the resolved principal's. A cross-tenant invariant test (FR-009 / SC-007) asserts no workspace-B data ever appears. |
| **III. Authorization — RBAC** (NON-NEGOTIABLE) | A read-only protected action; server is the sole authority. | **PASS** — adds `analytics:read` to the `Action` union (`roles.ts`) with `MIN_ROLE['analytics:read'] = 'member'`, enforced by `policy.assertCan(policyPrincipal(p), 'analytics:read')` **before any compute** (FR-008, FR-015). A role lacking it gets a typed `ForbiddenError`; no analytics computed. Client role only drives UI. (Per-node `created_by` ownership is N/A: analytics is a workspace-level aggregate read, not a per-node mutation — no ownership branch is relied upon.) |
| **IX. API & error discipline** (NON-NEGOTIABLE) | New `/v1` route. | **PASS** — `POST /v1/analytics/summary` returns the `{ data, meta }` envelope via `envelope(...)`; Fastify JSON-schema + a Zod boundary parse reject malformed input with machine-readable codes (never 500); insufficient forecast history returns an `unavailable` marker with `INSUFFICIENT_HISTORY`, not an error (FR-010, FR-011, SC-006). The web client unwraps `.data` and maps `{ error: { code } }` to typed errors; `InsightsView` renders a banner, never blank-screens, on error. |
| **X. Clean / hexagonal architecture** | "Shared core, thin shells"; logic in framework-agnostic packages. | **PASS** — all metric math (existing forecasting + new derivation/CFD/aging) lives in domain packages (`@novaflow/forecasting`, new `@novaflow/analytics`) with no infrastructure dependency; the route and React component are thin shells. App-local math in `apps/web/src/lib/insights.ts` is removed as the source (FR-004, FR-005, SC-004: exactly one implementation). Cross-module use goes through package exports, no back-edges. Strict TS + Zod boundary validation. |
| **I. Graph integrity & invariants** (NON-NEGOTIABLE) | Every feature names ≥1 safety invariant. | **PASS** — named invariants: (a) **workspace-isolation** (analytics over workspace A never reflects workspace B); (b) **no-raw-node-leakage** (the response payload contains zero node ids/properties — size bounded by period/bucket config, not node count); (c) **single-source-of-math** (server route and the shared helpers agree byte-for-byte on identical inputs). Analytics introduces no nodes/edges and stores nothing, so no aggregate rule or cycle rule is touched. |
| **V. Temporal & append-only** (NON-NEGOTIABLE) | Touches `audit_log` / `crdt_ops`? | **PASS (N/A)** — analytics is read-only over `nodes`; it writes nothing, so the append-only triggers and history-as-source-of-truth are untouched. (Status transitions are approximated from node `created`/`updated`/`status` per the spec's Assumptions, exactly as the current web behavior; a precise status-history derivation from `audit_log`/`crdt_ops` is explicitly out of scope.) |
| **VI. Idempotency & exactly-once** | Unsafe writes need an `Idempotency-Key`. | **PASS (N/A)** — the analytics route is a safe read (`POST` is used only to carry the request body); it produces no side effects, so no idempotency key is required. Repeated calls are deterministic given inputs (FR-012, SC-002). |
| **VII. Sandbox & egress safety** | Untrusted/third-party code? | **PASS (N/A)** — analytics runs only first-party deterministic pure functions in-process; no user-supplied code, no network egress, no sandbox surface. Bucket parameters are clamped to a safe maximum so a pathological request cannot allocate unboundedly (a non-egress DoS guard). |
| **VIII. Privacy & E2EE** | Personal-data subgraph / E2EE matrix? | **PASS (N/A)** — analytics aggregates over task-node delivery metadata (`status`, timestamps); it returns counts/percentiles, not personal-data exports, and embeds no raw node contents (FR-003). Logs carry request id + workspace context only, never raw node contents (FR-014). |
| **Observability** (Security/Operability) | Shippable services need structured logging + request ids. | **PASS** — the route emits request-scoped structured logging (request id, workspace id, target collection, node count, compute duration) and never logs raw node contents (FR-014), consistent with the operability requirement. |

No deviations require justification — see Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/048-backend-analytics-forecasting/
├── plan.md              # This file (/speckit-plan output)
├── spec.md              # Already written
├── research.md          # Phase 0 output (/speckit-plan)
├── data-model.md        # Phase 1 output (/speckit-plan) — DTO/contract entity definitions
├── quickstart.md        # Phase 1 output (/speckit-plan) — call the route, read the payload
├── contracts/           # Phase 1 output — analytics request/response JSON-schema + DTO contract
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
packages/analytics/                              # NEW shared domain package @novaflow/analytics
├── package.json                                 # deps: @novaflow/forecasting, @novaflow/shared-kernel, zod
├── tsconfig.json
├── tsup.config.ts
└── src/
    ├── index.ts                                 # re-exports the contract + compute entry points
    ├── contract.ts                              # SHARED DTOs: AnalyticsRequest, AnalyticsSummary,
    │                                            #   ForecastMetric (incl. {unavailable, reason}),
    │                                            #   CycleTimeStats, ThroughputSeries, CfdSeries,
    │                                            #   AgingWipSummary + Zod schemas (boundary validation)
    ├── derive.ts                                # PROMOTED from apps/web/src/lib/insights.ts:
    │                                            #   backlogCount, throughputByPeriod, cycleTimes
    ├── cfd.ts                                    # NEW pure metric: cumulativeFlow(...)
    ├── aging.ts                                  # NEW pure metric: agingWip(...)
    ├── compute.ts                               # computeAnalytics(nodes, request): AnalyticsSummary
    │                                            #   — composes derive + @novaflow/forecasting + cfd + aging
    ├── derive.unit.test.ts                       # unit: parity with old insights.ts behavior
    ├── cfd.unit.test.ts                          # unit: CFD bucketing / bands / empty / invalid range
    ├── aging.unit.test.ts                        # unit: aging bands / age math / exclusions
    ├── contract.unit.test.ts                     # unit: Zod schema accept/reject; clamping
    └── single-source.invariant.test.ts          # invariant: one implementation; helpers == compute output

apps/sync-server/src/
├── routes.ts                                    # EDIT: register POST /v1/analytics/summary
│                                                #   (requirePrincipal → assertCan('analytics:read')
│                                                #    → GraphService.query → computeAnalytics → envelope)
├── analytics-routes.integration.test.ts         # NEW integration: DB-backed route happy-path,
│                                                #   single-metric vs full summary, INSUFFICIENT_HISTORY,
│                                                #   bad-range/non-positive-bucket → typed error (no 500)
└── analytics-tenant-scope.invariant.test.ts     # NEW invariant: cross-workspace isolation +
                                                 #   no-raw-node-leakage in the response

packages/permissions/src/
├── roles.ts                                     # EDIT: add 'analytics:read' to Action + MIN_ROLE
└── policy.unit.test.ts (or roles test)          # EDIT/ADD: analytics:read gating per role

packages/api-client/src/
└── (analytics client method)                    # EDIT/ADD: getAnalyticsSummary(req) typed against
                                                 #   the shared @novaflow/analytics contract

apps/web/src/
├── components/insights-view.tsx                 # EDIT: source numbers from the route via api-client;
│                                                #   stop importing forecasting/insights math directly
│                                                #   (interim; epic 049 replaces this view with the
│                                                #    dashboard canvas over the same @novaflow/analytics
│                                                #    contract)
└── lib/insights.ts                              # REMOVED as the math source (re-export shim from
                                                 #   @novaflow/analytics during transition, then deleted);
                                                 #   its invariant test moves to packages/analytics

apps/mobile/                                     # NO code this epic; consumes the shared contract later
```

**Structure Decision**: Web-application + shared-package layout on the existing monorepo. The metric math is
centralized in a **new** framework-agnostic domain package `@novaflow/analytics` (the constitution's
"shared core, thin shells" / hexagonal rule, FR-004/FR-005, SC-004), which reuses the **existing**
`@novaflow/forecasting` pure functions unchanged for parity and adds the two new metrics. The server route is
**added** to the existing `apps/sync-server/src/routes.ts` (no new app, consistent with how all `/v1` routes
are mounted today). `@novaflow/permissions` is **extended** with one read-only action. `@novaflow/api-client`
is **extended** with one typed call. `apps/web` is **edited** to consume the route and drop its local math.
No database migration, no new table, no new edge type.

## Complexity Tracking

> No constitutional deviations. All principles are PASS or justified-N/A above; this section is intentionally
> empty. The one net-new package (`@novaflow/analytics`) is required by Art. X (shared core, single
> implementation of the math, FR-004/FR-005/SC-004) and is the *simpler* alternative to duplicating
> derivation logic per client or coupling it to the sync-server.
