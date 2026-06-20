# Implementation Plan: Fine-Grained Authorization — Per-node/edge RBAC & Effective-Permission Preview

**Branch**: `056-finegrained-rbac` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/056-finegrained-rbac/spec.md`

## Summary

Make authorization fine-grained and graph-native. Three slices, in priority order:

1. **Close the `created_by` hole (P1).** `nodes` has no creator column and `PATCH`/`DELETE /v1/nodes/:id`
   (routes.ts:77, :86) call only the coarse `policy.assertCan('node:update'|'node:delete')`, so any member
   edits any node. Add a durable `created_by` column (migration `0004`), plumb it through the node
   repository/domain types/`graph-service`, set it from the resolved Principal at create time, expose it on
   reads, and switch write routes to the ownership-aware `assertCanModifyNode` that already exists at
   policy.ts:49 but is never called.
2. **Grant edges + effective-permission engine (P1/P2).** Permissions ARE edges: a new system edge type
   `granted_access` (subject → target, `level ∈ {read,comment,write,admin}`). Effective permission is
   computed by **inbound traversal** — ownership, role default, direct grants, group grants via membership
   edges, and subtree grants via `part_of`/`child_of` containment — resolving to the **most-permissive**
   level. Enforcement (`canModifyNode`/`canReadNode`) consults this engine; new routes create/revoke grants
   with no-escalation, workspace-isolation, audit, and idempotency guards.
3. **Preview / explain API (P2).** A read-only `GET /v1/nodes/:id/effective-permission` (and a self/other
   guard) returns `{ level, explanation[] }` recomputed from the graph, citing the grant edge, containment
   path, ownership fact, or role rule that produced the level — and provably agrees with enforcement.

The engine is a new framework-agnostic domain package, **`@novaflow/authz`**, that depends only on the
graph ports and the existing `@novaflow/permissions` role lattice; the sync-server wires it into routes.
This honors the locked stack and Art. X (domain free of infrastructure). Group grants (P3) and edge-scoped
grants (P3) extend the same traversal without new storage.

## Technical Context

**Language/Version**: TypeScript (strict), Node.js (current LTS used by the monorepo). ESM workspace
packages.

**Primary Dependencies**: Fastify + `ws` sync-server (`apps/sync-server`); raw `pg` + the hand-written SQL
migration runner (`packages/database`, `migrations.ts` + `migrate.ts`); existing domain packages
`@novaflow/graph-core` (node/edge ports + `GraphService`), `@novaflow/permissions` (role lattice +
`PolicyService`), `@novaflow/audit` (`AuditService.append`), `@novaflow/shared-kernel` (typed errors,
envelope, `uuidv7`, clock). React 19 + Vite + TanStack Query + Zustand (`apps/web`). Bare React Native
(`apps/mobile`). No new third-party runtime deps — the engine is pure TS over the existing graph ports.

**Storage**: PostgreSQL. Reuse `nodes` (extended with `created_by uuid`) and `edges` (grants are ordinary
rows: `type = 'granted_access'`, `level` in `properties`). Append-only `audit_log` records grant
create/revoke. `idempotency_keys` backs exactly-once grant writes. No new tables required for the MVP; a
partial index on grant edges is added for traversal performance.

**Testing**: Vitest projects **unit** / **integration** / **invariants** (`*.unit.test.ts`,
`*.integration.test.ts`, `*.invariant.test.ts`). DB-backed integration/invariant tests skip cleanly when
`TEST_DATABASE_URL` is unset (per constitution). New invariant suites live beside the engine in
`packages/authz/src` and beside the routes in `apps/sync-server/src`.

**Target Platform**: Linux/Node server (sync-server) + browser SPA (web) + iOS/Android (mobile). Engine
package is platform-neutral and reused by all shells through `@novaflow/api-client` types.

**Project Type**: Monorepo (pnpm workspaces + Turborepo): web-service backend + web SPA + mobile app +
shared domain packages.

**Performance Goals**: Effective-permission computation (enforcement and explain) for a target inside a
subtree of up to ~1,000 nodes returns under ~200 ms server-side at p95 (SC-008), bounded by an inbound,
cycle-safe BFS over containment + grant + membership edges using the existing `edges_in_idx`/`edges_out_idx`
adjacency indexes plus a new partial index on `granted_access` edges.

**Constraints**: TS strict; `{ data, meta }` envelope + machine-readable error codes, never a 500 for a
well-formed unauthorized request (Art. IX); every row carries `workspace_id` and traversal never leaves the
workspace (Art. II); `audit_log` is append-only (Art. V); grant writes are idempotent under
`Idempotency-Key` (Art. VI); the server is the sole authority — no decision derived from the client
`x-role` header (Art. III; built on Epic 041's real Principal resolution). No raw SQL outside repositories
(Art. X); domain has no infrastructure dependency.

**Scale/Scope**: Per-workspace graphs in the low thousands of nodes for the SC budget; grant counts per
node small (tens). 5 user stories, 27 functional requirements, 9 success criteria. New package
`@novaflow/authz`; extensions to `graph-core`, `database`, `permissions`, `audit` wiring, sync-server
routes, plus thin web/mobile surfaces for the preview and ownership display.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

This epic is squarely an Art. III feature; the following principles are touched and each is satisfied (or
its deviation justified in Complexity Tracking — none required).

- **I. Graph integrity & invariants — PASS.** Permissions are modeled as edges, not a side table. The
  effective-permission traversal is **cycle-safe** (visited-set BFS) so containment cycles terminate
  (FR-018, Scenario 3.4). Named safety invariant (below) is proven by a dedicated suite.
- **II. Multi-tenancy / workspace isolation — PASS.** Grant edges carry `workspace_id` like every row
  (FR-013); the engine refuses subjects/targets/grantors in another workspace and never traverses outside
  the principal's workspace (FR-018); preview refuses cross-workspace disclosure (FR-025). Repository
  queries are workspace-scoped first, matching `graph-core`'s existing ports.
- **III. Authorization — node/edge RBAC — PASS (this is the epic).** Closes the `created_by` hole: routes
  switch from coarse `assertCan` to ownership-aware `assertCanModifyNode` (FR-003). No privilege
  escalation: a grantor cannot confer a level above their own effective level (FR-012). All decisions are
  server-side from membership + grants, never from the client header (FR-027; depends on Epic 041). A
  lower level cannot perform a higher action; a shared/preview surface never leaks a node the principal
  cannot see.
- **V. Temporal & append-only — PASS.** Grant create/revoke append to `audit_log` (FR-014) via the
  existing `AuditService.append`; the append-only triggers (migration `0002`) are untouched. Revocation is
  a soft-delete of the edge (`edges.deleted`), not a destructive rewrite; in-flight authorized requests are
  not retroactively voided (Edge Cases).
- **VI. Idempotency & exactly-once — PASS.** Grant creation is an unsafe edge write carrying an
  `Idempotency-Key`; the existing `registerIdempotency` plugin + `idempotency_keys` table give exactly one
  edge + one audit entry under retry (FR-014, SC-009).
- **IX. API & error discipline — PASS.** New routes use the `{ data, meta }` envelope, return
  machine-readable codes (`FORBIDDEN`, `VALIDATION_FAILED`, `NOT_FOUND`) via `@novaflow/shared-kernel`
  typed errors mapped by the existing error handler, and never 500 on a well-formed unauthorized request
  (FR-026). `/v1` versioning preserved.
- **X. Clean / hexagonal architecture — PASS.** The engine is a pure domain package (`@novaflow/authz`)
  depending only on graph **ports** + the role lattice — no `pg`, no Fastify. SQL stays in `graph-core`
  repositories; cross-module use goes through ports, not back-edges. Logic is reusable by web and mobile via
  shared types.
- **VII. Sandbox & egress — N/A.** No untrusted/third-party code execution in this epic.
- **IV. CRDT correctness / VIII. Privacy & E2EE — N/A.** No collaborative-content ops and no
  E2EE-feature-matrix interaction; grant metadata is server-side authz state, not E2EE payload.

**Named safety invariant (Art. I trust spine):** *Effective-permission preview and enforcement always
agree; and no grant ever raises a principal's access above the grantor's own effective level or across a
workspace boundary; and the traversal terminates on cyclic containment.* Proven by
`packages/authz/src/effective-permission.invariant.test.ts` and
`apps/sync-server/src/grant-routes.invariant.test.ts`.

**Adversarial review (risky slice):** authorization + idempotency + append-only paths get a focused
red-team pass beyond the invariant suites (privilege escalation, cross-workspace, grantor-downgrade,
backfill-default, revocation timing).

*Re-check after Phase 1:* no new violations introduced; no Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/056-finegrained-rbac/
├── plan.md              # This file
├── research.md          # Phase 0 output (/speckit-plan)
├── data-model.md        # Phase 1 output — created_by column, granted_access edge, level lattice
├── quickstart.md        # Phase 1 output — grant a node, preview, revoke; curl against sync-server
├── contracts/           # Phase 1 output — grant + effective-permission route schemas (request/response/errors)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
packages/authz/                              # NEW package: @novaflow/authz (pure domain engine, Art. X)
├── package.json                             # deps: @novaflow/graph-core (ports/types), @novaflow/permissions, @novaflow/shared-kernel
├── src/
│   ├── index.ts                             # public exports: AuthzService, levels, EffectivePermission, GrantRef
│   ├── levels.ts                            # PermissionLevel ladder read<comment<write<admin; atLeastLevel, maxLevel
│   ├── grant-edge.ts                        # GRANTED_ACCESS_EDGE_TYPE const, grant<->edge mapping (level in properties)
│   ├── effective-permission.ts              # inbound, cycle-safe traversal → { level, explanation[] }
│   ├── authz-service.ts                     # canRead/canModify/canDelete + explain, composing ownership+role+grants
│   ├── levels.unit.test.ts                  # ladder ordering, max/atLeast (UNIT)
│   ├── effective-permission.unit.test.ts    # traversal: direct, subtree, group, conflict-resolution, cycle (UNIT)
│   └── effective-permission.invariant.test.ts  # preview==enforcement; no-escalation; cycle-terminates (INVARIANT)

packages/permissions/src/
├── roles.ts                                 # EXTEND: add 'node:grant' Action (min role member) for grant authority
├── policy.ts                                # USED AS-IS: assertCanModifyNode (already exists, was never called)
└── authz.invariant.test.ts                  # EXTEND: ownership-hole closure assertions

packages/graph-core/src/
├── domain/types.ts                          # EXTEND: GraphNode.createdBy; CreateNodeInput.createdBy
├── domain/ports.ts                          # EXTEND: NodeRepository.create accepts createdBy
├── domain/edge-types.ts                     # EXTEND: add 'granted_access' to SYSTEM_EDGE_TYPES
├── application/graph-service.ts             # EXTEND: createNode threads createdBy; new grant/revoke helpers
├── infrastructure/pg-node-repository.ts     # EXTEND: INSERT/SELECT created_by; NODE_COLUMNS
├── infrastructure/rows.ts                   # EXTEND: NodeRow.created_by, rowToNode mapping
└── application/graph-service.integration.test.ts  # EXTEND: created_by persisted/returned (INTEGRATION)

packages/database/src/
├── migrations.ts                            # NEW migration 0004_node_created_by_and_grants:
│                                            #   ALTER TABLE nodes ADD COLUMN created_by uuid REFERENCES accounts(id);
│                                            #   partial index on edges WHERE type='granted_access' AND deleted IS NULL
└── schema.integration.test.ts              # EXTEND: created_by column + grant index present (INTEGRATION)

apps/sync-server/src/
├── routes.ts                                # EDIT: POST /v1/nodes sets created_by from principal; GET exposes it;
│                                            #       PATCH/DELETE → authz.assertCanModify/Delete (replaces coarse assertCan);
│                                            #       NEW POST /v1/nodes/:id/grants, DELETE .../grants/:grantId,
│                                            #       GET /v1/nodes/:id/grants, GET /v1/nodes/:id/effective-permission
├── grant-routes.invariant.test.ts          # NEW: escalation, cross-workspace, revocation-timing (INVARIANT)
├── routes.integration.test.ts              # EXTEND: ownership-hole closure + grant unlock end-to-end (INTEGRATION)
└── authz.invariant.test.ts                 # EXTEND: non-creator member cannot modify; admin can (INVARIANT)

packages/api-client/src/
├── types.ts                                 # EXTEND: Node.createdBy; PermissionLevel; EffectivePermission; Grant
└── client.ts                                # EXTEND: grantAccess/revokeGrant/listGrants/effectivePermission methods

apps/web/src/
├── components/                              # EXTEND: node detail shows creator + "you can: <level>" affordance,
│                                            #         a Share/Grant control and an effective-permission preview panel
└── store/session.ts                         # USED AS-IS: client levels gate UI affordances only (Art. III)

apps/mobile/src/                             # EXTEND (thin): surface creator + effective level read-only (reuses api-client)
```

**Structure Decision**: The effective-permission engine is a **new pure-domain package**
(`@novaflow/authz`) rather than more methods on `PolicyService`, because it must traverse the graph through
the `graph-core` ports while `@novaflow/permissions` deliberately depends on nothing but `shared-kernel`
(it stays a leaf role-lattice). `AuthzService` composes `PolicyService`'s role/ownership decisions with
grant/subtree/group traversal; the sync-server constructs it in `registerRoutes` alongside the existing
`GraphService`/`PolicyService` and passes the graph ports. Storage extends existing tables (`nodes` gains
`created_by`; grants are `edges` rows of a new system type) via one additive migration — no new tables —
keeping the raw-SQL/append-only/idempotency machinery and the workspace-scoped repository ports unchanged.

## Complexity Tracking

> No constitution violations. No deviations require justification — the design uses the existing tables,
> ports, audit, and idempotency machinery, and the one new package is mandated by Art. X (hexagonal) rather
> than a deviation from it. Table intentionally left empty.
