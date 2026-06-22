# Feature Specification: Node/Edge RBAC Engine & API Enforcement

**Feature Branch**: `009-permissions`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Canonical authorization for NovaFlow (PRD §11, §6.3). A node/edge RBAC
engine — role hierarchy `guest < member < org_admin < org_owner < super_admin`, an action→minimum-role
ability matrix, and a `PolicyService` (`assertCan`, `canReadNode`, `canModifyNode`) that is
workspace-scoped and ownership-aware — plus a share-scope guard that can never leak a node the sharer
cannot see, wired into the sync-server so guest writes are rejected at the HTTP boundary. This is
roadmap row 009, the `GATE: authz invariant` slice that depends on 004-graph-core."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native and multi-tenant: every entity is a node, scoped by workspace_id, and no
  protected action may happen without a role (constitution Art. III). Before this feature the sync-server
  resolved a principal (account/workspace/role) but enforced no abilities — any authenticated caller,
  including a guest, could create/update/delete nodes and create edges. This feature introduces the
  canonical authorization engine (`@novaflow/permissions`) and wires it into the write routes so the role
  on the principal actually gates what the caller may do. It is a library plus a thin enforcement layer,
  not a UI: the visual permission editor and SCIM group mapping (PRD §11) are explicitly deferred and
  layer on top of this engine later.
-->

### User Story 1 - Role-gated abilities (no protected action without a role) (Priority: P1)

A workspace member can create, update, and delete nodes and create edges; a guest can read but cannot
perform any of those writes; managing members/roles requires an admin and managing the workspace requires
an owner. Every protected action maps to a minimum role through one ability matrix, and a single
`PolicyService.assertCan(principal, action)` is the only thing the rest of the system has to call to
enforce it — throwing a typed `ForbiddenError` (HTTP 403, code `FORBIDDEN`) when the caller's role is
below the floor.

**Why this priority**: This is the heart of constitution Article III — "no protected action without a
role; a lower role cannot perform a higher-privileged action." It is the slice the entire feature exists
to deliver and the hard dependency of the HTTP enforcement (US3) and the share-scope guard (US2). Without
it the sync-server's resolved role is decorative.

**Independent Test**: Construct principals across the role hierarchy and call `assertCan` for each action
in the matrix; confirm that a guest is denied every write action while a member is allowed node/edge
writes, that a member is denied `member:manage`/`role:manage`/`workspace:manage` while an org_admin is
allowed member/role management and an org_owner is allowed workspace management, and that each denial is a
`ForbiddenError`. Delivers value on its own: any caller (route, service, future worker) can now gate an
action with one call.

**Acceptance Scenarios**:

1. **Given** a `guest` principal, **When** `assertCan(principal, 'node:create')` is called, **Then** it
   throws `ForbiddenError`; **and Given** a `member` principal, **When** the same call is made, **Then** it
   does not throw (members may create nodes).
2. **Given** a `member` principal, **When** `assertCan(principal, 'member:manage')` is called, **Then** it
   throws `ForbiddenError`; **and Given** an `org_admin` principal, **When** the same call is made, **Then**
   it does not throw (member management requires at least org_admin).
3. **Given** an `org_admin` principal, **When** `assertCan(principal, 'workspace:manage')` is called,
   **Then** it throws `ForbiddenError`; **and Given** an `org_owner` principal, **When** the same call is
   made, **Then** it does not throw (workspace management requires at least org_owner).
4. **Given** any two roles, **When** `atLeast(higher, lower)` is evaluated against the order
   `guest < member < org_admin < org_owner < super_admin`, **Then** the more-privileged (or equal) role is
   reported as satisfying the floor and the less-privileged role is not.
5. **Given** a `guest` principal, **When** `can(principal.role, 'node:read')` is evaluated, **Then** it is
   `true` (read is the lowest tier, floored at guest), proving role gating does not block reads.

---

### User Story 2 - A share cannot leak nodes the sharer cannot see (Priority: P1)

When a member creates a public share or guest portal over a set of nodes, the resulting scope contains
ONLY the nodes the sharer themselves can read. A guest viewing through that scope sees exactly the scoped
nodes and nothing else. Ownership-aware node modification backs this up: an admin may modify any node in
the workspace, a member may modify only nodes they own, and a guest may never modify — and none of these
checks ever cross a workspace boundary, for any role.

**Why this priority**: This is the second half of Article III — "a shared view cannot leak nodes the
sharer cannot see" — and the share-scope guard is the safety property the roadmap names for this slice
(PRD §6.3, §9.3). A graph platform whose share could surface a node the sharer can't reach would be a
data-leak; this story makes that structurally impossible by constructing the scope from the sharer's own
read results.

**Independent Test**: Build a node set that mixes nodes in the sharer's workspace with a node in another
workspace, call `ShareScope.forShare(sharer, policy, nodes)`, and confirm the scope contains only the
nodes the sharer can read (the same-workspace nodes), excludes the foreign-workspace node, and that a
guest reading through that scope sees an in-scope node but not an out-of-scope one. Delivers value on its
own: the share-scope guard can be reused by any sharing surface.

**Acceptance Scenarios**:

1. **Given** a member sharer in workspace `w` and a node list containing two nodes in `w` and one node in
   workspace `OTHER`, **When** `ShareScope.forShare(sharer, policy, nodes)` is built, **Then** the scope
   contains the two `w` nodes (`has` returns true) and excludes the `OTHER` node (`has` returns false), and
   its `size` is exactly 2.
2. **Given** that share scope, **When** a `guest` principal calls `canReadNode(guest, node, scope)` for an
   in-scope node, **Then** it returns `true`; **When** called for an out-of-scope node, **Then** it returns
   `false` (a guest sees only the scoped nodes).
3. **Given** a list of items, **When** `scope.filterVisible(items)` is called, **Then** only the items
   whose id is in the scope are returned (the scope filters what a guest/share principal may enumerate).
4. **Given** a `member` who owns node `n`, **When** `canModifyNode(member, n)` is evaluated, **Then** it is
   `true`; **and Given** a different member (`u2`) who does not own `n`, **When** evaluated, **Then** it is
   `false` (members modify only nodes they own).
5. **Given** an `org_admin` and any node in their workspace, **When** `canModifyNode(admin, node)` is
   evaluated, **Then** it is `true` (admins modify any node); **and Given** a `guest`, **Then** it is
   `false` (guests never modify).
6. **Given** a `super_admin` whose workspace is `w` and a node whose workspace is `OTHER`, **When**
   `canReadNode` and `canModifyNode` are evaluated, **Then** both are `false` — access never crosses
   workspaces, even for the highest role.

---

### User Story 3 - Enforcement at the HTTP boundary (guest writes → 403) (Priority: P1)

The authorization engine is the sole authority at the server boundary: the sync-server's node and edge
write routes call `PolicyService.assertCan` before doing any work, so a guest's `POST /v1/nodes` is
rejected with a `403`/`FORBIDDEN` envelope while a member's is accepted (`201`). Reads are unaffected — a
guest may still run a NovaQL query (`POST /v1/query` → `200`). The request principal (resolved from the
dev header stand-in `x-account-id`/`x-workspace-id`/`x-role`) is mapped onto the engine's `Principal`
through a single adapter so the abilities apply uniformly across the write routes.

**Why this priority**: The engine only protects the product if the routes actually call it. This is the
`AUTHZ-API` proof in the commit — wiring the matrix into the real HTTP surface so the role on the
principal is enforced, not decorative. It depends on US1 (the engine) and ships in the same slice.

**Independent Test**: Against a live sync-server, `POST /v1/nodes` with `x-role: guest` returns `403` with
`error.code === 'FORBIDDEN'`, the same request with `x-role: member` returns `201`, and a `guest`
`POST /v1/query` returns `200` — proving writes are gated and reads remain open at the boundary.

**Acceptance Scenarios**:

1. **Given** a request to `POST /v1/nodes` carrying `x-role: guest`, **When** the route runs, **Then** the
   response is `403` and the error envelope's `error.code` is `FORBIDDEN`, and no node is created.
2. **Given** the same `POST /v1/nodes` request carrying `x-role: member`, **When** the route runs, **Then**
   the response is `201` and the node is created (the write proceeds).
3. **Given** a request to `PATCH /v1/nodes/:id`, `DELETE /v1/nodes/:id`, or `POST /v1/edges` carrying a
   below-floor role, **When** the route runs, **Then** the action is gated by `assertCan`
   (`node:update`/`node:delete`/`edge:create` respectively) and a guest is rejected with `403`/`FORBIDDEN`.
4. **Given** a request to `POST /v1/query` carrying `x-role: guest`, **When** the route runs, **Then** the
   response is `200` — reads (`node:read`, floored at guest) remain allowed (the gate does not block reads).
5. **Given** a request carrying a role string the engine does not recognise, **When** the principal is
   mapped onto the engine `Principal`, **Then** the unknown role defaults to `member` (a safe, non-guest
   write tier) rather than failing the request.

---

### Edge Cases

- **Unknown / invalid role string on the principal**: the header-resolved role may be any string;
  `policyPrincipal` maps an unrecognised role to `member` via `isRole`, so the engine always sees a valid
  `Role` and never throws on an unknown value. (`isRole` itself reports `false` for non-roles like `root`.)
- **Equal role vs. floor**: `atLeast(role, role)` is `true` — a role exactly at an action's minimum is
  allowed (the floor is inclusive).
- **Member modifying a node with no recorded owner**: `canModifyNode` for a member requires
  `node.ownerId != null && node.ownerId === principal.accountId`; a node whose `ownerId` is null/undefined
  is NOT modifiable by a member (only by an admin/owner), so unowned nodes are not silently editable.
- **Guest read without a scope**: `canReadNode` for a guest returns `false` when no `ReadableScope` is
  supplied — a guest with no share scope sees nothing, rather than defaulting to readable.
- **Cross-workspace access for any role, including super_admin**: `canReadNode`/`canModifyNode` first
  compare `principal.workspaceId` to `node.workspaceId` and return `false` on mismatch — the workspace
  guard precedes the role check, so even `super_admin` cannot reach another workspace's node.
- **Share built over a foreign-workspace node**: `ShareScope.forShare` only includes nodes the sharer can
  read, so a foreign-workspace node passed into the list is silently excluded — it can never enter the
  scope and therefore can never leak to a guest.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST define a totally-ordered role hierarchy `guest < member < org_admin <
  org_owner < super_admin` (`ROLE_ORDER`) and an `atLeast(role, min)` predicate that reports whether a role
  is at least as privileged as a given minimum (inclusive).
- **FR-002**: The system MUST provide an action→minimum-role ability matrix (`MIN_ROLE`) covering at least
  `node:read` (guest), `node:create`/`node:update`/`node:delete`/`edge:create`/`share:create` (member),
  `member:manage`/`role:manage` (org_admin), and `workspace:manage` (org_owner), and a `can(role, action)`
  predicate that returns whether a role meets an action's floor.
- **FR-003**: `PolicyService.assertCan(principal, action)` MUST throw a typed `ForbiddenError` (code
  `FORBIDDEN`, HTTP 403), carrying the offending role and action, when the principal's role is below the
  action's minimum, and MUST return normally otherwise; `PolicyService.can(principal, action)` MUST expose
  the same decision as a boolean.
- **FR-004**: `PolicyService.canReadNode(principal, node, scope?)` MUST return `false` when the principal's
  workspace differs from the node's workspace; for a guest MUST return `true` only when a `ReadableScope`
  is supplied and contains the node id, and `false` otherwise; and for any role at or above `member` (in
  the same workspace) MUST return `true`.
- **FR-005**: `PolicyService.canModifyNode(principal, node)` MUST return `false` across workspace
  boundaries; MUST return `true` for any role at or above `org_admin` (in the same workspace); MUST allow a
  `member` only when the node has a non-null `ownerId` equal to the principal's `accountId`; and MUST
  return `false` for a guest. `assertCanModifyNode` MUST throw `ForbiddenError` when `canModifyNode` is
  `false`.
- **FR-006**: `ShareScope.forShare(sharer, policy, nodes)` MUST construct a scope from ONLY the nodes the
  sharer can read (`policy.canReadNode(sharer, node)`), so the scope can never contain a node the sharer
  cannot see; the resulting `ShareScope` MUST expose membership (`has(id)`), `size`, and
  `filterVisible(items)` (keep only items whose id is in scope), and MUST satisfy the engine's
  `ReadableScope` interface so it can be passed to `canReadNode`.
- **FR-007**: `isRole(value)` MUST act as a type guard reporting whether an arbitrary string is one of the
  defined roles, so callers can safely narrow untrusted role input.
- **FR-008**: The sync-server MUST enforce the ability matrix on its write routes: `POST /v1/nodes`
  (`node:create`), `PATCH /v1/nodes/:id` (`node:update`), `DELETE /v1/nodes/:id` (`node:delete`), and
  `POST /v1/edges` (`edge:create`) MUST each call `PolicyService.assertCan` for the corresponding action
  before performing the write.
- **FR-009**: The sync-server MUST map its request `Principal` (account/workspace/role resolved from the
  header stand-in) onto the engine's `Principal` through a single adapter (`policyPrincipal`), defaulting an
  unrecognised role to `member` via `isRole`, so authorization is resolved uniformly without each route
  reimplementing role parsing.
- **FR-010**: A below-floor write at the HTTP boundary MUST surface as the standard error envelope with
  `error.code === 'FORBIDDEN'` and HTTP `403` (never a 500); a write by a sufficiently-privileged role MUST
  proceed normally (e.g. `POST /v1/nodes` by a member returns `201`).
- **FR-011**: Read surfaces MUST remain accessible to readers: `POST /v1/query` (NovaQL) MUST NOT be gated
  by a write ability, so a guest may still read the graph (`200`).
- **FR-012**: The authorization engine MUST be a framework-agnostic package (`@novaflow/permissions`) whose
  only NovaFlow dependency is `@novaflow/shared-kernel` (for `ForbiddenError`); it MUST NOT depend on
  Fastify, the database, or any infrastructure, so it is reusable by the server today and by web/mobile
  affordance logic later.

### Key Entities *(include if feature involves data)*

- **Role**: one of `guest`, `member`, `org_admin`, `org_owner`, `super_admin`, totally ordered by
  privilege (`ROLE_ORDER`). The unit `atLeast`/`can` compare against. Resolved from membership in the real
  product; today supplied by the dev header stand-in on the request principal.
- **Action**: a protected capability name — `node:read`, `node:create`, `node:update`, `node:delete`,
  `edge:create`, `share:create`, `member:manage`, `role:manage`, `workspace:manage`. Each maps to a minimum
  role in `MIN_ROLE`.
- **Principal**: the authorization subject — `accountId`, `workspaceId`, and `role`. Carried into every
  policy decision; the workspace id scopes reads/writes and the account id backs ownership checks.
- **NodeRef**: the minimal node shape authorization reasons about — `id`, `workspaceId`, and an optional
  `ownerId` (the creator's account id, when ownership is tracked). Used by `canReadNode`/`canModifyNode`
  and to build share scopes.
- **ReadableScope / ShareScope**: a set of node ids a guest/share principal may read. `ShareScope` is the
  concrete guard built via `forShare`, exposing `has`/`size`/`filterVisible`; it satisfies `ReadableScope`
  so `canReadNode` can consult it for guest reads.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of write actions in the ability matrix are denied to a guest and allowed to the role at
  or above their floor — a lower role can NEVER perform a higher-privileged action (proven by the AUTHZ
  invariant across the full role/action grid).
- **SC-002**: 0% of share scopes contain a node the sharer cannot read: for any sharer and node set,
  `ShareScope.forShare` excludes every node outside the sharer's read set, and a guest reading through the
  scope sees only in-scope nodes (proven by the SHARE-SCOPE invariant).
- **SC-003**: 0% cross-workspace access: for every role including `super_admin`, `canReadNode` and
  `canModifyNode` return `false` when the principal's workspace differs from the node's — the workspace
  guard is never bypassed by privilege.
- **SC-004**: At the HTTP boundary, a guest `POST /v1/nodes` returns `403`/`FORBIDDEN` in 100% of cases and
  a member returns `201`, while a guest `POST /v1/query` returns `200` — write gating and read openness are
  both enforced end-to-end (proven by the AUTHZ-API invariant).
- **SC-005**: Ownership is respected, not merely modeled: a member can modify only nodes they own (own →
  allowed, not-owned → denied) and an admin can modify any node in-workspace, in 100% of the tested
  ownership cases.

## Assumptions

- **Authentication is a dev stand-in for now.** The principal's role arrives via the
  `x-account-id`/`x-workspace-id`/`x-role` headers behind the sync-server's single principal-resolution
  function. Real WebAuthn/SAML/OIDC/SCIM (PRD §11) is deferred; when it lands, roles load from membership
  and the engine is unchanged. An unrecognised header role defaults to `member` at the mapping boundary.
- **The visual permission editor and SCIM group mapping (PRD §11) layer on top of this engine** and are out
  of scope for this slice — this feature ships the canonical engine and its enforcement, not a UI.
- **`share:create`, `member:manage`, `role:manage`, and `workspace:manage` are defined in the matrix but
  have no dedicated routes yet** in the sync-server; they exist so the matrix is complete and so future
  membership/role/workspace/share routes gate on a single source of truth. Only `node:create`/`update`/
  `delete` and `edge:create` are wired into live routes in this slice.
- **`ShareScope.forShare` is the share-scope guard library**; the public-share / guest-portal HTTP surfaces
  that consume it (and their rate-limiting/abuse controls) are built in later slices on top of this guard.
- **Per-node ownership (`created_by`/`ownerId`) is modeled and enforced by `canModifyNode`**, but the write
  routes currently gate on the coarse `node:update`/`node:delete` ability via `assertCan`; wiring
  `assertCanModifyNode` into the routes (so a member can only edit nodes they own at the HTTP layer)
  depends on the routes loading the node's owner and is tracked as a downstream slice.
- **Reads at the route layer are governed by workspace scoping, not by `canReadNode`** in this slice — the
  read routes (`GET /v1/nodes/:id`, `POST /v1/query`) require an authenticated principal and operate within
  the principal's workspace; `canReadNode`/`ShareScope` are the engine primitives for guest/share read
  enforcement consumed by later sharing surfaces.
- **Safety invariants guarding this feature**: **AUTHZ** (a lower role can never perform a higher action;
  ownership respected; no cross-workspace access for any role) and **SHARE-SCOPE** (a share cannot leak a
  node the sharer can't see; a guest sees only scoped nodes), both proven by named invariant tests in
  `packages/permissions`, plus **AUTHZ-API** (guest write → 403, member → 201) proven at the HTTP boundary
  in `apps/sync-server` (constitution Principles II and III).
