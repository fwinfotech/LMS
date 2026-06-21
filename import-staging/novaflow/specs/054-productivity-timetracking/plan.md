# Implementation Plan: Productivity — WIP Limits, Celebrations & Time-Tracking

**Branch**: `054-productivity-timetracking` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/054-productivity-timetracking/spec.md`

## Summary

Make focus/time-tracking durable and the My Day surface productivity-aware. Today the Pomodoro timer
lives entirely in React component state (`apps/web/src/lib/pomodoro.ts` + `pomodoro-timer.tsx`): when
the tab closes the count evaporates and nothing reaches the graph, so no downstream consumer (reporting,
forecasting) can ever see real work. My Day (`apps/web/src/components/my-day-view.tsx` over
`packages/view-blocks/src/my-day.ts`) buckets only by due date — there is zero WIP or celebration logic.

The approach, in three independently-shippable slices that map 1:1 to the spec's user stories:

1. **Durable time-tracking (P1)** — introduce a `TimeEntry` graph node type (start/end/duration/source/
   note) created via the existing `POST /v1/nodes` unsafe-write surface, linked to its task by a new
   `tracked_for` edge and to its author by the existing `created_by` ownership edge. A focus session is a
   client-side precursor that heartbeats and materializes into a TimeEntry on stop; creates carry an
   `Idempotency-Key` so offline replay yields exactly one node. A pure `time-tracking` derivation
   (total-per-task, validate start/end/cap) lives in a shared package.
2. **WIP limits (P2)** — pure read-side derivation in `view-blocks`: count owned in-progress tasks, compare
   to a per-workspace (optional per-user) limit stored in workspace/account `properties` jsonb, and surface
   an over-limit warning in My Day. No new write path.
3. **Celebrations & real throughput (P3)** — a client-side, coalesced celebration on a genuine open→done
   transition, plus a pure throughput projection (completed tasks per period over a window, timezone-
   consistent, reopen-safe) shaped as `ForecastInput.throughputSamples` so `packages/forecasting` /
   epic 048's analytics route consume real data instead of synthetic samples.

Web is the primary shell; all reusable logic (validation, totals, WIP, throughput, celebration coalescing)
lives in framework-agnostic packages so bare-RN mobile and epic 048's backend route reuse it unchanged.

## Technical Context

**Language/Version**: TypeScript (strict, `noUncheckedIndexedAccess`) across all packages and apps.

**Primary Dependencies**: Fastify + `ws` sync-server (Node) with raw `pg`; React 19 + Vite + TanStack
Query + Zustand (web); bare React Native (mobile); Yjs behind `@novaflow/crdt`; Zod / JSON-schema for
boundary validation. New work reuses existing domain packages — `graph-core` (node/edge types),
`view-blocks` (My Day + WIP derivation), `forecasting` (throughput shape), `permissions` (ownership policy),
`api-client` (typed client + offline queue), `shared-kernel` (envelope, typed errors, clock).

**Storage**: PostgreSQL via the hand-written SQL migration runner (`packages/database`). TimeEntry reuses
the existing `nodes`/`edges` tables (no new content table) — `nodes(workspace_id, type='TimeEntry',
properties jsonb)` plus `edges(type='tracked_for')` and the existing `created_by` edge for ownership.
Idempotency reuses the existing `idempotency_keys` table and `Idempotency-Key` preHandler. WIP-limit config
is jsonb on the workspace/account row (configuration, not graph content). Audit rides the append-only
`audit_log`.

**Testing**: Vitest with the three project lanes — `unit` (pure derivations: validation, per-task totals,
WIP threshold, throughput bucketing, celebration coalescing), `integration` (DB-backed TimeEntry
create/read/aggregate, workspace scoping, idempotent replay — skips cleanly when `TEST_DATABASE_URL` is
unset), and `invariants` (named safety properties: zero cross-workspace/cross-user leakage, exactly-once
on replay, no double-count of reopened completions, total = exact sum).

**Target Platform**: Node sync-server (Linux/macOS); modern browsers (web SPA); iOS/Android via bare RN.

**Project Type**: Web application + mobile + shared TypeScript monorepo (pnpm workspaces + Turborepo).

**Performance Goals**: Focus heartbeat at most every 60s (FR-003) so an unexpected exit loses ≤ one cadence
interval (SC-002). WIP/celebration derivations are pure and run per render over the already-fetched My Day
task set (no extra round-trip). Throughput is a single windowed pass over task/TimeEntry nodes.

**Constraints**: Never a 500 for bad input — invalid TimeEntry (end < start, duration > 24h cap) returns a
machine-readable error code in the `{ data, meta }` envelope (FR-009, SC-010). All TimeEntry reads/writes/
aggregations are workspace-scoped and ownership-enforced server-side (FR-010, FR-011). TimeEntry edits are
new ops; audit history is append-only (FR-012, FR-025). At most one active focus session per user (FR-007).

**Scale/Scope**: Per-user/per-workspace productivity surface — TimeEntry counts scale with logged sessions
(tens–hundreds/user/day worst case); throughput windows are bounded (e.g. 12 periods). One new node type,
one new edge type, one shared derivation module, web UI extensions, plus the throughput projection feeding
epic 048. Depends on epic 048 (forecasting/analytics consumer) and epic 040 (graph/edge write surface +
`created_by` ownership it builds on).

## Constitution Check

*GATE: re-checked after design — no violations; no Complexity Tracking entries required.*

| Principle | Relevance to this epic | Status |
|-----------|------------------------|--------|
| I. Graph integrity & invariants | TimeEntry is a first-class node; `tracked_for` is a real edge; a task's total time is a pure sum over inbound `tracked_for` (no duplication). Named invariant: total tracked time = exact sum of entry durations (SC-004), and throughput never double-counts a reopened completion (SC-008). | PASS |
| II. Multi-tenancy — workspace isolation | Every TimeEntry node/edge carries `workspace_id`; all reads, aggregations, WIP counts, and throughput are filtered by the principal's `workspaceId`. Invariant test: a TimeEntry / WIP count in workspace A is unreachable from workspace B (SC-006). | PASS |
| III. Authorization — node/edge RBAC | TimeEntry create/edit gated by `node:create`/`node:update` and `created_by` ownership via `PolicyService.canModifyNode`; a user may only log/edit their own entries against tasks they can see. Server is sole authority; celebration UI is affordance-only. Relies on epic 040's `created_by` enforcement (Assumptions). | PASS |
| V. Temporal & append-only | TimeEntry corrections are new ops over the node; `audit_log` records create/edit and celebration-triggering completions, never destructive overwrite (FR-012, FR-025). | PASS |
| VI. Idempotency & exactly-once | TimeEntry create is an unsafe write carrying a client `Idempotency-Key` (+ natural id); reuses the existing claim-first `idempotency_keys` preHandler so a retried/offline-replayed create yields exactly one node (FR-008, SC-003). Offline mutations route through `api-client`'s existing offline queue. | PASS |
| IX. API & error discipline | All responses use the `{ data, meta }` envelope and machine-readable error codes via `shared-kernel` typed errors; invalid TimeEntry input returns a precise validation code, never a 500 (FR-009, SC-010). `/v1` versioning preserved (creates ride existing `/v1/nodes`, `/v1/edges`). | PASS |
| X. Clean / hexagonal architecture | Validation, per-task totals, WIP derivation, throughput projection, and celebration coalescing are pure functions in framework-agnostic packages (`view-blocks`, plus a `time-tracking` module / `forecasting` shape); React/RN are thin presentation; no domain→infra back-edge. | PASS |
| Stack — shared core, thin shells | Mobile parity guaranteed by building the derivation core once in shared packages; epic 048's backend route consumes the same throughput shape (no re-implementation). | PASS |
| IV. CRDT correctness | TimeEntry is scalar/structured content (start/end/duration), not collaborative rich text; no Yjs op surface introduced. | N/A |
| VII. Sandbox & egress safety | No workflow/connector/third-party code execution introduced by this epic. | N/A |
| VIII. Privacy & E2EE | No new E2EE surface; TimeEntry is workspace data covered by the existing subject-access subgraph and audit. | N/A |

## Project Structure

### Documentation (this feature)

```text
specs/054-productivity-timetracking/
├── plan.md              # This file
├── research.md          # Phase 0 output (/speckit-plan)
├── data-model.md        # Phase 1 output — TimeEntry node, tracked_for edge, WipLimit config, throughput projection
├── quickstart.md        # Phase 1 output — start/stop a session, log manual time, see total, trip a WIP warning
├── contracts/           # Phase 1 output — TimeEntry create/list shapes, WIP-limit config shape, throughput series DTO
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
packages/
├── graph-core/src/domain/
│   ├── node-types.ts                     # EXTEND: add `TimeEntry` to SYSTEM_NODE_TYPES
│   │                                     #   (startedAt:date, endedAt:date, durationSeconds:number,
│   │                                     #    source:enum[focus,manual], note:string?)
│   ├── edge-types.ts                     # EXTEND: add `tracked_for` to SYSTEM_EDGE_TYPES
│   └── *.unit.test.ts                    # EXTEND: node/edge type registry coverage
├── view-blocks/src/
│   ├── my-day.ts                         # EXTEND: bucketing stays; consumed alongside WIP derivation
│   ├── wip.ts                            # NEW: pure WIP — count owned in-progress vs limit, inclusive boundary
│   ├── wip.unit.test.ts                  # NEW: threshold + at-limit + zero/negative-limit cases
│   ├── time-tracking.ts                  # NEW: pure validation (end≥start, dur≥0, 24h cap) + per-task total sum
│   ├── time-tracking.unit.test.ts        # NEW: validation + totals
│   ├── celebrations.ts                   # NEW: pure open→done transition detection + per-batch coalescing
│   ├── celebrations.unit.test.ts         # NEW: single-fire + bulk coalesce + reopen re-fire
│   ├── types.ts                          # EXTEND if a shared TimeEntry/WipLimit view type is needed
│   ├── index.ts                          # EXTEND: export wip / time-tracking / celebrations
│   └── view-blocks.invariant.test.ts     # EXTEND: WIP no cross-user/cross-workspace leakage invariant
├── forecasting/src/
│   ├── throughput.ts                     # NEW: pure projection — completed tasks per period over a window,
│   │                                     #   timezone-consistent, reopen-safe → ForecastInput.throughputSamples
│   ├── throughput.unit.test.ts           # NEW: per-period counts, empty window, reopen-not-double-counted
│   ├── throughput.invariant.test.ts      # NEW: invariant — reopened-then-recompleted counted once (SC-008)
│   └── index.ts                          # EXTEND: export throughput projection
└── api-client/src/
    ├── client.ts                         # EXTEND: typed createTimeEntry / listTimeEntries (envelope unwrap)
    ├── types.ts                          # EXTEND: TimeEntry DTO + WIP-limit config + throughput series types
    └── client.unit.test.ts              # EXTEND: client coverage

apps/sync-server/src/
├── routes.ts                             # REUSE: TimeEntry via POST /v1/nodes + tracked_for via POST /v1/edges
│                                         #   (no new content route); throughput exposed for epic 048's analytics
│                                         #   route. Add WIP-limit config read/write on the workspace surface.
├── timeentry.integration.test.ts         # NEW: DB-backed create/list/aggregate, workspace scoping, replay
└── timeentry.invariant.test.ts           # NEW: exactly-once on Idempotency-Key replay (SC-003);
                                          #   cross-workspace unreachability (SC-006)

apps/web/src/
├── lib/
│   ├── pomodoro.ts                       # EXTEND: keep the pure reducer; add elapsed-focus accounting for materialize-on-stop
│   ├── focus-session.ts                  # NEW: heartbeat persistence (≤60s) + materialize-to-TimeEntry, single active per user
│   └── focus-session.unit.test.ts        # NEW: heartbeat cadence + auto-stop-prior-on-new
├── components/
│   ├── pomodoro-timer.tsx                # EXTEND: bind start/stop to a focus session against the selected task
│   ├── my-day-view.tsx                   # EXTEND: render WIP warning + completion celebration
│   ├── wip-warning.tsx                   # NEW: thin presentation over view-blocks/wip
│   ├── celebration.tsx                   # NEW: thin, dismissible, coalesced celebration
│   ├── time-log.tsx                      # NEW: per-task TimeEntry list + total + manual-entry form
│   └── my-day-page.unit.test.tsx         # EXTEND: WIP warning + celebration render assertions
└── hooks/
    ├── use-nodes.ts                      # REUSE: TanStack Query source for tasks/TimeEntry nodes
    └── use-time-tracking.ts              # NEW: start/stop/manual-log mutations + per-task totals query

apps/mobile/src/
└── (shared-core reuse)                   # Mobile consumes view-blocks/forecasting/api-client; full RN timer UI
                                          #   may follow the web slice — shared derivation built once (FR-024)

packages/database/                        # NO new migration required: TimeEntry reuses nodes/edges; WIP config is
                                          #   jsonb on workspace/account; idempotency_keys + audit_log already exist
```

**Structure Decision**: Web application + shared-package monorepo. The epic deliberately adds **no new
database table and no new content route** — TimeEntry is modeled as a graph node (Principle I) created over
the existing `POST /v1/nodes` / `POST /v1/edges` unsafe-write surface (Principle VI idempotency already
applies), so the durable-write machinery is reuse, not new infrastructure. All reusable logic (validation,
per-task totals, WIP, throughput, celebration coalescing) is added to existing framework-agnostic packages
(`graph-core`, `view-blocks`, `forecasting`, `api-client`); the web app and the bare-RN shell are thin
presentation over them (Principle X, FR-024). The throughput projection is placed in `forecasting` so it
plugs directly into `ForecastInput.throughputSamples` and is consumed by epic 048's backend analytics route
without re-implementation.

## Complexity Tracking

No constitutional deviations. The plan reuses the existing `nodes`/`edges` tables, the existing
`POST /v1/nodes`/`/v1/edges` routes, the existing `Idempotency-Key` preHandler + `idempotency_keys` table,
the existing `created_by` ownership policy, and existing shared packages — so there is no new project, no new
persistence runtime, and no new write surface to justify.
