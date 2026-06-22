# Implementation Plan: Critical-Path & Scheduling Dashboard

**Branch**: `047-critical-path-dashboard` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/047-critical-path-dashboard/spec.md`

## Summary

Wire the already-built, fully-tested CPM engine (`criticalPath` / `fromDependsOn` / `slipImpact`,
`packages/scheduling/src/cpm.ts:36,184,203`) into a real product surface. The engine has no caller
outside its own test today; this epic gives it three: a read-only **schedule** endpoint that computes
the project critical path from the live dependency graph, a per-task **slip-risk** classification
surfaced on that schedule, and an interactive **what-if** endpoint that exposes `slipImpact`. A new
web **Schedule** screen renders the project duration, the ordered critical path, the per-task
earliest/latest start-finish + slack table (critical tasks visually flagged), the slip-risk badges with
an at-risk/critical filter, and the what-if modeler.

Technical approach: the CPM math is **reused, never reimplemented**. A new framework-agnostic
assembler in the existing `packages/scheduling` package (`schedule.ts`) maps graph data onto the
engine's `Task[]` / `Precedence[]` inputs and decorates the engine's output with the slip-risk flag and
the `usedDefaultDuration` marker — it reads task durations from `Task.properties.estimate` (default 0)
and builds precedences from `depends_on` edges via the engine's `fromDependsOn` contract. A read-only
`SchedulingService` in `packages/scheduling` composes that assembler over the existing graph repository
ports (`GraphService.query` for `task` nodes, the epic-040 `GraphService.edgesByType` passthrough over
`EdgeRepository.byType` for `depends_on` edges) — strictly workspace-scoped, no new persistence, no
writes to `nodes` / `edges` / `crdt_ops` / `audit_log`. Two new read-only routes (`GET
/v1/schedule`, `POST /v1/schedule/whatif` — POST verb, pure read, no `Idempotency-Key`) are added to
the existing `apps/sync-server/src/routes.ts`, each behind `requirePrincipal` + `PolicyService` and the
`{ data, meta }` envelope. The cycle case already throws `ValidationFailedError` from the engine
(→ `VALIDATION_FAILED` 422, never a 500) and is surfaced with a `DEPENDENCY_CYCLE` detail. The client
gains typed `schedule()` / `scheduleWhatIf()` methods + DTOs in `packages/api-client`; a shared
`packages/view-blocks` selector turns the schedule into a sortable/filterable view model reused by web
and (selector-level) mobile; the new React screen stays thin presentation behind the existing
`ErrorBoundary` and zero/empty/cycle banners.

## Technical Context

**Language/Version**: TypeScript 5.x, strict mode (`strict`, `noUncheckedIndexedAccess`) across all
workspaces.

**Primary Dependencies**: Fastify + `ws` sync-server (`apps/sync-server`); raw `pg` + hand-written SQL
migration runner (`packages/database`); domain packages `@novaflow/scheduling` (the CPM engine — host
of the new assembler/service), `@novaflow/graph-core` (node/edge repositories + `GraphService`),
`@novaflow/permissions` (`PolicyService`), `@novaflow/shared-kernel` (`envelope`, error taxonomy);
client via `@novaflow/api-client`; shared view logic in `@novaflow/view-blocks`; React 19 + Vite +
TanStack Query + Zustand + react-router-dom (`apps/web`); bare React Native (`apps/mobile`,
selector-level reuse).

**Storage**: PostgreSQL — existing `nodes` and `edges` tables only (jsonb `properties`, `workspace_id`,
soft-delete `deleted`, adjacency/GIN/partial indexes). **No new tables, no DDL, no migration.** The
schedule is a read-time derivation: `task` nodes via `nodes.query`, `depends_on` edges via
`edges.byType`. Nothing is written — the feature performs zero `INSERT`/`UPDATE`/`DELETE` and never
touches `crdt_ops` or `audit_log`.

**Testing**: Vitest projects `unit` (assembler duration-default + slip-risk classification + view
selector), `integration` (DB-backed `GET /v1/schedule` + `POST /v1/schedule/whatif` happy/edge/error
cases against a seeded workspace; skip cleanly when `TEST_DATABASE_URL` is unset), and `invariants`
(cross-workspace isolation, cycle-never-500, no-write/no-mutation on read, slip-risk-matches-slack
correctness).

**Target Platform**: Node server (`apps/sync-server`) on Linux/macOS; web SPA (modern browsers); bare
React Native mobile (shared schedule model + selector in this epic; a polished mobile screen may follow).

**Project Type**: Monorepo (pnpm workspaces + Turborepo) — backend service + shared domain packages +
web/mobile shells.

**Performance Goals**: Schedule compute (server, excluding network) under 1 second for a project of up
to 1,000 `task` nodes and 5,000 `depends_on` edges (SC-003). The engine is O(V+E) (Kahn topological
sort + forward/backward pass); the route's cost is two workspace-scoped indexed reads plus that linear
pass. What-if runs the engine twice (baseline + adjusted), still linear.

**Constraints**: Read-only and deterministic — identical graph + durations yield an identical schedule
(SC-001), and neither endpoint mutates graph, CRDT, or audit state (FR-015, SC-007). Every read is
`workspace_id`-scoped at the repository boundary; no node or edge from another workspace contributes
(FR-007, SC-005). Bad input (cycle, unknown what-if task id, negative duration) returns a
machine-readable code, never a 500 (FR-006/FR-010, SC-004). The CPM math reuses the existing engine
verbatim (FR-014).

**Scale/Scope**: Zero new node types, zero new edge types (reuses system `task` node type and
`depends_on` edge type). One new assembler + one read-only service in `packages/scheduling`; 2 new
read-only routes on the existing `routes.ts`; 2 new client methods + DTOs; 1 shared view selector; 1 new
web screen (+ nav entry, route, hook). Depends on epic 040 for `GET /v1/edges` /
`GraphService.edgesByType`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | Status | How this epic honors it |
|---|-----------|--------|--------------------------|
| I | Graph integrity & invariants (NON-NEGOTIABLE) | **PASS** | The schedule is a pure derivation over existing `task` nodes and `depends_on` edges — a task contributes to the critical path via its edges, never by duplication. **Cycles are detected, not stored**: the engine's Kahn topological sort throws `ValidationFailedError` when `topo.length !== task count` (`cpm.ts:99`), surfaced as a `DEPENDENCY_CYCLE`; this epic stores nothing, so it cannot introduce a stored cycle. Named invariant test: **CYCLE-NEVER-500** (a `depends_on` cycle, incl. self-dependency, yields a typed cycle error, 0 × 500 — SC-004) and **SLIP-RISK-MATCHES-SLACK** (every zero-slack task is `critical`, every above-threshold task `safe` against the engine's slack — SC-006). |
| II | Multi-tenancy — workspace isolation (NON-NEGOTIABLE) | **PASS** | The service reads tasks via `nodes.query(workspaceId, {type:'task'})` and edges via `edges.byType(workspaceId, 'depends_on')` — `workspace_id = $1` is the first predicate of both repository queries, and the engine already ignores precedences referencing unknown ids, so a stray cross-workspace edge id cannot pull in a foreign node. Named invariant test: **SCHEDULE-TENANT-ISOLATION** seeds a parallel workspace with tasks/edges and asserts the schedule for W reads 0 foreign nodes/edges (FR-007, SC-005). Client mirror: the schedule query key is workspace-scoped so a workspace switch purges cached schedule data (WORKSPACE-PURGE, FR-016). |
| III | Authorization — node/edge RBAC (NON-NEGOTIABLE) | **PASS** | Both routes go through `requirePrincipal` then `policy.assertCan(policyPrincipal(p), 'node:read')` — the server is the sole authority; a caller whose membership role lacks read access is denied with a `FORBIDDEN` envelope before any graph read (FR-008, US1 AS-5). Client-side role only drives UI affordances (hiding/disabling the screen). No new auth mechanism is introduced (per spec assumption); the dev header stand-in stays behind `requirePrincipal`. |
| IV | CRDT correctness | **PASS (N/A writes)** | This epic is read-only and adds no collaborative content. It introduces no Yjs ops; task/edge edits keep riding the existing CRDT op endpoints unchanged. The what-if duration is applied **in memory only** (`slipImpact` maps `tasks` to an adjusted copy, `cpm.ts:210`) and never becomes an op. |
| V | Temporal & append-only (NON-NEGOTIABLE) | **PASS** | The schedule and what-if are read-time computations; neither writes `crdt_ops` or `audit_log`, and the what-if explicitly does **not** persist the modeled duration (FR-009, US3 AS-3). Append-only triggers are untouched. Named invariant test: **WHATIF-NO-WRITE** asserts a what-if leaves the task's stored duration, op count, and audit count unchanged (SC-007). |
| VI | Idempotency & exactly-once | **PASS (N/A)** | Both endpoints are safe reads. `GET /v1/schedule` is a GET. `POST /v1/schedule/whatif` uses POST only to carry a body, but is a pure read with no side effect, so it requires **no** `Idempotency-Key` (the client's POST idempotency path is for unsafe writes; what-if is exempt as a read). No connector sync / webhook / payment is added. |
| VII | Sandbox & egress safety | **PASS (N/A)** | No third-party/untrusted code, no network egress, no workflow execution. The CPM engine is first-party, pure, in-process, and bounded (O(V+E) over a workspace-scoped result set); the SC-003 latency budget bounds its footprint, and a project exceeding scale returns within budget or a clear error rather than silently truncating. |
| VIII | Privacy & E2EE | **PASS** | The schedule derives only from the same `task`/`depends_on` subgraph a direct read already exposes and respects RBAC + workspace scope; it surfaces no new personal-data field and remains reconcilable with the append-only audit (it writes nothing to it). |
| IX | API & error discipline (NON-NEGOTIABLE) | **PASS** | Both routes return the `{ data, meta }` envelope via the existing `envelope()` helper under `/v1`. Bad input is **never a 500**: a dependency cycle → `VALIDATION_FAILED` (422) with a `DEPENDENCY_CYCLE` detail (engine already throws `ValidationFailedError`, mapped by the existing error handler); a what-if referencing an unknown task id or a negative duration → `VALIDATION_FAILED` / `NOT_FOUND` (FR-006/FR-010). The client unwraps `.data` and maps `{ error: { code } }` to typed `ApiError`s; the UI renders zero/cycle/error **banners**, never a blank screen (FR-013, SC-008). Named invariant test reuses **CYCLE-NEVER-500**. |
| X | Clean / hexagonal architecture | **PASS** | All logic lives in framework-agnostic packages: the assembler + read-only `SchedulingService` in `@novaflow/scheduling` (no Fastify/React import), the schedule DTO + fetch in `@novaflow/api-client`, the view model in `@novaflow/view-blocks` — all reused by web and mobile; React components stay thin presentation. Cross-module access goes through existing repository ports (`NodeRepository`/`EdgeRepository`) and the `GraphService` passthrough, never a back-edge. The CPM math is reused, not duplicated (FR-014). Strict TS + Fastify JSON-schema boundary validation on the what-if body. |

**Result**: No violations. Complexity Tracking is not required.

## Project Structure

### Documentation (this feature)

```text
specs/047-critical-path-dashboard/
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
packages/scheduling/src/                        # EXTEND — host the engine wiring (US1/US2/US3)
├── cpm.ts                                       #   REUSE UNCHANGED — criticalPath:36, fromDependsOn:184, slipImpact:203 (do NOT reimplement)
├── schedule.ts                                  #   NEW — assembler + classification (pure, framework-agnostic):
│                                                #     • taskFromNode(): read duration from properties.estimate, default 0, flag usedDefaultDuration (FR-003)
│                                                #     • buildSchedule(tasks, dependsOnEdges, {atRiskThreshold=1}): call fromDependsOn + criticalPath,
│                                                #       decorate each task with slip-risk flag critical|at-risk|safe from slack (FR-004/FR-005)
│                                                #     • runWhatIf(tasks, edges, taskId, candidateDuration): validate + call slipImpact (FR-009/FR-010)
├── scheduling-service.ts                        #   NEW — read-only SchedulingService(deps:{graph}):
│                                                #     • schedule(workspaceId, scope?): graph.query(ws,{type:'task'}) + graph.edgesByType(ws,'depends_on') → buildSchedule
│                                                #     • whatIf(workspaceId, {taskId, duration}): same reads → runWhatIf; NO writes (Art. V/VI)
├── index.ts                                     #   EXTEND — export buildSchedule, taskFromNode, runWhatIf, SchedulingService + DTO types
├── schedule.unit.test.ts                        #   NEW unit: duration default(0) + usedDefault marker; slip-risk thresholds (critical/at-risk/safe); empty/zero-duration
├── slip-risk.invariant.test.ts                  #   NEW invariant: SLIP-RISK-MATCHES-SLACK — flags exactly match engine slack vs threshold, 0 misclassifications (SC-006)
└── package.json                                 #   EXTEND — add @novaflow/graph-core (for ports/types) to dependencies

packages/graph-core/src/                         # CONSUMED (epic 040) — no change here beyond what 040 adds
├── application/graph-service.ts                  #   USES GraphService.query + GraphService.edgesByType (the 040 passthrough over EdgeRepository.byType)
└── domain/edge-types.ts                          #   USES existing 'depends_on'; domain/node-types.ts USES existing 'task' + estimate property

apps/sync-server/src/
├── routes.ts                                     # EXTEND — construct SchedulingService(graph); add two read-only routes:
│                                                #     GET  /v1/schedule           → requirePrincipal + assertCan('node:read') → svc.schedule(ws, scope?) → envelope
│                                                #     POST /v1/schedule/whatif    → requirePrincipal + assertCan('node:read') + JSON-schema body{taskId,duration>=0} → svc.whatIf → envelope
├── routes.integration.test.ts                   #   EXTEND — DB-backed: A→B→C+A→D→C schedule (dur 6, critical [A,B,C], D positive slack);
│                                                #     empty project → duration 0/empty path; what-if B@6d → baseline 6/new 9/moved true; bad-duration → VALIDATION_FAILED
├── scheduling-tenant.invariant.test.ts          #   NEW invariant: SCHEDULE-TENANT-ISOLATION — schedule for W reads 0 nodes/edges from W2 (SC-005)
├── scheduling-readonly.invariant.test.ts        #   NEW invariant: WHATIF-NO-WRITE — what-if leaves stored duration/op-count/audit-count unchanged (SC-007)
└── api-error.invariant.test.ts                  #   EXTEND (or NEW) invariant: CYCLE-NEVER-500 — depends_on cycle (& self-dep) → VALIDATION_FAILED/DEPENDENCY_CYCLE, 0×500 (SC-004)

packages/api-client/src/
├── types.ts                                      # EXTEND — add ScheduleResult, ScheduledTask (es/ef/ls/lf/slack/slipRisk/usedDefaultDuration),
│                                                #     SlipRisk='safe'|'at-risk'|'critical', WhatIfInput, WhatIfResult DTOs (mirror server wire shape)
├── client.ts                                     # EXTEND — schedule(scope?): GET /v1/schedule; scheduleWhatIf(input): POST /v1/schedule/whatif (read, no idempotency key)
├── index.ts                                      #   EXTEND — re-export the new DTO types
└── client.unit.test.ts                          #   EXTEND — unwraps .data, maps error code to ApiError for both methods

packages/view-blocks/src/                         # NEW shared view model (web + mobile, hexagonal)
├── schedule.ts                                   #   buildScheduleView(ScheduleResult, {filter?:'all'|'risky', sort?}): rows + criticalPath + duration view model;
│                                                #     filter to at-risk+critical (FR-012); critical/zero-state flags for presentation (FR-013)
├── schedule.unit.test.ts                         #   NEW unit: filter risky-only, critical-first ordering, empty/zero-duration view state
└── index.ts                                      #   EXTEND — export buildScheduleView + view types

apps/web/src/
├── components/schedule-view.tsx                  # NEW thin React screen: project duration, ordered critical path, per-task ES/LS/EF/LF/slack table
│                                                #     with critical tasks flagged, slip-risk badges + risky-only filter, what-if modeler (FR-011/FR-012),
│                                                #     empty/zero/cycle/error banners inside ErrorBoundary (FR-013)
├── components/schedule-view.unit.test.tsx        #   NEW unit: renders critical flag + slip-risk badge; filter toggles; zero-state + cycle banner
├── components/app-shell.tsx                      # EXTEND — add ['/schedule','Schedule'] to NAV + <Route path="/schedule" element={<ScheduleView/>}/>
└── hooks/use-schedule.ts                         # NEW TanStack Query hook: workspace-scoped queryKey (WORKSPACE-PURGE, FR-016), calls client.schedule()

apps/mobile/src/selectors/                        # EXTEND — reuse @novaflow/view-blocks buildScheduleView for a mobile schedule selector (shared core, Art. X)
```

**Structure Decision**: Monorepo, hexagonal. The engine wiring is an **in-place extension of the
existing `packages/scheduling`** package — the new assembler (`schedule.ts`) and read-only
`SchedulingService` (`scheduling-service.ts`) live beside the untouched `cpm.ts`, so the CPM math is
**reused verbatim** and the change is localized to the package that already owns the math. The service
composes over the existing `graph-core` repository ports / `GraphService` (using the epic-040
`edgesByType` passthrough), so no new persistence logic is introduced and workspace scoping + soft-delete
exclusion are inherited from the repositories. The two server endpoints are read-only additions to the
existing `routes.ts`, going through the same `requirePrincipal` / `PolicyService` / `envelope` path as
every other route. Client logic (DTOs + fetch) lands in `@novaflow/api-client` and the schedule view
model in `@novaflow/view-blocks`, both reused by web and mobile, keeping the new React `schedule-view`
screen thin presentation. Zero new tables, node types, or edge types.

## Complexity Tracking

> No constitution violations — this section is intentionally empty.
