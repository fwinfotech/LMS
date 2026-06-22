# Implementation Plan: Graph, NovaQL & CRDT HTTP Routes

**Branch**: `007-sync-rest` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/007-sync-rest/spec.md`

## Summary

Mount the real product API on the already-built Fastify platform. By 007 the domain is complete but
unreachable: 004-graph-core has the `GraphService` (node/edge CRUD, link, impact), 005-novaql has the
query executor, 006-crdt-core has the Yjs op-log + `CrdtService`, and 003-api-platform has the Fastify
shell (envelope, error→status mapping, idempotency, header-resolved principal). The only HTTP route is
`/v1/health`. This feature is the thin HTTP boundary that wires those services into `/v1` routes and
guards them.

Concretely, `registerRoutes(app, pool)` (the one new module of substance) instantiates `GraphService`,
`NovaqlExecutor`, `PgOpLogStore` + `CrdtService` from the pool and mounts:

1. **Graph (P1)** — `POST/GET/PATCH/DELETE /v1/nodes(/:id)` + `GET /v1/nodes/:id/impact`, and `POST
   /v1/edges`. Each handler resolves the principal via `requirePrincipal`, passes `principal.workspaceId`
   into the service, and returns the `{ data, meta }` envelope. Write bodies carry a Fastify JSON schema
   (`additionalProperties: false`, required fields) → malformed body = `422` `VALIDATION_FAILED`.
2. **NovaQL (P1)** — `POST /v1/query` runs the executor against the caller's workspace with a query
   context built from the principal (`makeContext(principal.accountId, systemClock)`) so `me()` resolves
   to the caller; a malformed query surfaces as `422` `PARSE_ERROR`, never a `500`.
3. **CRDT (P2)** — `POST /v1/docs/:docId/ops` (base64 op in), `GET /v1/docs/:docId` (base64 merged state +
   `throughSeq`), `GET /v1/docs/:docId/ops?since=N` (base64 ops since a sequence). Yjs binary updates cross
   the JSON boundary base64-encoded.

**Technical approach**: extend `apps/sync-server` only — no new package, no migration, no new domain
logic. Add `routes.ts` (the route module), `guards.ts` (`requirePrincipal`), and a one-line wire-up in
`app.ts` (`registerRoutes` inside the existing `if (deps.pool)` branch). Add the three workspace deps
(`@novaflow/graph-core`, `@novaflow/novaql`, `@novaflow/crdt`) to the app's `package.json`. The named
safety invariant — **API-TENANT-SCOPE** (workspace W's node is not readable/queryable/patchable/deletable
as workspace V) — is proven end-to-end over HTTP by a new invariant test.

## Technical Context

**Language/Version**: TypeScript (strict) on Node, per the locked stack.

**Primary Dependencies**: Fastify 5 (`apps/sync-server`); `@novaflow/graph-core` (`GraphService`,
`PgNodeRepository`, `PgEdgeRepository`); `@novaflow/novaql` (`NovaqlExecutor`, `makeContext`);
`@novaflow/crdt` (`CrdtService`, `PgOpLogStore`, `encodeState`, `Update`); `@novaflow/shared-kernel`
(`envelope`, `systemClock`, `UnauthorizedError`, and — via 003's error handler — `NotFoundError`,
`errorEnvelope`, `isDomainError`); `@novaflow/database` (`Pool`). The three domain packages are added to
`apps/sync-server/package.json` as `workspace:*` deps by this feature; the rest were already present.

**Storage**: PostgreSQL via raw `pg`, reached only through the existing domain repositories
(`PgNodeRepository`, `PgEdgeRepository`, `PgOpLogStore`) constructed from the injected `Pool`. **No new
table, no migration, no new SQL** is introduced here — the routes are a passthrough to built persistence.

**Testing**: Vitest projects — `integration` (`apps/sync-server/src/routes.integration.test.ts`: node
CRUD + soft-delete, edge link, NovaQL query + impact, malformed-query `422` `PARSE_ERROR`, CRDT
commit→reload round-trip, `401` for unauthenticated — all via `app.inject` against `TEST_DATABASE_URL`,
skipping cleanly when unset) and `invariants`
(`apps/sync-server/src/api-tenant-scope.invariant.test.ts`: the named API-TENANT-SCOPE property).

**Target Platform**: Linux/Node Fastify sync-server.

**Project Type**: API service — `apps/sync-server` mounting routes over shared domain packages
(`packages/graph-core`, `packages/novaql`, `packages/crdt`).

**Performance Goals**: No per-feature perf target beyond not regressing existing route latency; each route
is a thin passthrough to an already-indexed repository call (single workspace-scoped query/op).

**Constraints**: `{ data, meta }` envelope on every response; machine-readable error codes; `/v1`
versioning; never a `500` for bad input (malformed body → `422` `VALIDATION_FAILED`; malformed NovaQL →
`422` `PARSE_ERROR`); every route requires an authenticated principal (`401` otherwise); every operation
is workspace-scoped from the resolved principal, never the body; CRDT ops stay binary (base64 over JSON).

**Scale/Scope**: One new route module (~190 LOC), one guard, one app wire-up line, three workspace deps.
No new package, no migration, no new domain logic.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. Every route reads `workspaceId` from
  the resolved principal (`requirePrincipal(req).workspaceId`), never from the request body, and passes it
  straight into the workspace-scoped service call (`graph.getNode(p.workspaceId, id)`,
  `executor.run(p.workspaceId, ...)`, `crdt.commit({ workspaceId: p.workspaceId, ... })`). The graph
  service returns `NotFoundError` (→ `404`) when an id is absent from the caller's workspace, so
  cross-workspace read/patch/delete is denied at the boundary. The named invariant test API-TENANT-SCOPE
  proves zero cross-workspace leakage end-to-end over HTTP.
- **III. Authorization — node/edge RBAC (NON-NEGOTIABLE)** — PASS (at this feature's scope). No protected
  `/v1` action is reachable without an authenticated principal: `requirePrincipal` throws
  `UnauthorizedError` (`401`) when `req.principal` is null, and the routes-integration test asserts the
  `401`. The server is the sole authority — the principal is resolved server-side (003's `onRequest` hook),
  never trusted from a client claim. Fine-grained per-action role gates and per-node ownership are layered
  on by later features (the permissions package; 040's `edge:read`/`edge:create`), not by 007; this feature
  establishes the authenticated, workspace-scoped boundary they build on.
- **IV. CRDT correctness** — PASS. Collaborative edits ride the `@novaflow/crdt` adapter end-to-end: the op
  routes carry Yjs binary updates as base64 (`b64decode`/`b64encode`) and delegate merge/load to
  `CrdtService.commit` / `CrdtService.load` (latest snapshot + ops-since) — clients never invent ops by
  hand. The routes integration test commits an op and reloads the merged `state`, asserting the document
  content is reproduced exactly, which exercises the deterministic-merge guarantee through HTTP.
- **VI. Idempotency & exactly-once** — PASS. This feature mounts onto the existing idempotency middleware:
  `app.ts` calls `registerIdempotency(app, pool)` immediately before `registerRoutes(app, pool)` in the
  same `if (deps.pool)` branch, so unsafe writes pass through 003's `Idempotency-Key` handling. 007 adds no
  new idempotency surface — it inherits the platform's exactly-once envelope.
- **IX. API & error discipline** — PASS. Every handler returns the shared `envelope({ ... })`; every error
  flows through 003's `registerErrorHandler`, mapping domain errors to their `httpStatus` (e.g.
  `NotFoundError` → `404` `NOT_FOUND`), Fastify body-validation failures to `422` `VALIDATION_FAILED`, and
  a NovaQL parse error to `422` `PARSE_ERROR` — never a `500` for bad input. All routes are `/v1`-versioned.
  Write bodies carry a Fastify JSON schema with `additionalProperties: false` and declared `required`
  fields, so unknown/missing fields are rejected at the boundary.

Not touched by this feature (no gate impact): I Graph integrity (no new graph rule/invariant; reuses the
built model), V Temporal/append-only (the CRDT op-log's append-only triggers were established in
001/006 — 007 only reads/appends through the existing store), VII Sandbox & egress, VIII Privacy & E2EE,
X Clean/hexagonal at the package level (007 adds no domain logic — though the routes are themselves thin
presentation over the domain ports, consistent with X). The commit cites Articles II, III, VI, IX.

### Named safety-invariant test

`apps/sync-server/src/api-tenant-scope.invariant.test.ts` — **API-TENANT-SCOPE** (Art. II): seeds two
workspaces W and V, creates a `Task` node as W, then asserts as V that `GET /v1/nodes/:id` → `404`,
`POST /v1/query { query: "tasks()" }` → empty `data.nodes`, `PATCH /v1/nodes/:id` → `404`, and
`DELETE /v1/nodes/:id` → `404` (while the same query as W returns the one node). DB-backed, `describe.skipIf
(!hasTestDb)` so it skips cleanly when `TEST_DATABASE_URL` is unset. This is the real, shipped invariant
for the feature.

## Project Structure

### Documentation (this feature)

```text
specs/007-sync-rest/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ — no open research question, no schema change; the graph,
NovaQL, and CRDT contracts already exist in the 004/005/006 packages and the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths (from the 007-sync-rest diff)

```text
apps/sync-server/
├── package.json                                  # EDIT: add @novaflow/crdt, @novaflow/graph-core,
│                                                  #   @novaflow/novaql workspace deps
└── src/
    ├── app.ts                                    # EDIT: import + call registerRoutes(app, pool)
    │                                              #   inside the existing `if (deps.pool)` branch
    ├── guards.ts                                 # NEW: requirePrincipal(req) → Principal | throw 401
    ├── routes.ts                                 # NEW: registerRoutes — graph (nodes/edges/impact),
    │                                              #   NovaQL query, CRDT doc/op routes under /v1
    ├── routes.integration.test.ts               # NEW: node CRUD+soft-delete, edge link, query+impact,
    │                                              #   malformed-query 422 PARSE_ERROR, CRDT round-trip,
    │                                              #   401 unauthenticated (app.inject, DB-backed)
    └── api-tenant-scope.invariant.test.ts        # NEW: NAMED INVARIANT — API-TENANT-SCOPE (Art. II)

pnpm-lock.yaml                                     # EDIT: lockfile for the three added workspace deps
```

Reused unchanged (constructed inside `routes.ts`, not modified):
`@novaflow/graph-core` `GraphService`/`PgNodeRepository`/`PgEdgeRepository`; `@novaflow/novaql`
`NovaqlExecutor`/`makeContext`; `@novaflow/crdt` `CrdtService`/`PgOpLogStore`/`encodeState`/`Update`;
`@novaflow/shared-kernel` `envelope`/`systemClock`/`UnauthorizedError`; the 003 platform's `app.ts`
principal `onRequest` hook, `registerErrorHandler`, and `registerIdempotency`.

**Structure Decision**: API-service layout — all of this feature's work lands in `apps/sync-server`. **No
new package is created**, no migration, no new domain logic or persistence. The route module is thin
presentation that constructs the existing domain services from the injected `Pool` and adapts them to HTTP
(envelope, base64, principal scoping, schema validation), consistent with Principle X. The guard
(`requirePrincipal`) is the single choke point through which routes read the principal, keeping the
header-based dev/test auth swappable (constitution: dev header stand-in isolated behind one resolution
point).

## Complexity Tracking

No constitutional deviations. This feature strictly wires already-built domain services onto the existing
Fastify platform; it introduces no new package, no migration, no new persistence logic, and no new
architectural pattern. Complexity Tracking is not applicable.
