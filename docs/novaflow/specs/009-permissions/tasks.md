# Tasks: Node/Edge RBAC Engine & API Enforcement

**Feature Branch**: `009-permissions`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — the feature is BUILT and MERGED (`079027c`); every task
below is complete and marked `- [x]`.

**Input**: Design documents from `/specs/009-permissions/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED and SHIPPED. The constitution mandates at least one named safety-invariant test plus
unit coverage (Vitest projects `unit` / `invariants`). The named safety invariants guarding this feature
are **AUTHZ** and **SHARE-SCOPE** (`packages/permissions/src/authz.invariant.test.ts`,
`packages/permissions/src/share-scope.invariant.test.ts`) plus the HTTP-boundary **AUTHZ-API**
(`apps/sync-server/src/authz.invariant.test.ts`). The DB-backed AUTHZ-API suite skips cleanly when
`TEST_DATABASE_URL` is unset (`describe.skipIf(!hasTestDb)`); the package-level invariants are pure and
always run. 97 tests green in total.

**Organization**: Tasks are grouped by user story (US1 the ability matrix + engine, US2 the share-scope
guard + ownership reasoning, US3 the HTTP enforcement). US1 is the foundation both US2 and US3 build on.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies).
- **[Story]**: Which user story this task belongs to (US1, US2, US3).
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the new `@novaflow/permissions` package so the engine has a home and the build/gate
recognise it. No persistence, no migration, no new dependency beyond `@novaflow/shared-kernel`.

- [x] T001 Create the package manifest `packages/permissions/package.json`: name `@novaflow/permissions`,
  `type: module`, ESM `exports`/`main`/`types` pointing at `./dist`, `typecheck`/`lint`/`build` scripts,
  and a single dependency `@novaflow/shared-kernel: workspace:*` (no Fastify, no database — Principle X).
- [x] T002 [P] Add `packages/permissions/tsconfig.json` extending `../../tsconfig.base.json` with
  `include: ["src"]` (strict TS inherited from the base config).
- [x] T003 [P] Add `packages/permissions/tsup.config.ts`: entry `src/index.ts`, `format: ['esm']`,
  `dts: true`, `clean`, `sourcemap`, `target: 'node20'`.
- [x] T004 Register the package in the workspace lockfile (`pnpm-lock.yaml`) and confirm `pnpm install`
  resolves the new `workspace:*` package.

---

## Phase 2: User Story 1 - Role hierarchy + ability matrix + PolicyService (Priority: P1) 🎯 MVP

**Goal**: Define the role hierarchy, the action→minimum-role ability matrix, and the single `assertCan`
decision point — no protected action without a role, and a lower role can never perform a higher action.

**Independent Test**: Construct principals across the hierarchy and call `assertCan` for each action;
confirm guests are denied every write, members are allowed node/edge writes, member/role management
requires org_admin, workspace management requires org_owner, and each denial is a `ForbiddenError`.

### Implementation for User Story 1

- [x] T005 [US1] Implement `packages/permissions/src/roles.ts`: the `Role` union and `ROLE_ORDER`
  (`guest < member < org_admin < org_owner < super_admin`); `isRole(value)` type guard; `atLeast(role,
  min)` via `ROLE_ORDER.indexOf` (inclusive); the `Action` union (`node:read`/`node:create`/`node:update`/
  `node:delete`/`edge:create`/`share:create`/`member:manage`/`role:manage`/`workspace:manage`); the
  `MIN_ROLE` matrix (read→guest; node/edge/share writes→member; member/role manage→org_admin; workspace
  manage→org_owner); and `can(role, action)` = `atLeast(role, MIN_ROLE[action])`. (FR-001, FR-002, FR-007.)
- [x] T006 [US1] Implement `packages/permissions/src/policy.ts`: the `Principal` (account/workspace/role),
  `NodeRef` (id/workspaceId/optional ownerId), and `ReadableScope` (`has(id)`) interfaces; `PolicyService`
  with `can(principal, action)` and `assertCan(principal, action)` (throws `ForbiddenError` from
  `@novaflow/shared-kernel`, carrying `{ role, action }`, on a below-floor action). (FR-003.)
- [x] T007 [US1] Export the public surface from `packages/permissions/src/index.ts` (barrel re-exporting
  `roles` + `policy` + `share-scope`: `Role`, `ROLE_ORDER`, `isRole`, `atLeast`, `Action`, `MIN_ROLE`,
  `can`, `Principal`, `NodeRef`, `ReadableScope`, `PolicyService`, `ShareScope`).

### Tests for User Story 1

- [x] T008 [P] [US1] Unit test the predicates in `packages/permissions/src/roles.unit.test.ts`: `atLeast`
  respects the hierarchy (`org_admin ≥ member`, `member ≱ org_admin`, `super_admin ≥ org_owner`, equal role
  satisfies); `can` maps actions to floors (`member` can `node:create`, `guest` cannot, `guest` can
  `node:read`, `org_admin` can `member:manage`, `member` cannot); `isRole` accepts `member`, rejects `root`.
- [x] T009 [P] [US1] **NAMED SAFETY INVARIANT — AUTHZ** (role hierarchy + ownership): add
  `packages/permissions/src/authz.invariant.test.ts` asserting guests cannot write but members can; members
  cannot manage members/roles/workspace but admins/owners can (member:manage at org_admin, workspace:manage
  at org_owner). (FR-003; the ownership/cross-workspace half is T013.)

**Checkpoint**: The ability matrix and `assertCan` exist and are proven — any caller can gate an action
with one call. This is the MVP the rest of the feature builds on.

---

## Phase 3: User Story 2 - Share-scope guard + ownership-aware modification (Priority: P1)

**Goal**: Make it structurally impossible for a share to leak a node the sharer cannot see, and make node
modification ownership-aware and workspace-bounded — admins any, members own, guests never, no cross-
workspace for any role.

**Independent Test**: Build a node list mixing same-workspace and foreign-workspace nodes, call
`ShareScope.forShare(sharer, policy, nodes)`, confirm the scope holds only the sharer's readable nodes and
that a guest reading through the scope sees in-scope but not out-of-scope nodes.

### Implementation for User Story 2

- [x] T010 [US2] Implement workspace-scoped reads in `PolicyService.canReadNode(principal, node, scope?)`
  in `packages/permissions/src/policy.ts`: return `false` across workspaces; for a guest return
  `scope ? scope.has(node.id) : false`; for `member`-and-above (same workspace) return `true`. (FR-004.)
- [x] T011 [US2] Implement ownership-aware modification in `PolicyService.canModifyNode(principal, node)`
  (+ `assertCanModifyNode`) in `packages/permissions/src/policy.ts`: `false` across workspaces; `true` for
  `org_admin`-and-above; for a member require `node.ownerId != null && node.ownerId === principal.accountId`;
  guests never; `assertCanModifyNode` throws `ForbiddenError` when denied. (FR-005.)
- [x] T012 [US2] Implement the share-scope guard in `packages/permissions/src/share-scope.ts`: `ShareScope`
  wrapping a `Set<string>` with `has(id)`, `size`, and `filterVisible(items)`; and the static
  `ShareScope.forShare(sharer, policy, nodes)` building the scope from ONLY
  `nodes.filter(n => policy.canReadNode(sharer, n))` — so a share can never contain a node the sharer
  cannot read. `ShareScope` satisfies `ReadableScope` so it can be passed back into `canReadNode`. (FR-006.)

### Tests for User Story 2

- [x] T013 [US2] Extend the **AUTHZ** invariant (`packages/permissions/src/authz.invariant.test.ts`) with
  ownership and cross-workspace cases: a member modifies only their own node; an admin modifies any; a guest
  never; and access never crosses workspaces, even for `super_admin` (`canReadNode`/`canModifyNode` both
  `false` on a foreign-workspace node). (FR-005, SC-003, SC-005.)
- [x] T014 [US2] **NAMED SAFETY INVARIANT — SHARE-SCOPE**: add
  `packages/permissions/src/share-scope.invariant.test.ts` asserting `forShare` excludes nodes the sharer
  cannot read (a foreign-workspace node never enters the scope; `size` is exactly the readable count) and
  that a guest sees only in-scope nodes (`canReadNode` with the scope true in-scope, false out-of-scope;
  `filterVisible` keeps only in-scope items). (FR-006, SC-002.)

**Checkpoint**: A share is provably leak-proof and node modification provably respects ownership and
workspace boundaries.

---

## Phase 4: User Story 3 - Enforcement at the HTTP boundary (Priority: P1)

**Goal**: Wire the engine into the sync-server's write routes so the resolved role is actually enforced —
guest writes return `403`/`FORBIDDEN`, member writes proceed, and reads stay open.

**Independent Test**: Against a live sync-server (or `app.inject`), `POST /v1/nodes` with `x-role: guest`
→ `403` (`error.code === 'FORBIDDEN'`); with `x-role: member` → `201`; `POST /v1/query` with `x-role:
guest` → `200`.

**Reuses**: the existing `requirePrincipal` guard and request `Principal` context, and the existing node/
edge write routes from 003/007 — UNCHANGED except for the inserted `assertCan` calls.

### Implementation for User Story 3

- [x] T015 [US3] Add `@novaflow/permissions: workspace:*` to `apps/sync-server/package.json` dependencies.
- [x] T016 [US3] Add the principal-mapping adapter `policyPrincipal(p)` to
  `apps/sync-server/src/guards.ts`: map the request `Principal` (account/workspace/role) onto the engine
  `Principal`, defaulting an unrecognised role to `member` via `isRole` from `@novaflow/permissions` (one
  adapter so routes never parse roles themselves). (FR-009.)
- [x] T017 [US3] Wire enforcement into `apps/sync-server/src/routes.ts`: construct one `PolicyService`, then
  call `policy.assertCan(policyPrincipal(p), action)` immediately after `requirePrincipal` on
  `POST /v1/nodes` (`node:create`), `PATCH /v1/nodes/:id` (`node:update`), `DELETE /v1/nodes/:id`
  (`node:delete`), and `POST /v1/edges` (`edge:create`). Leave `POST /v1/query` ungated so reads stay open.
  (FR-008, FR-010, FR-011.)

### Tests for User Story 3

- [x] T018 [US3] **NAMED SAFETY INVARIANT — AUTHZ-API**: add `apps/sync-server/src/authz.invariant.test.ts`
  (`describe.skipIf(!hasTestDb)`): a guest `POST /v1/nodes` returns `403` with `error.code === 'FORBIDDEN'`;
  a member `POST /v1/nodes` returns `201`; a guest `POST /v1/query` returns `200` (reads remain allowed).
  Builds the app via `buildApp({ pool })` against `TEST_DATABASE_URL`, resetting the DB per test. (FR-008,
  FR-010, FR-011, SC-004.)

**Checkpoint**: Role gating from `@novaflow/permissions` is enforced at the HTTP boundary — the resolved
role is now load-bearing, not decorative.

---

## Phase 5: Gate

**Purpose**: Prove the whole slice is green across the hard gate.

- [x] T019 Run the full gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `integration`
  + `invariants` projects. All green (97 tests total); the DB-backed AUTHZ-API suite skips cleanly when
  `TEST_DATABASE_URL` is unset and passes when it is set.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — the package scaffolding comes first.
- **US1 (Phase 2)**: Depends on Setup. `roles.ts` (the matrix) and `policy.ts` (`assertCan`) are the
  foundation every other phase consumes.
- **US2 (Phase 3)**: Depends on US1 — `canReadNode`/`canModifyNode` live alongside `assertCan` in
  `policy.ts`, and `ShareScope.forShare` calls `canReadNode`.
- **US3 (Phase 4)**: Depends on US1 — the routes call `PolicyService.assertCan` and `policyPrincipal`
  maps onto the engine `Principal`. Independent of US2 (the share-scope guard is not yet wired to a route).
- **Gate (Phase 5)**: Depends on all stories being complete.

### Within Each User Story

- `roles.ts` (T005) before `policy.ts` (T006) before the barrel (T007) and the tests (T008/T009).
- `canReadNode` (T010) before `ShareScope.forShare` (T012, which calls it); the AUTHZ ownership cases
  (T013) and the SHARE-SCOPE invariant (T014) follow their implementations.
- The sync-server dependency (T015) and `policyPrincipal` adapter (T016) before the route wiring (T017)
  before the AUTHZ-API invariant (T018).

### Parallel Opportunities

- **Setup**: `tsconfig.json` (T002) and `tsup.config.ts` (T003) touch different files — parallel.
- **US1 tests**: the unit test (T008, `roles.unit.test.ts`) and the AUTHZ invariant (T009,
  `authz.invariant.test.ts`) are different files — parallel.
- **Cross-story**: US2 (share-scope/ownership, in `policy.ts`/`share-scope.ts`) and US3 (the sync-server
  wiring, in `guards.ts`/`routes.ts`) touch disjoint files and could be built in parallel once US1 exists.

---

## Named Safety Invariants

- **AUTHZ** — `packages/permissions/src/authz.invariant.test.ts`: a lower role can never perform a higher
  action; node modification respects ownership; access never crosses workspaces, even for `super_admin`.
  (Constitution Principles II, III.)
- **SHARE-SCOPE** — `packages/permissions/src/share-scope.invariant.test.ts`: a share cannot leak a node
  the sharer cannot see; a guest sees only the scoped nodes. (Constitution Principle III; PRD §6.3, §9.3.)
- **AUTHZ-API** — `apps/sync-server/src/authz.invariant.test.ts`: role gating is enforced at the HTTP
  boundary (guest `POST /v1/nodes` → 403/FORBIDDEN, member → 201, guest `POST /v1/query` → 200).
  (Constitution Principle III.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates ONE new package (`@novaflow/permissions`), NO migration, NO persistence, and NO new
  HTTP route — enforcement layers onto the existing node/edge write routes via inserted `assertCan` calls.
- The engine's only NovaFlow dependency is `@novaflow/shared-kernel` (for `ForbiddenError`); it has no
  Fastify or database coupling, so it is reusable by web/mobile affordance logic in later slices.
- DB-backed AUTHZ-API tests skip cleanly when `TEST_DATABASE_URL` is unset.
