# Feature Specification: Fine-Grained Authorization — Per-node/edge RBAC & Effective-Permission Preview

**Feature Branch**: `056-finegrained-rbac`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Lens-D grant edges + Bucket-2 effective-permission + the created_by caveat: per-node/per-edge RBAC via GRANT EDGES (permissions ARE edges; effective permission = inbound traversal; subtree grants fall out for free); an effective-permission preview/explain API; and FIX the created_by ownership hole so writes go through ownership-aware checks instead of coarse role gates."

## User Scenarios & Testing *(mandatory)*

<!--
  Per-node/edge fine-grained authorization for NovaFlow. Today authorization is purely role-coarse:
  any workspace member can read and (via PATCH /v1/nodes/:id, routes.ts:77) edit ANY node, because
  the `nodes` table has no creator column and write routes call only the coarse `assertCan('node:update')`,
  never the ownership-aware `assertCanModifyNode` that already exists in policy.ts:56. This epic makes
  permissions first-class graph citizens (grant edges), exposes an explain/preview surface, and closes
  the ownership hole. Depends on Epic 041 (real auth foundation — the server resolves the real Principal
  and loads role from workspace_members, so we can stop trusting the client x-role header).
-->

### User Story 1 - Close the created_by ownership hole (Priority: P1)

As a workspace member, the work I create is mine to edit, and another ordinary member cannot silently
overwrite my node just because we share a workspace. The system records who created each node and lets
only the creator (or an administrator) modify or delete it, unless they have been explicitly granted
write access.

**Why this priority**: This is an active security defect, not a new feature. Constitution Art. III says
per-node ownership MUST be enforced where relied upon, "not merely modeled." Today any member can edit
any node; every grant-edge feature below is meaningless while this baseline leak exists, so it ships first
and is independently valuable on its own.

**Independent Test**: Create a node as member A, then attempt `PATCH`/`DELETE` of that node as member B
(same workspace, same role). The write must be refused with a machine-readable forbidden error, while the
same write by A and by an org_admin succeeds. Fully testable without any grant-edge work.

**Acceptance Scenarios**:

1. **Given** member A created node N, **When** A updates N, **Then** the update succeeds and N records A
   as its creator.
2. **Given** member A created node N, **When** a different member B (no grant) updates or deletes N, **Then**
   the request is refused with a machine-readable `FORBIDDEN` error and N is unchanged.
3. **Given** member A created node N, **When** an org_admin updates or deletes N, **Then** the request
   succeeds (administrators retain blanket modify rights).
4. **Given** a node created before this feature (no recorded creator), **When** any member attempts to edit
   it, **Then** the system applies the documented backfill default (treats it as workspace-administered:
   only org_admin+ may modify) rather than silently allowing all members.
5. **Given** member A created node N, **When** A reads N back, **Then** the response exposes the recorded
   creator so the UI can show ownership.

---

### User Story 2 - Grant a specific person access to a specific node (Priority: P1)

As a node owner or administrator, I can grant another member a specific permission level (read, comment,
write, or admin) on one node, and the recipient immediately gains exactly that access — no more, no less.
The grant is itself an edge in the graph, so it is visible, auditable, and revocable like any relationship.

**Why this priority**: This is the core capability of the epic — fine-grained sharing of a single resource,
the most common real-world need ("let Bob edit this one doc"). It is independently demonstrable and
delivers value with no subtree or preview machinery.

**Independent Test**: As owner A, create a write grant edge from member B to node N. Verify B can now edit
N (previously forbidden by Story 1), B still cannot edit a sibling node M with no grant, and revoking the
grant removes B's write access.

**Acceptance Scenarios**:

1. **Given** member B has no access to node N owned by A, **When** A creates a `read` grant from B to N,
   **Then** B can read N but cannot modify it.
2. **Given** member B has a `write` grant on N, **When** B updates N, **Then** the update succeeds.
3. **Given** member B has a `write` grant on N, **When** B attempts to modify sibling node M (no grant),
   **Then** the request is refused with `FORBIDDEN`.
4. **Given** member B has a `write` grant on N, **When** the grant is revoked, **Then** B's write access to
   N is removed on the next request.
5. **Given** a member who does not themselves hold a level on N tries to grant it (privilege escalation),
   **When** they create the grant, **Then** the request is refused — a grantor cannot confer access they lack.
6. **Given** a grant targets a node in a different workspace, **When** it is created, **Then** the request
   is refused (workspace isolation, Art. II).

---

### User Story 3 - Subtree grants via containment edges (Priority: P2)

As an administrator, I can grant a permission on a container node (an epic, project, or doc folder) and
have that permission flow to everything contained within it, so I do not have to grant access to each
child individually. Because effective permission is computed by inbound traversal, subtree grants require
no special storage — they fall out of the graph walk over containment edges.

**Why this priority**: This is the high-leverage convenience that makes grant edges scale to real
projects, but it builds on Story 2's grant mechanism and the explain engine, so it follows them.

**Independent Test**: Grant member B `read` on epic E, where tasks T1 and T2 are connected to E by
`part_of`/`child_of` edges. Verify B can read T1 and T2 transitively, that a task NOT contained by E
remains unreadable, and that adding a new child later is immediately covered.

**Acceptance Scenarios**:

1. **Given** task T is `part_of` epic E and member B has a `read` grant on E, **When** B reads T, **Then**
   the read succeeds via the inherited subtree grant.
2. **Given** B has a `read` grant on E, **When** a new task T3 is later added `part_of` E, **Then** B can
   read T3 without any new grant.
3. **Given** B has `read` (not `write`) on E, **When** B attempts to modify child task T, **Then** the
   request is refused — inherited level is not silently elevated.
4. **Given** a containment cycle exists among nodes, **When** effective permission is computed, **Then**
   traversal terminates and returns a result without looping (graph-integrity invariant, Art. I).
5. **Given** task U is NOT contained by E, **When** B (granted only on E) reads U, **Then** the read is
   refused.

---

### User Story 4 - Effective-permission preview & explain API (Priority: P2)

As an administrator (or a member auditing their own access), I can ask the system "what can principal P do
on node N, and why?" and receive the computed effective permission level plus a human-readable explanation
of which grant, ownership fact, or role rule produced it. This is the unbuilt roadmap-019 deliverable —
today only enforcement (`can`/`assertCan`/`canReadNode`) exists, with zero preview/explain surface.

**Why this priority**: Explainability turns an opaque permission lattice into something administrators can
trust and debug; it is required for the Admin Console (effective-permission preview deliverable) but is not
needed to make enforcement correct, so it sits at P2 after enforcement works.

**Independent Test**: With Stories 1–3 in place, call the explain endpoint for (principal B, node T) where
B has a subtree read grant via epic E and is not the owner. The response must report effective level
`read` and cite the specific grant edge and the containment path that produced it.

**Acceptance Scenarios**:

1. **Given** member B owns node N, **When** an admin previews B's permission on N, **Then** the result is
   the highest applicable level (admin/owner) and the explanation cites ownership.
2. **Given** B has a subtree `read` grant via epic E, **When** the explain endpoint is queried for (B, child
   task T), **Then** it returns level `read` and cites the originating grant edge plus the containment path.
3. **Given** B has no grant and is not the owner, **When** the explain endpoint is queried for (B, N),
   **Then** it returns the role-default level and cites the role rule, or `none` with an explanation if no
   access applies.
4. **Given** an org_admin previews permissions for any principal, **When** they query the endpoint, **Then**
   it succeeds; **but** a plain member querying *another* principal's effective permission is refused.
5. **Given** the explained node lives in another workspace, **When** the endpoint is queried, **Then** it
   refuses (no cross-workspace leakage of permission facts).
6. **Given** two grants of different levels apply to the same (principal, node), **When** effective
   permission is computed, **Then** the system returns the *most permissive* level and the preview reflects
   that resolution rule deterministically.

---

### User Story 5 - Grant on edges, and grant to a group (Priority: P3)

As an administrator, I can grant a permission whose subject is a group (team) node rather than a single
person — so every member connected to that team inherits the grant — and I can scope a grant to a specific
relationship (edge) where the product needs edge-level control. Group membership and the grant are both
edges, so deprovisioning a person from a team revokes their inherited access with no extra bookkeeping.

**Why this priority**: Group-addressed and edge-scoped grants are powerful but are an extension of the
single-person/single-node model in Stories 2–4 and serve fewer immediate use cases, so they ship last.

**Independent Test**: Grant team T `read` on epic E; verify a person who is a member of T can read E, then
remove that person from T and verify their access disappears — without touching the grant itself.

**Acceptance Scenarios**:

1. **Given** person P is a member of team T and team T has a `read` grant on epic E, **When** P reads E,
   **Then** the read succeeds via group inheritance.
2. **Given** P loses their membership edge to team T, **When** P reads E, **Then** the read is refused
   (revocation by edge removal, no grant change needed).
3. **Given** an edge X exists and an admin grants a member `read` scoped to edge X, **When** that member
   reads X, **Then** access is allowed for X only and not for unrelated edges.
4. **Given** a person has both a direct personal grant and a weaker group grant on the same node, **When**
   effective permission is computed, **Then** the most permissive of the two applies (Story 4 rule extends
   to group grants).

---

### Edge Cases

- **Pre-existing nodes without a recorded creator**: backfill assigns no individual owner; such nodes are
  treated as workspace-administered (only org_admin+ may modify) until an explicit grant or re-ownership
  occurs — never "open to all members."
- **Self-grant / redundant grant**: granting a permission the principal already holds (via ownership or
  role) is a no-op success and must not raise the effective level above what was requested.
- **Conflicting grants**: when multiple grants of different levels apply, the most-permissive-wins rule is
  deterministic and identical between enforcement and the explain preview (they must never disagree).
- **Containment cycles**: traversal that computes inherited grants must detect cycles and terminate (Art. I
  forbids stored cycles but the runtime walk must still be cycle-safe).
- **Deep / wide subtrees**: effective-permission computation over a large container must complete within the
  performance budget (SC) and must not traverse outside the workspace.
- **Revocation timing**: a revoked grant takes effect on the next authorization decision; in-flight
  requests already authorized are not retroactively voided.
- **Grant to a non-existent or deleted subject/target**: refused with a precise, machine-readable error
  (never a 500), per Art. IX.
- **Grantor downgrade**: if a grantor's own access is later reduced below what they granted, existing grants
  remain until revoked, but the grantor can no longer issue equal-or-higher grants.
- **Delete vs. modify**: deleting a node requires at least the same level as modifying it (write/admin);
  a `comment`-level grant never permits structural deletion.
- **Cross-workspace subject**: a grant whose subject principal belongs to another workspace is refused.

## Requirements *(mandatory)*

### Functional Requirements

#### Ownership (close the created_by hole)

- **FR-001**: The system MUST persist, for every node, the identity of the account that created it
  (a durable creator attribute on the node), set automatically at creation time from the resolved
  Principal and never client-supplied.
- **FR-002**: Node read responses MUST expose the recorded creator so clients can display and reason about
  ownership.
- **FR-003**: The system MUST route every node modification (update) and deletion through an
  ownership-aware authorization check (modify-node policy), replacing the coarse role-only gate currently
  applied to `PATCH`/`DELETE`.
- **FR-004**: A node's creator MUST be able to modify and delete their own node; an ordinary member who is
  neither creator nor grantee MUST NOT be able to modify or delete another member's node.
- **FR-005**: An administrator (org_admin or higher) MUST retain the ability to modify and delete any node
  in their workspace, independent of creator.
- **FR-006**: For nodes lacking a recorded creator (pre-existing data), the system MUST apply a documented
  backfill default that treats them as workspace-administered (org_admin+ only), never as member-open.
- **FR-007**: The ownership check MUST enforce workspace isolation: a creator in workspace A has no modify
  rights over an identically-named resource in workspace B.

#### Grant edges (permissions ARE edges)

- **FR-008**: The system MUST represent every fine-grained permission as a grant edge in the graph,
  connecting a subject (a person or group node) to a target (a node or, where supported, an edge) and
  carrying the granted permission level.
- **FR-009**: The system MUST support an ordered set of permission levels — at minimum `read`, `comment`,
  `write`, and `admin` — where each higher level subsumes the capabilities of the levels beneath it.
- **FR-010**: Users with sufficient authority MUST be able to create a grant edge that gives a named
  subject a specified level on a specified target.
- **FR-011**: Users with sufficient authority MUST be able to revoke a grant by removing its edge, after
  which the conferred access is gone on the next authorization decision.
- **FR-012**: The system MUST refuse a grant whose grantor does not themselves hold at least the level
  being granted on the target (no privilege escalation through granting).
- **FR-013**: The system MUST refuse any grant that crosses workspace boundaries (subject, target, or
  grantor in a different workspace), and grant edges MUST carry `workspace_id` like every other row.
- **FR-014**: Grant creation and revocation MUST be recorded in the append-only audit log with grantor,
  subject, target, and level (Art. V), and MUST be idempotent under an `Idempotency-Key` so a retried
  grant produces exactly one edge (Art. VI).

#### Effective permission = inbound traversal (incl. subtree & group)

- **FR-015**: The system MUST compute a principal's effective permission on a target as the most permissive
  result of: ownership, role-default ability, direct grant edges to the principal, group grants reached via
  the principal's membership edges, and subtree grants reached by traversing containment edges
  (`part_of`/`child_of`) inbound to the target.
- **FR-016**: Subtree inheritance MUST require no per-child storage — a grant on a container automatically
  applies to all current and future descendants reachable by containment edges.
- **FR-017**: When multiple applicable grants confer different levels, the system MUST resolve to the
  single most permissive level, deterministically.
- **FR-018**: Effective-permission traversal MUST be cycle-safe (terminating) and MUST never traverse
  outside the principal's workspace.
- **FR-019**: Enforcement of reads, modifications, deletions, and (where applicable) edge operations MUST
  use this effective-permission computation, so granted access actually unlocks the corresponding
  operations.
- **FR-020**: A `read`/`comment` grant MUST NOT permit modification, and modification-or-delete MUST
  require at least `write`; deletion MUST never be permitted at `comment` level.

#### Preview / explain API

- **FR-021**: The system MUST provide an API to compute and return a principal's effective permission level
  on a given target without performing the action (a dry-run preview).
- **FR-022**: The preview/explain result MUST include a human-readable explanation citing the specific
  cause(s) of the effective level — the originating grant edge(s), the containment/group path traversed,
  the ownership fact, or the role rule.
- **FR-023**: The explain result MUST be consistent with actual enforcement — a level reported as granting
  an action MUST allow that action, and vice versa (preview and enforcement never disagree).
- **FR-024**: An administrator MUST be able to preview the effective permission of any principal in their
  workspace; a non-admin principal MUST be able to preview only their own effective permission, not
  another principal's.
- **FR-025**: The preview/explain API MUST refuse to disclose permission facts about targets in other
  workspaces.
- **FR-026**: All authorization refusals (failed modify, refused grant, refused preview) MUST return
  machine-readable error codes within the `{ data, meta }` envelope and MUST never return a 500 for a
  well-formed but unauthorized request (Art. IX).

#### Server authority & swap point

- **FR-027**: All effective-permission decisions MUST be made by the server from membership and grant data,
  never derived from a client-supplied role/claims header; client-side levels drive UI affordances only
  (Art. III; depends on Epic 041's real Principal resolution).

### Key Entities *(include if feature involves data)*

- **Node (existing, extended)**: a graph entity (task, doc, goal, person, team, etc.). Extended with a
  durable **creator** attribute (the account that created it) used by the ownership check. Carries
  `workspace_id`.
- **Grant edge (new edge type, working name `granted_access`)**: an edge whose **from** is a *subject*
  (a person node or a team/group node) and whose **to** is a *target* (a node, or an edge reference where
  edge-level grants apply). Property: **level** ∈ {`read`, `comment`, `write`, `admin`}. Carries
  `workspace_id`, grantor, and creation metadata. Permissions ARE edges — listed, audited, and revoked like
  any relationship.
- **Containment edges (existing)**: `part_of` / `child_of` edges define the subtree over which a grant on a
  container flows inbound to descendants. No new storage; reused for inheritance.
- **Membership edges (existing)**: the person↔team relationship (team/group nodes plus `workspace_members`)
  over which group grants are inherited; removing membership revokes inherited access.
- **Principal (existing)**: `{ accountId, workspaceId, role }` resolved by the server (Epic 041). The
  subject of every effective-permission computation.
- **Effective-permission result (new, computed)**: a derived value `{ level, explanation[] }` returned by
  the preview/explain API — never stored; recomputed from the graph on each call.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of node update and delete requests by a non-creator, non-admin member with no applicable
  grant are refused (zero unauthorized edits succeed) — closing the current "any member edits any node"
  hole.
- **SC-002**: A node's creator and any org_admin succeed on 100% of valid modify/delete requests to that
  node (no false denials for legitimate owners/admins).
- **SC-003**: Granting a member `write` on a single node enables exactly that node's modification and no
  other node's, verified across at least one granted and one non-granted sibling (precision = 1.0, no
  over-grant leakage).
- **SC-004**: A subtree grant on a container with N descendants grants access to 100% of current
  descendants and to descendants added afterward, with zero per-child grant records created.
- **SC-005**: The explain API's reported level matches actual enforcement for 100% of sampled
  (principal, target) pairs across ownership, direct-grant, subtree-grant, group-grant, and role-default
  cases (preview/enforcement agreement = 100%).
- **SC-006**: No grant or preview can read or affect a node or principal in another workspace
  (cross-workspace leakage attempts = 0 successes).
- **SC-007**: A grantor cannot create a grant exceeding their own effective level on the target in 100% of
  escalation attempts (privilege-escalation success rate = 0).
- **SC-008**: Effective-permission computation (and the explain call) for a target within a subtree of up
  to 1,000 nodes returns within an interactive latency budget (under ~200 ms server-side at p95) and always
  terminates, including on containment cycles.
- **SC-009**: Every grant create/revoke produces exactly one audit entry and one edge under retry with the
  same `Idempotency-Key` (exactly-once = 100%).

## Assumptions

- **Epic 041 is delivered first**: the server resolves a real `Principal` and loads role from
  `workspace_members`, so authorization no longer trusts the client `x-role` header. This epic builds on
  that authority and does not re-implement authentication.
- **Permission levels**: `read < comment < write < admin` is the chosen ordered ladder; `admin` on a node
  permits granting/revoking on that node and deleting it. This is the default unless product later refines
  it.
- **Conflict resolution**: when multiple grants apply, **most-permissive-wins** is the chosen deterministic
  rule (rather than most-specific or deny-overrides), matching the "subtree grants fall out for free"
  framing.
- **Backfill default**: nodes created before the creator column existed are treated as workspace-administered
  (org_admin+ only modify), the safe default; an explicit re-ownership/grant flow can reassign them and is
  out of scope for this epic.
- **Grant edge type**: a new system edge type (working name `granted_access`) is introduced; node-level
  grants ship in P1–P2 (and subtree in P2), edge-level grants are the P3 extension.
- **Group grants** rely on team/group nodes and membership edges; where group/team modeling is incomplete,
  the single-person grant path (Story 2) is the guaranteed-shippable MVP and group grants degrade to "no
  group resolves" rather than failing.
- **Reads today are role-open for members**: this epic adds *restriction-by-grant* primarily for write
  paths first (ownership) and for explicitly-scoped reads (the guest/share scope already exists); broadening
  read enforcement to deny-by-default for all members is governed by the share-scope work and is not forced
  by this epic beyond the grant/subtree mechanics described.
- **Performance**: subtrees are bounded by realistic project sizes (low thousands of nodes); pathological
  graphs beyond that may exceed the interactive budget and are out of scope for the SC.
- **Safety invariant (Art. I)**: this feature is guarded by a named invariant — *effective-permission
  preview and enforcement always agree, and no grant ever raises a principal's access above the grantor's
  own effective level or across a workspace boundary* — proven by an invariant test suite.
