# Implementation Plan: Node/Edge RBAC Engine & API Enforcement

**Branch**: `009-permissions` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/009-permissions/spec.md`

> **As-built note (backfilled 2026-06-20)**: this plan is reverse-engineered from the merged
> `009-permissions` commit (`079027c`). Every file, type, and invariant named below exists on `main`.

## Summary

Deliver NovaFlow's canonical authorization (constitution Art. III; PRD §11, §6.3) as a small,
framework-agnostic package plus a thin enforcement layer on the sync-server. Three coupled slices, all
shipped in one merged commit:

1. **Role hierarchy + ability matrix (P1)** — a new `@novaflow/permissions` package defines the totally
   ordered `Role` (`guest < member < org_admin < org_owner < super_admin`, `ROLE_ORDER`), an
   `atLeast(role, min)` predicate, an `Action` union, an action→minimum-role `MIN_ROLE` matrix, a
   `can(role, action)` predicate, and an `isRole` type guard (`packages/permissions/src/roles.ts`).
2. **PolicyService + share-scope guard (P1)** — `PolicyService` (`policy.ts`) is the single decision point:
   `assertCan` throws `ForbiddenError` on a below-floor action; `canReadNode` is workspace-scoped and
   requires a `ReadableScope` for guests; `canModifyNode` is ownership-aware (admins any, members own,
   guests never) and never crosses workspaces. `ShareScope.forShare` (`share-scope.ts`) builds a scope from
   ONLY the nodes the sharer can read, so a share can never leak a node the sharer cannot see.
3. **HTTP enforcement (P1)** — the sync-server maps its request principal onto the engine `Principal`
   (`guards.ts:policyPrincipal`, unknown role → `member`) and calls `PolicyService.assertCan` on the node
   create/update/delete and edge-create routes (`routes.ts`), so a guest write returns `403`/`FORBIDDEN`
   while reads (NovaQL query) stay open.

**Technical approach**: create one new domain package (`packages/permissions`) whose only NovaFlow
dependency is `@novaflow/shared-kernel` (for `ForbiddenError`), and make a minimal wiring change in
`apps/sync-server` (add the package dependency, an 8-line mapping helper in `guards.ts`, and four
`assertCan` calls in `routes.ts`). No database change, no migration, no new route, no new schema. The
named safety invariants — **AUTHZ** and **SHARE-SCOPE** (in `packages/permissions`) and **AUTHZ-API** (in
`apps/sync-server`) — are each proven by a dedicated `*.invariant.test.ts` shipped with the feature.

## Technical Context

**Language/Version**: TypeScript (strict) on Node (sync-server) and as a portable library (the engine has
no runtime coupling), per the locked stack. Package built with `tsup` (ESM, `dts`, `target: node20`).

**Primary Dependencies**: `@novaflow/shared-kernel` (the ONLY dependency of `@novaflow/permissions` —
provides `ForbiddenError` → code `FORBIDDEN`/HTTP 403); on the enforcement side, `apps/sync-server`'s
Fastify routes plus its existing `requirePrincipal` guard and `Principal` context. No ORM, no database, no
HTTP framework inside the engine package.

**Storage**: None. This feature adds NO persistence — no table, no migration, no `crdt_ops`/`audit_log`
interaction. Roles arrive on the request principal (dev header stand-in today; membership-backed later);
ownership reasoning uses the `ownerId` already carried on a `NodeRef`.

**Testing**: Vitest projects — `unit` (`roles.unit.test.ts`: `atLeast`/`can`/`isRole`), `invariants`
(`authz.invariant.test.ts` and `share-scope.invariant.test.ts` in `packages/permissions`;
`authz.invariant.test.ts` in `apps/sync-server`). The sync-server AUTHZ-API invariant is DB-backed and
`describe.skipIf(!hasTestDb)` so it skips cleanly when `TEST_DATABASE_URL` is unset; the two package-level
invariants and the unit test are pure and always run. The commit reports 97 tests green in total.

**Target Platform**: Linux/Node sync-server; the engine package itself is platform-neutral (consumable by
web/mobile affordance logic in later slices). No browser/mobile code ships in this slice.

**Project Type**: Web-application monorepo — a shared domain package (`packages/permissions`) consumed by
the Fastify API service (`apps/sync-server`).

**Performance Goals**: Authorization is in-memory and O(1) per decision (array `indexOf` on a 5-element
role order, a `Record` lookup, and a `Set.has` for scope membership). No per-feature latency target beyond
not regressing existing route latency.

**Constraints**: The server is the sole authority (Art. III) — the engine decides, the routes obey;
client-supplied role drives UI affordances only (no UI in this slice). Denials surface as the standard
error envelope with `error.code === 'FORBIDDEN'`/HTTP 403, never a 500. No protected write proceeds without
passing `assertCan`. Access never crosses a workspace boundary, for any role.

**Scale/Scope**: Small. One new package (5 source files + 3 test files + package/tsup/tsconfig), plus a
4-line `guards.ts` helper and four `assertCan` insertions in `routes.ts`. The bulk of the value is the
matrix + the three invariant proofs, not lines of code.

## Constitution Check

*GATE: re-checked against the as-built code. All touched principles PASS.*

- **III. Authorization — node/edge RBAC (NON-NEGOTIABLE)** — PASS. This feature IS the realization of
  Article III. No protected action without a role: `PolicyService.assertCan` gates every write action
  against `MIN_ROLE`, and the sync-server calls it on node create/update/delete and edge create
  (`routes.ts`). A lower role can never perform a higher action: `atLeast`/`can` enforce the total order
  `guest < member < org_admin < org_owner < super_admin`. A shared view cannot leak nodes the sharer
  cannot see: `ShareScope.forShare` is built only from `canReadNode`-true nodes. The server is the sole
  authority: enforcement lives in the routes via the engine, and the request role is mapped through one
  adapter (`policyPrincipal`). Per-node ownership is enforced where relied upon: `canModifyNode` requires a
  `member`'s `ownerId` to match (admins any, guests never). **Named invariants**:
  `packages/permissions/src/authz.invariant.test.ts` (AUTHZ — role hierarchy + ownership + no
  cross-workspace) and `apps/sync-server/src/authz.invariant.test.ts` (AUTHZ-API — guest write → 403,
  member → 201 at the HTTP boundary).
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. `canReadNode` and `canModifyNode`
  both compare `principal.workspaceId` to `node.workspaceId` and return `false` on mismatch BEFORE any role
  evaluation, so authorization can never reach across a workspace — proven for every role including
  `super_admin` in the AUTHZ invariant (`it('access never crosses workspaces, even for super_admin')`).
  The workspace context is taken from the resolved principal, never inferred.
- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS (trust-spine obligation). The feature ships
  named safety-invariant tests proving the properties it claims: AUTHZ and SHARE-SCOPE in
  `packages/permissions`, and AUTHZ-API at the HTTP boundary. The engine reasons over the node/edge model
  (`NodeRef`) without denormalizing it; it adds no alternative model.
- **IX. API & error discipline** — PASS. A below-floor write raises `ForbiddenError` from
  `@novaflow/shared-kernel`, which the sync-server's existing error handler renders as the
  `{ error: { code } }` envelope with `code === 'FORBIDDEN'` and HTTP `403` — never a 500. The AUTHZ-API
  invariant asserts both the `403` status and `guest.json().error.code === 'FORBIDDEN'`. Reads stay open
  (`POST /v1/query` → `200` for a guest), and routes remain `/v1`-versioned.
- **X. Clean / hexagonal architecture** — PASS. The engine is a framework-agnostic package whose only
  NovaFlow dependency is `@novaflow/shared-kernel`; it has no Fastify, database, or infrastructure
  dependency, so it is reusable by the server now and by web/mobile affordance logic later (shared core,
  thin shells). The sync-server routes are thin presentation that delegate the decision to the engine via a
  single `policyPrincipal` adapter — domain logic does not leak into the route, and the route does not
  reimplement role parsing.

Not touched by this slice (no gate impact): **IV CRDT correctness**, **V Temporal & append-only**, **VI
Idempotency & exactly-once**, **VII Sandbox & egress**, **VIII Privacy & E2EE** — this feature adds no
collaborative ops, no history/audit mutation, no unsafe-write idempotency surface, no untrusted code path,
and no E2EE-sensitive data flow. It is pure authorization logic plus its HTTP enforcement.

## Project Structure

### Documentation (this feature)

```text
specs/009-permissions/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built)
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ exist for this feature: there was no open research question,
no schema change, and no new HTTP contract — the engine is a library and the enforcement reuses existing
node/edge routes.)

### Source Code (repository root) — real monorepo paths

```text
packages/permissions/
├── package.json                                  # NEW: @novaflow/permissions; dep @novaflow/shared-kernel only
├── tsconfig.json                                 # NEW: extends ../../tsconfig.base.json, include ["src"]
├── tsup.config.ts                                # NEW: ESM build, dts, target node20
└── src/
    ├── roles.ts                                  # NEW: Role, ROLE_ORDER, isRole, atLeast, Action,
    │                                             #   MIN_ROLE matrix, can(role, action)
    ├── policy.ts                                 # NEW: Principal, NodeRef, ReadableScope, PolicyService
    │                                             #   (can/assertCan/canReadNode/canModifyNode/
    │                                             #   assertCanModifyNode)
    ├── share-scope.ts                            # NEW: ShareScope (has/size/filterVisible) + forShare
    ├── index.ts                                  # NEW: public barrel (roles + policy + share-scope)
    ├── roles.unit.test.ts                        # NEW (unit): atLeast / can / isRole
    ├── authz.invariant.test.ts                   # NEW (invariant): AUTHZ — role hierarchy + ownership +
    │                                             #   no cross-workspace (the NAMED safety invariant)
    └── share-scope.invariant.test.ts             # NEW (invariant): SHARE-SCOPE — a share cannot leak a
                                                  #   node the sharer cannot see; guest sees only scoped

apps/sync-server/
├── package.json                                  # EDIT: add "@novaflow/permissions": "workspace:*"
└── src/
    ├── guards.ts                                 # EDIT: add policyPrincipal(p) — map request Principal →
    │                                             #   permissions Principal (isRole; unknown role → member)
    ├── routes.ts                                 # EDIT: new PolicyService(); assertCan on POST /v1/nodes
    │                                             #   (node:create), PATCH /v1/nodes/:id (node:update),
    │                                             #   DELETE /v1/nodes/:id (node:delete), POST /v1/edges
    │                                             #   (edge:create)
    └── authz.invariant.test.ts                   # NEW (invariant): AUTHZ-API — guest POST /v1/nodes → 403
                                                  #   (FORBIDDEN), member → 201, guest POST /v1/query → 200

pnpm-lock.yaml                                    # EDIT: lockfile entry for the new workspace package
```

**Structure Decision**: A new shared domain package (`packages/permissions`) holds all authorization
logic; `apps/sync-server` only consumes it. This keeps the engine framework-agnostic and reusable
(Principle X) and concentrates the HTTP coupling in a single mapping adapter (`guards.ts:policyPrincipal`)
so the routes never parse roles themselves. No new package beyond `permissions`, no migration, no new
route — the enforcement is layered onto the existing node/edge write routes from 003/007.

## Complexity Tracking

No constitutional deviations. The feature introduces one focused domain package and a minimal, additive
wiring change to existing routes; it adds no new architectural pattern, no migration, and no persistence.
The one intentional design choice — defaulting an unrecognised header role to `member` in `policyPrincipal`
— is a stand-in safety default for the dev header auth and is documented in spec Assumptions; it disappears
when membership-backed roles replace the header resolver, without touching the engine. Complexity Tracking
is therefore not applicable.
