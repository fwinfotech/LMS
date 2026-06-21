# Implementation Plan: Multi-hop NovaQL & Graph Analytics Rollups

**Branch**: `046-multihop-novaql-rollups` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/046-multihop-novaql-rollups/spec.md`

## Summary

Extend the closed NovaQL surface from single-hop to **recursive, reverse, traverse-then-aggregate**
traversal, then wire the three consumers that reduce to it: derived Goal/OKR roll-up, the
workload/capacity board, and Sprints-as-nodes with auto burndown + a deterministic Monte-Carlo
"P85 finish K of N" forecast.

Technical approach: the primitive lands inside the existing `packages/novaql` package (AST + parser +
executor extensions); recursion runs as a single recursive-CTE traversal in Postgres so cycle-safety,
de-duplication, workspace scoping, soft-delete exclusion, and the depth/visited-node cost guard are all
enforced in one indexed query (the in-app per-hop loop in `executor.ts:traverse` is replaced). The three
consumers are thin read-only application services that compose the primitive: Goal roll-up and the
workload board are pure NovaQL traverse-then-aggregate; Sprint summary/burndown is membership traversal
+ aggregation, and the forecast narrates the already-built, deterministic `packages/forecasting`
`monteCarloCompletion` rather than inventing schedule math. A new `Sprint` node type is registered
(additive, no schema migration). All outputs flow over the existing `{ data, meta }` envelope through
new read-only routes on `apps/sync-server`, consumed by new web (and selector-level mobile) surfaces.

## Technical Context

**Language/Version**: TypeScript 5.x, strict mode (`strict`, `noUncheckedIndexedAccess`) across all
workspaces.

**Primary Dependencies**: Fastify + `ws` (`apps/sync-server`); raw `pg` + hand-written SQL migration
runner (`packages/database`); domain packages `@novaflow/novaql`, `@novaflow/graph-core`,
`@novaflow/forecasting`, `@novaflow/temporal`, `@novaflow/permissions`, `@novaflow/shared-kernel`;
client via `@novaflow/api-client`; React 19 + Vite + TanStack Query + Zustand (`apps/web`); bare React
Native (`apps/mobile`).

**Storage**: PostgreSQL — existing `nodes` and `edges` tables (jsonb `properties`, `workspace_id`,
soft-delete `deleted`, adjacency/GIN/partial indexes); recursion uses a recursive CTE over `edges`.
No new tables; roll-ups are read-time (no materialized cache in v1). Burndown reads the append-only
op/temporal record via `@novaflow/temporal` over `crdt_ops`. A `Sprint` node type is registered in the
node-type registry (no DDL).

**Testing**: Vitest projects `unit` (parser/AST, roll-up math, forecast narration, view selectors),
`integration` (DB-backed `POST /v1/query` + new read routes, skip cleanly when `TEST_DATABASE_URL` is
unset), and `invariants` (cycle-termination, cross-workspace isolation, no-500-on-bad-input,
determinism, P85 ≥ P50).

**Target Platform**: Node server (`apps/sync-server`) on Linux/macOS; web SPA (modern browsers); bare
React Native mobile (selectors/data layer in this epic).

**Project Type**: Monorepo (pnpm workspaces + Turborepo) — backend service + shared domain packages +
web/mobile shells.

**Performance Goals**: Multi-hop query p95 < 250 ms on a seeded workspace within the default cost guard
(depth ≤ 32 hops, visited-node cap); a single recursive CTE per query (no N+1 per-hop round trips, which
the current `executor.ts` per-node loop incurs).

**Constraints**: Bounded traversal (default max depth 32, plus a visited-node cap) — exceeding it returns
a typed limit error, never a hang or unbounded scan. Field names and values stay parameter-bound (never
string-interpolated) so the recursion extension preserves NovaQL's injection-safety. Roll-ups are
read-only and never overwrite stored history (append-only preserved). Every hop is `workspace_id`-scoped.

**Scale/Scope**: One new node type (`Sprint`); zero new edge types (existing `part_of`, `child_of`,
`assigned_to`, `depends_on` walked recursively/in reverse). NovaQL AST gains direction + recursion +
depth on `Traversal` and post-traversal `Aggregate`. ~3 new read-only routes; ~3 web surfaces (goal
progress, capacity board, sprint dashboard) + mobile selectors.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | Status | How this epic honors it |
|---|-----------|--------|--------------------------|
| I | Graph integrity & invariants (NON-NEGOTIABLE) | **PASS** | Roll-ups are pure node/edge traversals — a node lives in many roll-ups via edges, never duplicated. Cycles in `part_of`/`child_of`/`depends_on` are **detected and terminated** (recursive-CTE `UNION` + visited set), not stored. Named invariant tests: cycle-termination, diamond-fan-in counted-once. |
| II | Multi-tenancy — workspace isolation (NON-NEGOTIABLE) | **PASS** | The recursive CTE pins `workspace_id = $1` on the seed **and** every recursive join over `edges`/`nodes`; isolation holds across every hop, not just the first. Invariant test seeds a cross-workspace edge and asserts 0 foreign nodes reached/aggregated (SC-005). |
| III | Authorization — node/edge RBAC (NON-NEGOTIABLE) | **PASS** | New read routes go through `requirePrincipal` + the existing `PolicyService` query authorization path (FR-030); a roll-up never reveals nodes the principal could not read directly. Server stays sole authority; client surfaces are presentation only. No new auth mechanism is introduced (per spec assumption). |
| IV | CRDT correctness | **PASS (N/A writes)** | This epic adds **read-only** derived computations and one additive node-type registration. It introduces no new collaborative ops; Sprint/Task/Goal edits keep riding the existing CRDT op endpoints unchanged. |
| V | Temporal & append-only (NON-NEGOTIABLE) | **PASS** | Derived progress, workload sums, and sprint burndown are **read-time computations** (FR-031); nothing overwrites the stored `Goal.progress` or any node. Burndown is derived by reading the append-only `crdt_ops`/temporal history via `@novaflow/temporal`; no UPDATE/DELETE of history. |
| VI | Idempotency & exactly-once | **PASS (N/A)** | All new surfaces are safe reads (`POST /v1/query` is a read despite the verb; new roll-up routes are GET). No unsafe write, connector sync, or webhook is added, so no `Idempotency-Key` is required. |
| VII | Sandbox & egress safety | **PASS (N/A)** | No third-party/untrusted code, no network egress, no workflow execution is added. NovaQL stays a closed, parsed, parameter-bound grammar executed in-process against the DB; the cost guard (FR-009) bounds its CPU/scan footprint. |
| VIII | Privacy & E2EE | **PASS** | Roll-ups operate over the same bounded workspace subgraph as existing queries and respect RBAC; they expose no new personal-data surface beyond what a direct read already would, and remain reconcilable with the audit. |
| IX | API & error discipline (NON-NEGOTIABLE) | **PASS** | Multi-hop served on `POST /v1/query` keeping the `{ data, meta }` envelope (FR-010). Malformed queries (negative/zero depth, unknown edge type, sum over non-numeric, syntax) return machine-readable codes with parser line/col and **never a 500** (FR-008, via existing `ParseError`/`ValidationFailedError` → error mapper). New routes use the same `envelope()` helper. Invariant test: a corpus of bad inputs yields typed codes, 0 × 500 (SC-004). |
| X | Clean / hexagonal architecture | **PASS** | All logic lives in framework-agnostic domain packages (`novaql`, `graph-core`, `forecasting`, a roll-up service) consumed by both web and mobile via `@novaflow/api-client`; React/RN components stay thin. Cross-module use goes through the existing repository ports (`PgEdgeRepository`/`PgNodeRepository`) and registries (`NodeTypeRegistry`), no back-edges. Strict TS + boundary validation. |

**Result**: No violations. Complexity Tracking is not required.

## Project Structure

### Documentation (this feature)

```text
specs/046-multihop-novaql-rollups/
├── plan.md              # This file (/speckit-plan command output)
├── spec.md              # Feature specification (already written)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
packages/novaql/src/                         # EXTEND — the enabling primitive (US1)
├── ast.ts                                    #   extend Traversal: + direction 'out'|'in', recursive: bool, depth?: number
├── lexer.ts / token.ts                       #   add tokens for reverse '<-' / recursion '*' / depth(n) per chosen syntax
├── parser.ts                                 #   parse recursive/reverse traversal + depth bound; ParseError(line,col) on bad input
├── planner.ts                                #   emit recursive-CTE SQL (workspace-pinned, cycle-safe, depth/visited cap, soft-delete) + post-traversal aggregate
├── executor.ts                               #   replace per-hop in-app loop with single planned CTE; keep nodes|aggregate result shapes
├── cost-guard.ts                             #   NEW — default max depth (32) + visited-node cap + typed limit error
├── ast.unit.test.ts / parser.unit.test.ts    #   NEW/EXTEND unit tests
├── traversal-cycle.invariant.test.ts         #   NEW invariant: cycles terminate, each node once (FR-004, SC-003)
└── traversal-tenant.invariant.test.ts        #   NEW invariant: no cross-workspace reach (FR-006, SC-005)

packages/graph-core/src/domain/
└── node-types.ts                             # EXTEND — register Sprint type {name, start, end}; keep Goal.progress as legacy/derived

packages/rollups/                             # NEW package @novaflow/rollups — consumer services (US2/US3/US4)
├── src/goal-progress.ts                      #   derived Goal roll-up via novaql recursive part_of/child_of + leaf-completion fraction + contributing ids (FR-012..017)
├── src/workload-board.ts                     #   reverse assigned_to → sum estimate group by person/team (FR-018..022)
├── src/sprint.ts                             #   sprint summary + burndown (temporal) + monteCarloCompletion narration "finish K of N" (FR-023..029)
├── src/index.ts
├── src/goal-progress.unit.test.ts            #   roll-up fraction math, no-children default, explainability
├── src/workload-board.unit.test.ts           #   summed estimate + item count, missing-estimate rule
├── src/sprint.unit.test.ts                   #   summary counts + forecast narration
├── src/rollup-cycle.invariant.test.ts        #   NEW invariant: goal cycle terminates, leaf counted once (FR-017)
└── src/sprint-forecast.invariant.test.ts     #   NEW invariant: P85 ≥ P50 and deterministic for fixed seed (FR-026/027, SC-008)

apps/sync-server/src/
├── routes.ts                                 # EXTEND — add read routes: GET /v1/goals/:id/progress, GET /v1/workload, GET /v1/sprints/:id (summary|burndown|forecast); all via requirePrincipal + policy + envelope()
├── routes.integration.test.ts               #   EXTEND — multi-hop query + roll-up route happy/edge/error cases
└── api-error.invariant.test.ts              #   NEW/EXTEND invariant: malformed multi-hop never 500, typed code + line/col (FR-008, SC-004)

packages/api-client/src/
├── client.ts                                 # EXTEND — typed methods: goalProgress(id), workload(scope?), sprint(id)
└── types.ts                                  #   add GoalProgress, WorkloadRow, SprintSummary/Burndown/Forecast DTOs

packages/view-blocks/src/                     # NEW view selectors (shared web+mobile, hexagonal)
├── capacity.ts                               #   workload board rows → sortable view model
├── goal-progress.ts                          #   progress bar + contributing-nodes view model
└── burndown.ts                               #   burndown series + forecast badge view model

apps/web/src/components/                      # NEW thin React surfaces consuming the read APIs
├── capacity-board.tsx                        #   workload/capacity board (US3)
├── goal-progress.tsx                         #   derived progress bar with explainability (US2)
├── sprint-dashboard.tsx                      #   burndown chart + "P85 finish K of N" badge (US4)
└── *.unit.test.tsx                           #   component unit tests

apps/mobile/src/selectors/                    # EXTEND — reuse view-blocks selectors for mobile read surfaces
```

**Structure Decision**: Monorepo, hexagonal. The **primitive** is an in-place extension of the existing
`packages/novaql` (AST/parser/planner/executor) so the closed grammar and `{ data, meta }`/result-shape
contract are preserved and the change is localized. The **three consumers** live in a new
framework-agnostic `@novaflow/rollups` package (domain logic + invariants), composed over `novaql`,
`graph-core` repositories, `temporal`, and the already-built `forecasting` engine — keeping React/RN
components thin and reusable across web and mobile via `view-blocks` selectors and `api-client`. The
`Sprint` node type is an additive registry entry in `graph-core` (no DDL). New server endpoints are
read-only additions to the existing `routes.ts`, going through the same principal/policy/envelope path.

## Complexity Tracking

> No constitution violations — this section is intentionally empty.
