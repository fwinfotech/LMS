# Implementation Plan: Graph Edge API & Dependency Visualization

**Branch**: `040-graph-edge-api` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/040-graph-edge-api/spec.md`

## Summary

Make the edge half of the graph reachable and visible — the gap analysis §6 steps 1–2 "make the graph
visible" unlock. Three independently shippable slices over already-built foundations:

1. **Read edges over HTTP (P1)** — add `GET /v1/edges?type=` backed by a thin `GraphService.edgesByType`
   passthrough over the existing `EdgeRepository.byType` (no new persistence). The route validates the
   required `type` filter (4xx, never 500), enforces workspace isolation, excludes soft-deleted edges, and
   requires an authenticated principal carrying the (newly added) `edge:read` ability.
2. **Create edges from the web UI (P1)** — wire a human link/relate affordance in the node inspector to the
   already-existing `client.createEdge` path (offline-queue + idempotency-keyed exactly-once replay). No
   new write endpoint: it reuses `POST /v1/edges` (`routes.ts:99`). On success the UI refetches without a
   full reload; the affordance is hidden/disabled when the displayed role lacks `edge:create`; errors
   render a banner.
3. **Navigable impact (P2)** — the impact endpoint already returns full `upstream`/`downstream` id arrays
   and `cycles`; the inspector renders only `.length` (`node-inspector.tsx:114`). Render those ids as
   clickable items that re-target the inspector hop by hop, distinguish cycle members, show an empty state,
   and surface a not-found state when a clicked node is gone — all with zero backend change.

**Technical approach**: extend three existing packages/apps, create no new package. Backend changes are
confined to `packages/graph-core` (one service method + the `edge:read` ability in `packages/permissions`)
and `apps/sync-server` (one route). Frontend changes are confined to `apps/web` (one link affordance +
inspector rework) plus the existing `useImpact`/`useSession` plumbing; `packages/api-client.createEdge`
already exists and is reused unchanged. The named safety invariant — **edge reads never cross workspace
boundaries** — is proven by a new invariant test that seeds two workspaces and asserts zero leakage.

## Technical Context

**Language/Version**: TypeScript (strict) on Node (sync-server) and browser (web), per the locked stack.

**Primary Dependencies**: Fastify + `ws` (sync-server); `@novaflow/graph-core` (GraphService, EdgeRepository
port, PgEdgeRepository, computeImpact/impact, edge-types); `@novaflow/permissions` (PolicyService, roles/
ability matrix); `@novaflow/shared-kernel` (`envelope`, `ValidationFailedError` → `VALIDATION_FAILED`/422,
`NotFoundError`, `ForbiddenError`/`UnauthorizedError`); `@novaflow/api-client` (NovaFlowClient.createEdge,
SyncEngine.createEdge, OfflineQueue — reused unchanged); React 19 + Vite + TanStack Query + Zustand (web).

**Storage**: PostgreSQL via raw `pg`. Reads the existing `edges` table (`workspace_id`, `from_id`, `to_id`,
`type`, `properties` jsonb, `deleted` soft-delete) through `PgEdgeRepository.byType`
(`pg-edge-repository.ts:52`). **No migration, no schema change, no new persistence logic** in this epic.

**Testing**: Vitest projects — `unit` (GraphService.edgesByType passthrough; web inspector/affordance
components and the impact-traversal/cycle/empty/not-found logic), `integration` (the `GET /v1/edges` route
end-to-end against `TEST_DATABASE_URL`, skipping cleanly when unset), `invariants` (the named
workspace-isolation invariant for edge-by-type reads; authz gate for `edge:read`/`edge:create`).

**Target Platform**: Linux/Node sync-server; modern-browser web SPA (Vite). Mobile (React Native) is
explicitly out of scope for v1 (spec Assumptions).

**Project Type**: Web application — Fastify API service (`apps/sync-server`) + React SPA (`apps/web`) over
shared domain/client packages (`packages/*`).

**Performance Goals**: Edge-by-type read is a single indexed `SELECT ... WHERE workspace_id=$1 AND type=$2
AND deleted IS NULL` — no per-epic perf target beyond not regressing existing route latency. Large-fan-out
impact (hundreds of ids) must render navigably without freezing the inspector (spec Edge Cases / SC-004).

**Constraints**: `{ data, meta }` envelope on every response; machine-readable error codes; `/v1`
versioning; never a 500 for bad input (missing/empty `type` → typed 4xx); server is the sole authority
(client role drives affordances only); offline edge create replays to exactly one server effect; no UI
surface blank-screens on error (banner/boundary/empty-state).

**Scale/Scope**: Small backend surface (1 route, 1 service method, 1 ability entry); the bulk of effort is
the web link affordance + navigable-impact rework. No new package, no migration.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. Edges remain the only relationship model;
  this epic reads/creates edges, it does not denormalize. The named safety invariant guarding the feature
  is **edge reads never cross workspace boundaries** (a new invariants-project test). Cycles are *detected,
  not stored*: navigable impact reuses `computeImpact`'s existing Tarjan `cycles` output and the inspector
  must mark cycle members and not loop infinitely on traversal (FR-015).
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. `edgesByType` and the route pass the
  caller's `workspaceId` (from the resolved principal, never inferred) straight into
  `EdgeRepository.byType`, whose SQL already filters `workspace_id = $1`. Acceptance scenario US1-2 and the
  named invariant test assert zero cross-workspace leakage. The web client purges cache on workspace switch
  (existing behavior); edge queries are keyed by workspace id like the existing node/impact queries.
- **III. Authorization — node/edge RBAC (NON-NEGOTIABLE)** — PASS. The read route requires an authenticated
  principal (`requirePrincipal`) and asserts a role-gated ability via `PolicyService.assertCan`. We add a
  new `edge:read` action to the ability matrix (`roles.ts`) at `min: guest` (mirrors `node:read`, since
  reading the graph is the lowest read tier); create continues to gate on the existing `edge:create`
  (`min: member`). The server is the sole authority; the web affordance is hidden/disabled purely from the
  client-held role (FR-011) and the server still rejects unauthorized creates (US2-2). Per-node ownership
  on edge create (`created_by`) is explicitly out of scope (spec Assumptions) and tracked separately.
- **VI. Idempotency & exactly-once** — PASS. Edge creation from the UI flows through the existing
  `SyncEngine.createEdge` → `OfflineQueue` (`offline-queue.ts:148-149`) → `client.createEdge(input, {
  idempotencyKey: m.key })`, which sends the natural key as `Idempotency-Key`. Offline confirm replays to
  exactly one server effect (US2-3, SC-005). No new write path is introduced, so no new idempotency surface
  to design.
- **IX. API & error discipline** — PASS. `GET /v1/edges` returns the `{ data, meta }` envelope via
  `envelope(...)`; a missing/empty/blank `type` raises `ValidationFailedError` →
  `VALIDATION_FAILED`/422 (Fastify querystring schema with `required: ['type']` + a `minLength`/trim guard),
  never a 500 (FR-002, SC-003). The route is `/v1`-versioned. The web client already unwraps `.data` and
  maps `{ error: { code } }` to typed `ApiError`; the inspector renders an `ErrorBanner` (existing
  component) on rejected reads/creates and explicit empty/not-found states (FR-012, FR-016, FR-017, SC-006).
- **X. Clean / hexagonal architecture** — PASS. The new capability is a thin application-service method
  (`GraphService.edgesByType`) over the existing `EdgeRepository` port — domain has no infrastructure
  dependency; the route is thin presentation calling the service. New client logic is not duplicated per
  platform: the reused edge-create path lives in `packages/api-client`; React components stay thin
  presentation. Strict TS + Fastify boundary schema validation on the route querystring.

Not touched by this epic (no gate impact): IV CRDT correctness, V Temporal/append-only, VII Sandbox &
egress, VIII Privacy & E2EE — this epic adds no collaborative ops, no audit/history mutation, no untrusted
code, and no E2EE-sensitive data path.

## Project Structure

### Documentation (this feature)

```text
specs/040-graph-edge-api/
├── spec.md              # Feature spec (already authored)
├── plan.md              # This file (/speckit.plan output)
└── tasks.md             # /speckit.tasks output (NOT created here)
```

(No research.md / data-model.md / contracts/ needed: no open research question, no schema change, and the
edge/impact contracts already exist in the codebase and the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths

```text
packages/graph-core/src/
├── application/
│   ├── graph-service.ts                         # EXTEND: add async edgesByType(workspaceId, type)
│   │                                            #   thin passthrough → edges.byType (validates type)
│   └── graph-service.integration.test.ts        # EXTEND: edgesByType returns by-type, excludes deleted
├── domain/
│   ├── ports.ts                                 # REUSE: EdgeRepository.byType (line 28) — no change
│   └── edge-types.ts                            # REUSE: SYSTEM_EDGE_TYPES feed the UI type picker
├── infrastructure/
│   └── pg-edge-repository.ts                    # REUSE: PgEdgeRepository.byType (line 52) — no change
└── tenant-isolation.invariant.test.ts          # EXTEND or add sibling: edge-by-type cross-workspace
                                                 #   leakage invariant (the NAMED safety invariant)

packages/permissions/src/
├── roles.ts                                     # EXTEND: add 'edge:read' to Action + MIN_ROLE (guest)
└── authz.invariant.test.ts                      # EXTEND: edge:read gate (guest allowed, below-floor denied)

apps/sync-server/src/
├── routes.ts                                    # EXTEND: GET /v1/edges?type= → assertCan('edge:read')
│                                                #   → graph.edgesByType(p.workspaceId, type) → envelope
├── routes.integration.test.ts                   # EXTEND: 200 by-type, empty 200, missing/blank type 4xx
└── api-tenant-scope.invariant.test.ts           # EXTEND: GET /v1/edges does not leak workspace B's edges

packages/api-client/src/
├── client.ts                                    # REUSE: NovaFlowClient.createEdge (line 133) — no change
├── sync-engine.ts                               # REUSE: SyncEngine.createEdge (line 76) — no change
└── offline-queue.ts                             # REUSE: createEdge replay w/ idempotencyKey (line 148)

apps/web/src/
├── components/
│   ├── node-inspector.tsx                       # EDIT: render impact upstream/downstream/cycles as
│   │                                            #   clickable items (replace .length at line 114);
│   │                                            #   re-target inspector on click; empty + not-found states
│   ├── link-edge.tsx                            # NEW: link/relate affordance (target id + edge-type
│   │                                            #   select), inline validation, calls useCreateEdge
│   └── status.tsx                               # REUSE: ErrorBanner / Loading for error + empty surfaces
├── hooks/
│   ├── use-node.ts                              # REUSE: useImpact / useNode (re-target uses these)
│   └── use-edge.ts                              # NEW: useCreateEdge (SyncEngine.createEdge + invalidate);
│                                                #   useEdgesByType (client GET /v1/edges) for UI refresh
└── lib/
    └── runtime-context.tsx                      # REUSE: useSession (role → affordance gate), useClient
```

**Structure Decision**: Web-application layout over the existing NovaFlow monorepo. **No new package is
created.** Backend extends `packages/graph-core` (one method), `packages/permissions` (one ability), and
`apps/sync-server` (one route). Frontend extends `apps/web` (one new component `link-edge.tsx`, one new
hook file `use-edge.ts`, and an edit to `node-inspector.tsx`). `packages/api-client` is **reused
unchanged** — its `createEdge` offline/idempotency path already exists; the web client only needs a typed
`edgesByType` read method, which we add to `NovaFlowClient` (`client.ts`) as a one-line `GET /v1/edges`
wrapper so the UI can refetch edges after a create. Everything else is reuse, in line with Principle X
(shared core, thin shells) and the spec's "adds no new persistence / no new write endpoint" constraints.

## Complexity Tracking

No constitutional deviations. This epic strictly extends existing ports, services, routes, and the existing
idempotent client write path; it introduces no new package, no migration, and no new architectural pattern.
Complexity Tracking is therefore not applicable.
