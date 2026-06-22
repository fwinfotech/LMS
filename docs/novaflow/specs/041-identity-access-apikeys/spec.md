# Feature Specification: Identity & Access — Real Auth, API Keys, Members & Roles

**Feature Branch**: `041-identity-access-apikeys`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-3 Auth + Bucket-1 Role/member mgmt + Lens-E API keys: real login/session + principal resolution replacing the x-account-id/x-workspace-id/x-role dev headers; load role from workspace_members + role matrix; member-management routes + Members UI; API keys as nodes mapped to the existing Principal with scopes mapping 1:1 onto the Action union."

## User Scenarios & Testing *(mandatory)*

<!--
  The dev header stand-in (x-account-id/x-workspace-id/x-role) currently lets any client assert any
  identity and any role; sign-in.tsx lets the user pick a role from a dropdown. RBAC (Art. III) and
  workspace isolation (Art. II) are therefore bypassable. This epic makes the server the sole authority
  on identity and role, and introduces API keys as the non-interactive principal for the public /v1 API.
-->

### User Story 1 - Real login replaces the role-picker (Priority: P1)

A person opens NovaFlow and signs in with an email and a secret (password) they registered. The server
verifies the credential, establishes an authenticated session, and from then on every request is
attributed to that account. The user can no longer choose their own role; the workspace switcher only
offers workspaces they actually belong to. Signing out ends the session.

**Why this priority**: This is the keystone the rest of the epic and most other epics depend on. Until a
credential — not a client-supplied header — establishes identity, RBAC and workspace isolation are
theatre. It is the single largest security hole called out in the gap analysis (auth is a "dev stand-in";
"RBAC is bypassable today").

**Independent Test**: Register an account, sign in with the correct secret (succeeds, returns a session),
sign in with the wrong secret (fails with an auth error, no session). Confirm a request bearing a valid
session is attributed to that account and a request with no/invalid session is rejected with `401`. Confirm
the sign-in UI no longer exposes a role selector.

**Acceptance Scenarios**:

1. **Given** a registered account with a known secret, **When** the user submits the correct email + secret, **Then** the server establishes an authenticated session and the client is signed in.
2. **Given** a registered account, **When** the user submits a wrong secret (or an unknown email), **Then** the server rejects sign-in with a machine-readable auth error and establishes no session, returning the same generic message for both cases.
3. **Given** an authenticated session, **When** the client makes any `/v1` request carrying that session, **Then** the request's principal is the session's account (not any header value).
4. **Given** no session (or an expired/revoked one), **When** the client calls a protected `/v1` route, **Then** the server responds `401` with a machine-readable error code and renders no protected data.
5. **Given** an authenticated user viewing the sign-in / workspace screen, **When** they inspect the options, **Then** there is no control that lets them choose or assert their own role.
6. **Given** an authenticated session, **When** the user signs out, **Then** the session is invalidated server-side and subsequent requests with it are rejected `401`.

---

### User Story 2 - Role comes from membership, not from a header (Priority: P1)

The server determines a user's role for a given workspace by reading the `workspace_members` table and the
role matrix, never from a client-supplied value. A member can only act in workspaces they belong to; their
effective permissions are exactly the role recorded for that membership.

**Why this priority**: The `workspace_members` table and role matrix (`roles.ts`) already exist but the
table is never queried; role is taken from the `x-role` header. Reading role from membership is what turns
the existing `PolicyService` into a real authority and is required by Constitution Art. III ("Roles load
from membership, not from a client-supplied header"). It is P1 alongside Story 1 because login without a
trustworthy role is still bypassable.

**Independent Test**: Seed a membership with role `member` in workspace A. Authenticate as that account and
confirm an `org_admin`-only action (e.g. member management) is denied, while a `member`-level action is
allowed. Confirm the account cannot act at all in workspace B where it has no membership. Confirm no header
can elevate the role.

**Acceptance Scenarios**:

1. **Given** an authenticated account whose `workspace_members` role in workspace A is `member`, **When** it requests the active workspace as A, **Then** its resolved principal role is `member` and admin-only actions are denied (`403`).
2. **Given** the same account with no membership in workspace B, **When** it sets the active workspace to B, **Then** the request is rejected (the account cannot resolve a principal for a workspace it does not belong to).
3. **Given** an authenticated `member`, **When** the client sends an `x-role: org_owner` header (or any role claim), **Then** the resolved role remains `member` and the header is ignored.
4. **Given** an account whose role in a workspace is later changed to `org_admin`, **When** it next acts in that workspace, **Then** the new role is in effect without needing a credential change.
5. **Given** an account that belongs to multiple workspaces with different roles, **When** it switches active workspace, **Then** the resolved role is the one recorded for the newly active workspace.

---

### User Story 3 - API keys as a scoped non-interactive principal (Priority: P2)

A workspace admin creates an API key scoped to a chosen subset of actions. The key's plaintext secret is
shown exactly once at creation. A caller presenting the key on a `/v1` request is resolved to a principal
whose abilities are the intersection of (a) the workspace role attached to the key and (b) the key's
explicit scopes — each scope corresponding 1:1 to an entry in the `Action` union. Admins can list and
revoke keys; a revoked key is rejected immediately.

**Why this priority**: This is the Lens-E keystone for the public `/v1` API, webhooks, and connectors. It
depends on Stories 1–2 (a real `Principal` and membership-backed role to attach to) so it is P2. API keys
are modeled as nodes mapped onto the existing `Principal`, with scopes mapping 1:1 onto the `Action` union.

**Independent Test**: Create a key scoped to `node:read` only; call a read route with it (succeeds) and a
write route (denied `403` for missing scope). Revoke the key; confirm the next request with it is `401`.
Confirm the plaintext secret is returned only at creation and never again on list/get.

**Acceptance Scenarios**:

1. **Given** an admin in workspace A, **When** they create an API key with scopes `[node:read, node:create]`, **Then** the server returns the plaintext key secret exactly once and records the key as a node in workspace A.
2. **Given** a valid API key scoped to `node:read`, **When** a caller presents it on a read route, **Then** the request is resolved to a principal in the key's workspace and the read succeeds.
3. **Given** the same `node:read`-only key, **When** the caller presents it on a write route, **Then** the request is denied `403` with a machine-readable "missing scope" error, even though the key's workspace role would otherwise allow the write.
4. **Given** an API key, **When** an admin revokes it, **Then** the next request presenting that key is rejected `401` (revoked) and the revocation is recorded.
5. **Given** stored API keys, **When** an admin lists keys, **Then** each entry shows metadata (name, scopes, created, last-used, status) but never the plaintext secret or a reversible form of it.
6. **Given** a request with a malformed or unknown API key, **When** it reaches the server, **Then** it is rejected `401` and resolves no principal.
7. **Given** an API key whose scopes exceed the key's attached workspace role, **When** the caller acts, **Then** the effective ability is the narrower of role and scope (a key can never escalate beyond its role).

---

### User Story 4 - Member management & invitations (Priority: P2)

A workspace admin views the members of their workspace, changes a member's role within the limits of their
own authority, removes a member, and invites a new person by email. An invited person accepts the invite and
becomes a member with the assigned role.

**Why this priority**: Completes the Bucket-1 role/member story. It requires Stories 1–2 (real identities and
membership-backed roles) to be meaningful, so it is P2. The gap analysis flags member management as High
value: the membership table exists but there is no route or UI to manage it.

**Independent Test**: As an `org_admin`, list members (returns the workspace's memberships), change a
`member` to `org_admin` (succeeds), attempt to set a member to a role above the actor's own authority
(denied), remove a member (their membership ends), and create an invite (a pending invite exists; accepting
it creates a membership). As a plain `member`, confirm all of these are denied `403`.

**Acceptance Scenarios**:

1. **Given** an `org_admin` in workspace A, **When** they list members, **Then** they receive every active membership in A with account identity and role, and no data from any other workspace.
2. **Given** an `org_admin`, **When** they change another member's role to a role at or below their own authority, **Then** the membership role is updated and the change is auditable.
3. **Given** an `org_admin`, **When** they attempt to assign a role strictly higher than their own (e.g. promoting to `super_admin` as an `org_admin`), **Then** the request is denied `403` (no privilege escalation).
4. **Given** an `org_admin`, **When** they remove a member, **Then** that account loses its membership and can no longer resolve a principal for the workspace.
5. **Given** an `org_admin`, **When** they invite an email with a chosen role, **Then** a pending invitation is created and the invitee can accept it to gain membership with that role.
6. **Given** a plain `member` (below `member:manage`), **When** they attempt any member-management action, **Then** the request is denied `403`.
7. **Given** the last `org_owner` of a workspace, **When** an attempt is made to remove or demote them, **Then** the action is refused so the workspace is never left without an owner.

---

### Edge Cases

- **Header bypass attempt**: a request carrying `x-account-id` / `x-workspace-id` / `x-role` but no valid session/key resolves NO principal and is `401` on protected routes (the dev headers stop being trusted).
- **Session expiry mid-use**: an expired session triggers exactly one refresh+retry on the client per Art. IX, never a refresh loop; a refused refresh ends in a single `401` and a re-auth prompt, never a blank screen.
- **Wrong workspace for the credential**: an authenticated account selecting a workspace it has no membership in is rejected (no silent fallback to any default workspace).
- **Cross-workspace API key**: a key created in workspace A presented against a route operating on workspace B resolves a principal only for A; B's data stays unreachable (Art. II).
- **Replayed key/session after revocation**: a revoked key or signed-out session is rejected immediately on the next request, even if previously cached client-side.
- **Concurrent role change**: a member whose role is downgraded while holding an active session has the new (lower) role applied on the next request, not at next login.
- **Last-owner protection**: demoting/removing the final `org_owner` is refused (see US4).
- **Invite to an existing member**: inviting an email that already belongs to the workspace is a no-op or explicit conflict, never a duplicate membership (PK is `(workspace_id, account_id)`).
- **Invite acceptance by a different identity**: an invite token is single-use and bound to the invited email; it cannot mint a membership for a different account.
- **Self-demotion / self-removal**: an admin removing or demoting themselves is allowed only if it does not violate last-owner protection, and the new role takes effect immediately.
- **Credential stuffing / brute force**: repeated failed sign-ins are rate-limited and produce a uniform error that does not reveal whether the email exists.
- **Unknown scope on key creation**: a requested scope not in the `Action` union is rejected at creation with a precise validation error (never silently dropped, never a `500`).
- **Timing/enumeration on key lookup**: an unknown vs. revoked key both return `401` without leaking which.

## Requirements *(mandatory)*

### Functional Requirements

#### Authentication & sessions

- **FR-001**: System MUST authenticate a person by a stored credential (email + secret) and MUST store the secret only in a non-reversible (salted, hashed) form — never in plaintext or a reversible form.
- **FR-002**: System MUST establish an authenticated session on successful sign-in and MUST attribute every subsequent `/v1` request to that session's account.
- **FR-003**: System MUST reject sign-in with an incorrect secret or unknown email using a single uniform machine-readable error that does not disclose whether the email exists.
- **FR-004**: Users MUST be able to sign out, and the server MUST invalidate the session such that any later request presenting it is rejected `401`.
- **FR-005**: System MUST expire sessions after a bounded lifetime and MUST support exactly-one refresh-and-retry on a `401`, never a refresh loop (Art. IX).
- **FR-006**: System MUST resolve the request `Principal` solely from a verified session or API key; it MUST ignore `x-account-id` / `x-workspace-id` / `x-role` (and any client-supplied role/identity claim) once real auth is active.
- **FR-007**: System MUST keep principal resolution behind a single swap point (the `resolvePrincipal` seam in `apps/sync-server/src/app.ts`/`context.ts`) so the credential mechanism can change without touching routes (Art. X; Security Requirements).
- **FR-008**: System MUST rate-limit authentication attempts (sign-in, key presentation) to resist brute force / credential stuffing, returning a machine-readable `429` when exceeded.

#### Role & workspace resolution

- **FR-009**: System MUST determine a principal's role for the active workspace by reading the `workspace_members` table together with the role matrix (`packages/permissions/src/roles.ts`), never from a client-supplied value.
- **FR-010**: System MUST reject any attempt by an authenticated account to act in a workspace where it has no `workspace_members` row (no silent default workspace).
- **FR-011**: System MUST apply a member's current stored role on the next request after a role change, without requiring re-authentication.
- **FR-012**: System MUST scope every read, write, query, and traversal to the principal's resolved workspace so data from another workspace is never reachable (Art. II).

#### API keys

- **FR-013**: Workspace admins (role ≥ `member:manage`) MUST be able to create an API key with a name, an explicit set of scopes, and an attached workspace role; the system MUST persist the key as a node in that workspace.
- **FR-014**: System MUST return the plaintext API key secret exactly once at creation and MUST store only a non-reversible form thereafter; list/get MUST never return the secret or a reversible form.
- **FR-015**: System MUST resolve a request presenting a valid API key to a `Principal` in the key's workspace with the key's attached role.
- **FR-016**: System MUST treat each API key scope as a 1:1 mapping to an entry in the `Action` union, and MUST authorize a key-borne request only when the action is both permitted by the key's role AND present in the key's scopes (effective ability = role ∩ scopes).
- **FR-017**: System MUST reject creation of a key whose requested scope is not a valid `Action` with a precise validation error and never a `500`.
- **FR-018**: Admins MUST be able to list keys (metadata only) and revoke a key; a revoked, unknown, or malformed key MUST be rejected `401` with no principal resolved, returning an indistinguishable error for unknown vs. revoked.
- **FR-019**: System MUST record key usage metadata (at minimum last-used) so admins can audit activity, and MUST never let a key's effective ability exceed its attached role.

#### Member management & invitations

- **FR-020**: Admins MUST be able to list the members of their workspace, returning account identity and role for that workspace only (Art. II) — never members of another workspace.
- **FR-021**: Admins MUST be able to change a member's role, and the system MUST refuse any assignment of a role strictly higher than the actor's own authority (a lower role cannot grant a higher one — Art. III).
- **FR-022**: Admins MUST be able to remove a member; the removed account MUST thereafter fail to resolve a principal for that workspace.
- **FR-023**: Admins MUST be able to invite a person by email with a chosen role; the system MUST create a pending, single-use, email-bound invitation that, when accepted, creates exactly one membership with that role.
- **FR-024**: System MUST prevent duplicate memberships (uniqueness on `(workspace_id, account_id)`); inviting an existing member MUST NOT create a second membership.
- **FR-025**: System MUST refuse to remove or demote the last `org_owner` of a workspace.
- **FR-026**: System MUST deny all member-management and role-management actions to principals below the required minimum role (`member:manage` / `role:manage`), returning `403`.

#### Cross-cutting (API, audit, UI)

- **FR-027**: All new routes MUST use the `{ data, meta }` envelope, machine-readable error codes, `/v1` versioning, and MUST never return `500` for bad input (Art. IX).
- **FR-028**: Unsafe writes (key creation, member add/role-change, invite accept) MUST honor an `Idempotency-Key` so a retried write produces exactly one effect (Art. VI).
- **FR-029**: System MUST append an audit-log entry for every security-relevant event (sign-in success/failure, sign-out, key create/revoke, member add/remove/role-change, invite create/accept) to the append-only `audit_log` (Art. V).
- **FR-030**: The web sign-in UI (`apps/web/src/components/sign-in.tsx`) MUST stop offering a role selector; the client MUST treat the server-resolved role as authoritative and use it only to drive UI affordances (Art. III), never to claim privileges.
- **FR-031**: The client MUST provide a Members management surface (list, change role, remove, invite) whose affordances are gated by the server-resolved role and whose actions map to the member-management routes.
- **FR-032**: Switching the active workspace in the client MUST purge cached data for the prior workspace (Art. II) and re-resolve role from membership.

### Key Entities *(graph model)*

- **Account** (`accounts` row, global identity): a person; key attributes email (unique, case-insensitive), display name, credential digest (non-reversible). Not a graph node — global across workspaces.
- **Workspace** (`workspaces` row): tenant root; every membership, node, and edge below carries its `workspace_id`.
- **Membership** (`workspace_members` row): the `(workspace_id, account_id) → role` fact; the sole source of a principal's role. Conceptually the edge between an Account and a Workspace.
- **Session**: a verified, time-bounded binding of a credential to an Account, presented per request and revocable on sign-out; resolves to a `Principal { accountId, workspaceId, role }`.
- **ApiKey node** (node type `ApiKey`, lives in a workspace): attributes name, non-reversible key digest, scopes (subset of the `Action` union), attached role, status (active/revoked), created, last-used. Mapped onto the existing `Principal`; resolution yields a principal in the key's workspace with ability = role ∩ scopes.
- **Invitation** (node type `Invitation`, or a pending-membership record): attributes invited email, intended role, single-use token, status (pending/accepted/revoked/expired); accepting it creates a Membership.
- **Principal** (in-memory, `{ accountId, workspaceId, role }`): the resolved request identity — produced from a Session or an ApiKey, consumed by `PolicyService`. The single seam (`resolvePrincipal`) all routes depend on.
- **Action union / role matrix** (`roles.ts`): the canonical ability vocabulary; API-key scopes map 1:1 onto it and member-management gates (`member:manage`, `role:manage`) draw from it.
- **Audit entry** (`audit_log` row, append-only): the immutable record of each security-relevant event.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of protected `/v1` requests are attributed to a server-verified principal (session or API key); a request with only the legacy dev headers and no valid credential is rejected `401` in 100% of cases.
- **SC-002**: It is impossible to obtain a role higher than the one stored in `workspace_members` (or attached to an API key) via any request input — verified by an invariant test that no header/body value can escalate the resolved role.
- **SC-003**: A user can complete sign-in (correct credential → authenticated session) in under 30 seconds and the sign-in UI exposes zero role-selection controls.
- **SC-004**: An API key scoped to a strict subset of actions is authorized for exactly that subset and denied (`403`) for every action outside it; a revoked key is rejected (`401`) on its very next use (no caching window beyond one request).
- **SC-005**: The plaintext API key secret and the plaintext credential are observable in exactly zero read paths after creation/registration (confirmed by inspecting every list/get response and storage).
- **SC-006**: An admin can list, role-change, remove, and invite members entirely through the product UI/API, and 100% of these actions plus all sign-in/out and key create/revoke events produce an append-only audit entry.
- **SC-007**: No member-management, role-management, or key-management action succeeds for a principal below the required role — 0 successful privilege escalations across the adversarial test pass.
- **SC-008**: Cross-workspace access via any credential is 0 — an account/key bound to workspace A reads, queries, or mutates 0 rows of workspace B (Art. II invariant test).
- **SC-009**: No new route returns HTTP `500` for malformed input (bad credential, unknown scope, malformed key, invalid role); every such case returns a typed error with a machine-readable code.
- **SC-010**: A retried unsafe write (key create, member add, invite accept) carrying the same `Idempotency-Key` produces exactly one effect (1 key / 1 membership / 1 acceptance), 0 duplicates.

## Assumptions

- **Credential = email + password** for v1 (hashed with a memory-hard algorithm). Passkeys/WebAuthn are explicitly optional and SSO/SCIM are deferred to epic 057; the `resolvePrincipal` seam is built so either can slot in without route changes.
- **Sessions** are opaque, server-verifiable, time-bounded, and revocable (cookie- or bearer-token-based per the plan); the exact transport is a HOW decision deferred to plan.md. The client performs at most one refresh+retry per `401`.
- **`workspace_members.role`** values are constrained to the existing `Role` union (`guest | member | org_admin | org_owner | super_admin`); the role matrix (`MIN_ROLE` in `roles.ts`) is the authority for action gating and is reused unchanged.
- **API-key scopes** are exactly the members of the `Action` union (`node:read`, `node:create`, `node:update`, `node:delete`, `edge:create`, `share:create`, `member:manage`, `role:manage`, `workspace:manage`); adding an `Action` later automatically makes a new assignable scope.
- **API keys are nodes** (`workspace_id`-scoped) so they inherit multi-tenant isolation, audit, and the graph model; they map onto the existing in-memory `Principal` so `PolicyService` needs no new ability concept beyond the role ∩ scope intersection.
- **Existing tables are reused**: `accounts`, `workspaces`, `workspace_members`, `nodes`, `edges`, `audit_log`, `idempotency_keys`. A non-reversible credential digest column on `accounts` and key/invite representation (as node properties or dedicated columns) are introduced by the plan; no destructive change to existing data.
- **The dev header stand-in is retired for principal trust**: it may remain available only under an explicit test/dev flag for the Vitest suites, and MUST NOT resolve a principal in production configuration.
- **Audit append-only constraints** (DB triggers blocking UPDATE/DELETE) already exist and are reused for security events; erasure of an account's PII is handled by the GDPR epic via crypto-shred, not by deleting audit rows.
- **Rate limiting** for auth endpoints uses the baseline HTTP limiter from the observability/rate-limit floor work; if unavailable, this epic ships a minimal per-account/per-IP attempt counter as an interim, made durable when the shared store lands.
- **Bootstrapping**: the first account/owner of a workspace is created via a registration/seed path so a workspace is never permanently locked out; last-owner protection (FR-025) prevents accidental lockout thereafter.
