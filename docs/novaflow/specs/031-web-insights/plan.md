# Implementation Plan: Web Insights — Forecasting & Cycle-Time Dashboard

**Branch**: `031-web-insights` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/031-web-insights/spec.md`

## Summary

Surface PRD §1 delivery analytics in the web app — a single Insights dashboard that answers "when will
this be done?" probabilistically. The forecasting engine (`@novaflow/forecasting`: Monte Carlo
completion, cycle-time percentiles, nearest-rank percentile) already existed and was gate-green, but
nothing in the product consumed it. This feature is the thin, browser-safe presentation slice that turns
that engine into a visible view, deriving its inputs from the task graph the SPA already fetches.

Three panels in one view (`/insights`):

1. **Forecast (P1)** — count the open backlog, derive a 12-week empirical throughput history from done
   tasks, run `monteCarloCompletion` over it, and show P50/P85 completion estimates in weeks. When history
   is too thin the engine throws `ValidationFailedError`; the view catches it and shows a graceful worded
   message rather than crashing.
2. **Cycle time (P2)** — derive each done task's created→updated span in days and show P50/P85/P95 via
   `cycleTimeStats`; show an explicit empty state when no task is done.
3. **Throughput (P2)** — a 12-bar weekly sparkline of completions, oldest-first / most-recent-last, height
   normalised against `max(1, ...samples)` so an empty history can't divide by zero.

**Technical approach**: add one new pure derivations module (`apps/web/src/lib/insights.ts`) and one new
React view (`apps/web/src/components/insights-view.tsx`), wire a `/insights` route and nav entry into the
existing app shell, and add `@novaflow/forecasting` as a workspace dependency of `apps/web`. No backend
change, no migration, no new package. The named safety invariant — **FORECAST: derived inputs are correct,
the forecast is reproducible and monotonic** — is proven by a new invariant test
(`apps/web/src/lib/insights.invariant.test.ts`). The scheduling / critical-path dashboard was deliberately
deferred because it needs a `GET /v1/edges` list endpoint that did not yet exist (later delivered as
`040-graph-edge-api`).

## Technical Context

**Language/Version**: TypeScript (strict) targeting the browser, per the locked stack.

**Primary Dependencies**: `@novaflow/forecasting` (`monteCarloCompletion`, `cycleTimeStats`, plus the
`Forecast` type — newly added as an `apps/web` workspace dependency); `@novaflow/api-client` (the
`GraphNode` type, consumed by the pure derivations and the view); React 19 + Vite; TanStack Query (via the
existing `useNodes` hook); `react-router` (the app-shell `Route`/nav). The forecasting package is
browser-safe — it depends only on `@novaflow/shared-kernel` — which is what makes the all-client-side
derivation possible.

**Storage**: None added. The view reads task nodes through the existing `useNodes('tasks')` →
`client.query('tasks')` path, which is workspace-scoped by its TanStack Query key. No table, migration, or
persistence logic is introduced.

**Testing**: Vitest projects — `unit` (the `InsightsView` component under jsdom via
`insights-view.unit.test.tsx`: forecast P50/P85 render with enough history, graceful messages with none)
and `invariants` (the named FORECAST invariant in `insights.invariant.test.ts`: backlog counting,
throughput bucketing, cycle-time derivation, and the seeded/monotonic Monte Carlo property). The
forecasting engine carries its own separate `forecast.invariant.test.ts` in `packages/forecasting`.

**Target Platform**: Modern-browser web SPA (Vite). Mobile (React Native) is out of scope for this feature.

**Project Type**: Web application — a React SPA (`apps/web`) over shared domain/client packages
(`packages/*`). This feature touches only the web app and consumes an existing package.

**Performance Goals**: All derivations are linear scans over the workspace's task list plus a bounded
Monte Carlo (default runs in the engine); no per-feature perf target beyond not blocking the render. The
sparkline normalises against `max(1, ...samples)` to avoid divide-by-zero.

**Constraints**: No backend endpoint / migration / schema change (FR-002); every panel degrades gracefully
on thin data and no surface blank-screens (loading indicator, error banner, and three worded empty/thin
states); derivations are pure with randomness confined to the seeded Monte Carlo draw (FR-013).

**Scale/Scope**: Small. Two new web files (one pure lib, one view) + two new test files, a one-line route
and one nav entry in the app shell, and a single `package.json` dependency addition. The diff is
+250 lines across 7 files (6 source/test + `pnpm-lock.yaml`).

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. The analytics are derived from graph nodes
  (tasks) without denormalising or duplicating them; backlog, throughput, and cycle time are computed
  views, never stored. The feature ships its own named safety property — **FORECAST** —
  (`apps/web/src/lib/insights.invariant.test.ts`): the derived backlog/throughput/cycle-time inputs are
  asserted correct against fixtures, and the Monte Carlo forecast over them is asserted reproducible
  (seeded) and monotonic (P85 ≥ P50).
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. The view reads tasks only through
  `useNodes('tasks')`, whose TanStack Query key is scoped by `workspaceId` and is `enabled` only when a
  workspace is present; on workspace switch the existing cache-purge behaviour applies. The Insights view
  introduces no new fetch path and so inherits the existing per-tenant isolation — no cross-workspace data
  can reach the derivations.
- **IX. API & error discipline** — PASS. No UI surface blank-screens on error: the view renders a `Loading`
  indicator while the task list is in flight and an `ErrorBanner` (the existing `status.tsx` components) on
  fetch error, and shows worded fallbacks for thin forecast history, no completed tasks, and an empty
  throughput series. The forecasting engine throws a typed `ValidationFailedError` on insufficient history,
  which the view catches and translates into a message rather than propagating.
- **X. Clean / hexagonal architecture** — PASS. The analytics math lives in the framework-agnostic
  `@novaflow/forecasting` package (reused unchanged); the per-graph derivations live in a pure, dependency-
  free module (`lib/insights.ts`) with randomness confined to the engine's seeded draw; the React
  component (`insights-view.tsx`) is thin presentation that just wires the hook → derivations → engine →
  panels. Strict TypeScript throughout; the `GraphNode` boundary type is imported from `api-client`.

Not touched by this feature (no gate impact): III Authorization (read-only display of the caller's own
already-authorized task list, no new protected action), IV CRDT correctness, V Temporal/append-only,
VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE — this feature adds no write, no collaborative
op, no history/audit mutation, no untrusted code, and no new auth surface.

## Project Structure

### Documentation (this feature)

```text
specs/031-web-insights/
├── spec.md              # Feature spec (this as-built backfill)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ — no open research question, no schema change, no new
contract; the forecasting types and the `GraphNode` shape already exist in the consumed packages.)

### Source Code (repository root) — real monorepo paths

```text
apps/web/
├── package.json                                   # EDIT: add "@novaflow/forecasting": "workspace:*"
└── src/
    ├── lib/
    │   ├── insights.ts                            # NEW: pure derivations over GraphNode[] —
    │   │                                          #   backlogCount, throughputByPeriod, cycleTimes
    │   └── insights.invariant.test.ts             # NEW: NAMED SAFETY INVARIANT "FORECAST" —
    │                                              #   correct backlog/throughput/cycle-time +
    │                                              #   seeded-reproducible, monotonic Monte Carlo
    ├── components/
    │   ├── insights-view.tsx                      # NEW: InsightsView — Forecast P50/P85,
    │   │                                          #   Cycle time P50/P85/P95, 12-week throughput
    │   │                                          #   sparkline; loading/error/empty fallbacks
    │   ├── insights-view.unit.test.tsx            # NEW: jsdom component tests — forecast renders
    │   │                                          #   with history; graceful message with none
    │   └── app-shell.tsx                          # EDIT: import InsightsView; add ['/insights',
    │                                              #   'Insights'] nav entry + <Route path="/insights">
    ├── hooks/
    │   └── use-nodes.ts                           # REUSE: useNodes('tasks') (workspace-scoped) — no change
    ├── theme.ts                                   # REUSE: panel/accent/muted styling tokens — no change
    └── components/status.tsx                      # REUSE: Loading / ErrorBanner — no change

packages/forecasting/src/                          # REUSE (unchanged) — consumed, not modified
├── forecast.ts                                    #   monteCarloCompletion, cycleTimeStats, percentile
├── index.ts                                       #   re-exports
└── forecast.invariant.test.ts                     #   the engine's own FORECAST invariant (pre-existing)

pnpm-lock.yaml                                      # EDIT: lockfile entry for the new web→forecasting link
```

**Structure Decision**: Web-application layout over the existing NovaFlow monorepo. **No new package is
created and no backend is touched.** The feature adds two web source files (a pure `lib/insights.ts` and a
presentation `insights-view.tsx`) plus their two test files, edits the app shell to register the route and
nav, and adds one workspace dependency. The forecasting analytics package is **reused unchanged** — this
slice is deliberately just its missing presentation surface, in line with Principle X (logic in shared
packages, thin React shells) and the spec's "no new persistence / no new endpoint" constraint.

## Complexity Tracking

No constitutional deviations. This feature is a pure presentation slice over an existing browser-safe
package; it introduces no new package, no migration, no backend endpoint, and no new architectural pattern.
The one scoped-out item — the scheduling / critical-path dashboard — was deferred for a real dependency
reason (it requires a `GET /v1/edges` list endpoint that did not yet exist) and tracked as a separate
backend follow-up rather than forced into this slice. Complexity Tracking is therefore not applicable.
