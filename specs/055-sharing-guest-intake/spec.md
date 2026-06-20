# Feature Specification: Sharing, Guest Portals & Public Intake

**Feature Branch**: `055-sharing-guest-intake`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-1 public share + Bucket-2 intake/guest + Lens-C/E links/embeds: a shares table + POST/GET /v1/shares + token resolver + Share button backed by the leak-proof ShareScope.forShare; scoped GUEST portals (read + comment); PUBLIC intake forms → mapped nodes with an optional workflow trigger; public NovaQL-backed embeds (plan-gated, leak-proof via share-scope)."

## User Scenarios & Testing *(mandatory)*

<!--
  These stories take NovaFlow's existing, tested-but-unexposed primitives — the leak-proof
  ShareScope.forShare builder, NovaQL query execution, the workflow engine, and the audit ledger —
  and make them reachable by people OUTSIDE the workspace (anonymous public viewers, named guests,
  anonymous submitters) for the first time. Today every route 401s for anyone without a principal
  (guards.ts:8-10), no read route enforces any read-scope, and no anonymous write path exists.
  Each story is an independent slice that can ship and be demoed on its own.
-->

### User Story 1 - Create a read-only public share link for a set of nodes (Priority: P1)

A workspace member selects one or more nodes (e.g. a project epic and its tasks) and creates a
public share. The system returns an unguessable link. Anyone with the link — including people with no
NovaFlow account — can open it in a browser and read exactly the shared nodes and the edges among
them, and nothing else in the workspace. The member can revoke the link at any time, after which it
stops working.

**Why this priority**: This is the smallest end-to-end slice that turns the already-built, leak-proof
`ShareScope.forShare` builder into a visible product, and it establishes the two foundations every
other story reuses: the `shares` table with an unguessable token, and a public, principal-less request
path that resolves a token into a read-scope. Without it nothing else in this epic can exist.

**Independent Test**: Create a share over node A (which the sharer can read) via the authenticated
Share action, open the returned link in an unauthenticated context, confirm node A and its in-scope
edges are returned and that a sibling node B not in the share is NOT returned, then revoke and confirm
the link now fails with a machine-readable error.

**Acceptance Scenarios**:

1. **Given** a member who can read nodes A and B, **When** they create a share scoped to {A}, **Then** the system returns a share with an unguessable token and a resolvable public URL, and records an audit entry naming the sharer, the scope, and the action.
2. **Given** a valid share token scoped to {A}, **When** an unauthenticated client resolves it and reads the shared content, **Then** it receives node A and only the edges whose both endpoints are in scope, and it does NOT receive node B or any other workspace node.
3. **Given** a member attempts to share a node they cannot read, **When** the share is built, **Then** that node is silently excluded from the scope (the share can never contain a node the sharer cannot read), and if the resulting scope is empty the request is rejected with a validation error (never a 500).
4. **Given** a valid share, **When** the owner or a workspace admin revokes it, **Then** subsequent resolutions of that token fail with a machine-readable `SHARE_REVOKED`/`SHARE_NOT_FOUND` error and no node data is returned.
5. **Given** a share with an expiry set, **When** the expiry passes, **Then** resolution fails with `SHARE_EXPIRED` and returns no node data.

---

### User Story 2 - Guest portal: scoped read + comment with a named guest token (Priority: P2)

A member invites an external collaborator (a client, a contractor) to a specific subgraph as a GUEST.
The guest receives a link carrying a guest token. The guest can read the in-scope nodes and edges and
can add comments to in-scope nodes, but cannot read anything outside the scope and cannot create,
edit, delete, or link other nodes. Comments the guest leaves are attributed to the guest identity and
appear to workspace members.

**Why this priority**: Read-only sharing (P1) proves the scope and token mechanism; the guest portal
adds the first WRITE capability from outside the workspace and the first cross-route read-scope
enforcement (today node/edge/query routes enforce none). It is gated behind P1 because it reuses P1's
token resolver and share-scope, and adds the comment-node surface and the `guest` role branch in
`policy.ts:44` that is currently unreachable over HTTP.

**Independent Test**: Issue a guest token scoped to {A}, as the guest read A successfully, post a
comment on A successfully, attempt to read out-of-scope node B and confirm it is denied, attempt to
edit/delete A and confirm it is denied, then confirm a workspace member sees the guest's comment
attributed to the guest.

**Acceptance Scenarios**:

1. **Given** a member with read access to A, **When** they invite a guest scoped to {A}, **Then** the system issues a guest token bound to that scope and a guest identity, distinct from any logged-in principal, and records an audit entry.
2. **Given** a valid guest token scoped to {A}, **When** the guest reads A, **Then** A is returned; **When** the guest reads out-of-scope B, **Then** the request is denied with `FORBIDDEN`/`OUT_OF_SCOPE` and no data leaks.
3. **Given** a valid guest token scoped to {A}, **When** the guest posts a comment on A, **Then** a Comment node is created, linked to A by a `comment_on` edge, attributed to the guest identity, and an audit entry is recorded.
4. **Given** a valid guest token scoped to {A}, **When** the guest attempts to update, delete, or link A, or comment on an out-of-scope node, **Then** the action is denied with a machine-readable error and no mutation occurs.
5. **Given** a guest comment exists, **When** a workspace member reads A, **Then** they see the comment attributed to the guest identity.

---

### User Story 3 - Public intake form → mapped node with optional workflow trigger (Priority: P2)

An admin publishes a public intake form (a defined set of fields mapped to node properties). The form
has a public URL with an intake token. An anonymous person — with no account — fills in and submits
the form. The system validates the submission, creates a node of the configured type in the target
workspace with the mapped properties, optionally fires a configured workflow, and shows the submitter
a confirmation. Submissions are rate-limited and abuse-controlled so the public endpoint cannot be
flooded.

**Why this priority**: This is the first anonymous WRITE path into the system — the single highest-risk
surface in the epic, because today every route 401s for anonymous callers (`guards.ts:8-10`) and there
is no HTTP rate limiter. It depends on the token + abuse-control mechanism (epics 041/043) being in
place first. It is co-equal with the guest portal in priority but isolated because its trust boundary
(fully anonymous, no identity at all) is the most dangerous and must be the most defended.

**Independent Test**: Publish an intake form mapping {title, description} onto a `task` node, submit it
anonymously, confirm a `task` node appears in the workspace with the mapped values and a marker that it
came from intake, confirm a confirmation response is returned, confirm a configured workflow fired,
and confirm that exceeding the per-token submission rate returns `429` rather than creating nodes.

**Acceptance Scenarios**:

1. **Given** a published intake form mapping fields to a node type, **When** an anonymous client submits valid field values, **Then** a node of the configured type is created in the form's workspace with the mapped properties, marked as intake-originated and attributed to a system/intake actor (never a forged member identity), and an audit entry is recorded.
2. **Given** an intake form with an attached workflow trigger, **When** a valid submission creates a node, **Then** the configured workflow is enqueued/fired exactly once for that submission.
3. **Given** an anonymous client, **When** it submits values that fail field validation (missing required field, wrong type, oversized payload), **Then** the request is rejected with a precise machine-readable validation error and no node is created (never a 500).
4. **Given** an anonymous client that submits faster than the configured limit, **When** it exceeds the per-form/per-source rate limit, **Then** further submissions are rejected with `429` `RATE_LIMITED` and create no nodes.
5. **Given** a submission carrying the same idempotency key as a prior submission, **When** it is retried, **Then** exactly one node is created (the retry produces no duplicate).
6. **Given** an intake form that has been unpublished/closed, **When** an anonymous client submits, **Then** the request is rejected with `INTAKE_CLOSED` and no node is created.

---

### User Story 4 - Public NovaQL-backed embed (plan-gated, leak-proof) (Priority: P3)

A member creates an embeddable, read-only view backed by a saved NovaQL query (e.g. a public roadmap
or status board) and copies an embed snippet. Anyone viewing the page where it is embedded sees live,
query-driven results — but the results are restricted to the share's scope, so the embed can never
surface a node outside the explicitly shared set, and the feature is only available on plans that
include it.

**Why this priority**: This is a growth/monetization layer (Lens E) built entirely on top of the
share-scope + token + public-resolution machinery from P1, plus NovaQL execution which already exists.
It is lowest priority because it is the most optional and depends on plan entitlements; it ships after
the read, guest, and intake surfaces are proven safe.

**Independent Test**: On an entitled plan, create an embed backed by a NovaQL query over a scoped node
set, load the embed anonymously and confirm results contain only in-scope nodes even when the query
would otherwise match out-of-scope nodes; then on a non-entitled plan confirm the embed is refused
with a `PLAN_REQUIRED` error.

**Acceptance Scenarios**:

1. **Given** an entitled workspace and a member who can read the scope nodes, **When** they create a NovaQL-backed embed scoped to {A,…}, **Then** an embed token + snippet is returned and an audit entry is recorded.
2. **Given** a valid embed token, **When** an anonymous client loads it, **Then** the NovaQL query is executed and the result set is filtered to the share scope so only in-scope nodes are returned, even if the raw query matches out-of-scope nodes.
3. **Given** a workspace whose plan does not include public embeds, **When** a member tries to create an embed, **Then** the request is rejected with `PLAN_REQUIRED` and no embed is created.
4. **Given** a NovaQL query with a syntax error, **When** an embed is created or resolved, **Then** a precise `PARSE_ERROR` with line/column is returned, never a 500.

---

### Edge Cases

- **Sharer loses access after sharing**: a node is removed from the sharer's visibility (role change, node deleted) after a share is created — resolution MUST re-check against the live scope and never serve a node the share no longer legitimately covers; a deleted node is omitted, not 500.
- **Cross-workspace leakage attempt**: a token from workspace A MUST never resolve any node in workspace B; the resolver carries the share's `workspace_id` and all reads are workspace-scoped.
- **Edge endpoint partially in scope**: an edge is returned only when BOTH endpoints are in the share scope; an edge to an out-of-scope node is omitted (it must not even reveal the existence/id of the out-of-scope endpoint).
- **Token guessing / brute force**: tokens are high-entropy and unguessable; repeated invalid-token resolutions from a source are rate-limited and never distinguish "wrong token" from "revoked/expired" in a way that aids enumeration.
- **Empty scope**: creating a share/guest/embed whose effective (post-leak-filter) scope is empty is rejected with a validation error rather than producing a useless or surprising open link.
- **Guest comment on a node that is later removed from scope**: existing guest comments remain attributed and visible to members; the guest can no longer add new comments to the now-out-of-scope node.
- **Intake payload abuse**: oversized bodies, deeply nested JSON, or unmapped/extra fields are rejected by boundary validation; mapped fields are the only ones written to node properties (no property injection).
- **Intake workflow runaway**: a workflow fired by intake runs under the existing quota-bound, isolated sandbox; a runaway is killed/quarantined and never starves the request path.
- **Revocation race**: a resolution in flight when a share is revoked MUST NOT complete with data after revocation is committed; revocation is durable, not in-memory.
- **Idempotent intake retries across reconnect**: an anonymous submitter that retries with the same idempotency key produces exactly one node and one workflow firing.
- **Server-side scope authority**: the public client cannot widen its own scope by tampering with the request; scope comes from the resolved token row on the server, never from client input.

## Requirements *(mandatory)*

### Functional Requirements

**Shares table, tokens & resolution (foundation)**

- **FR-001**: System MUST persist shares durably in a `shares` store, each row carrying `workspace_id`, the creating principal, a high-entropy unguessable token, a kind (`public_read`, `guest`, `intake`, `embed`), an explicit scope, optional expiry, and a revoked/active state.
- **FR-002**: System MUST provide an authenticated `POST /v1/shares` to create a share and `GET /v1/shares` (and per-id read) to list/inspect shares the caller is permitted to see, all returning the `{ data, meta }` envelope.
- **FR-003**: System MUST build a share's node scope via the leak-proof `ShareScope.forShare(sharer, policy, nodes)` builder so a share can NEVER contain a node the sharer cannot read.
- **FR-004**: System MUST reject creation of any share whose effective (post-leak-filter) scope is empty with a machine-readable validation error, never a 500.
- **FR-005**: System MUST provide a public token resolver, reachable WITHOUT a logged-in principal, that maps a token to its workspace, kind, and scope, and rejects unknown, revoked, or expired tokens with distinct machine-readable codes (`SHARE_NOT_FOUND`, `SHARE_REVOKED`, `SHARE_EXPIRED`).
- **FR-006**: System MUST allow the share owner or a workspace admin to revoke a share, and revocation MUST be durable so that subsequent resolutions immediately fail; in-memory-only revocation is NOT acceptable.
- **FR-007**: System MUST treat the resolved token row on the SERVER as the sole authority for scope; scope values supplied by the public client MUST be ignored.

**Read-scope enforcement (Story 1 & 2)**

- **FR-008**: System MUST enforce read-scope on every node-read served through a public/guest token so only in-scope node ids are returned.
- **FR-009**: System MUST return an edge through a share/guest token only when BOTH endpoints are within the scope; out-of-scope endpoints and edges MUST NOT be revealed.
- **FR-010**: System MUST guarantee that no public/guest/embed resolution ever returns data from a different `workspace_id` than the share's.
- **FR-011**: System MUST re-validate scope against live data at resolution time so a node that has since been deleted or moved out of the sharer's legitimate visibility is omitted rather than served or erroring.

**Guest portal (Story 2)**

- **FR-012**: System MUST issue a guest token bound to a scope and a distinct guest identity that is separate from any logged-in member principal and from the anonymous public reader.
- **FR-013**: Guests MUST be able to read in-scope nodes and edges and MUST be able to add comments to in-scope nodes; guests MUST NOT be able to create non-comment nodes, update, delete, or link nodes, or read out-of-scope content.
- **FR-014**: System MUST represent a guest comment as a Comment node linked to its target node by a `comment_on` edge, attributed to the guest identity, and visible to workspace members.
- **FR-015**: System MUST record an audit entry for guest invitation and for every guest comment.

**Public intake (Story 3)**

- **FR-016**: System MUST allow an admin to define and publish an intake form that maps a set of validated input fields onto a target node type and target workspace, with an optional workflow trigger.
- **FR-017**: System MUST expose a public intake submission path reachable by a fully anonymous caller (no principal), the only such write path, gated by an intake token.
- **FR-018**: System MUST validate every intake submission at the boundary (required fields, types, max sizes) and reject invalid or oversized submissions with precise machine-readable errors and no node creation, never a 500.
- **FR-019**: System MUST create exactly one node of the configured type per valid submission, writing ONLY the mapped fields to node properties (no client-controlled property injection), marked as intake-originated and attributed to a system/intake actor rather than any forged member identity.
- **FR-020**: System MUST, when a form has a workflow trigger, fire that workflow exactly once per created node, executing it in the existing isolated, quota-bound sandbox so a runaway cannot starve the request path.
- **FR-021**: System MUST rate-limit the public intake endpoint per form and per source and reject excess submissions with `429` `RATE_LIMITED` using a durable/shared counter, not an in-memory one.
- **FR-022**: System MUST honor an `Idempotency-Key` on intake submissions so a retried submission produces exactly one node and at most one workflow firing.
- **FR-023**: System MUST reject submissions to an unpublished/closed form with `INTAKE_CLOSED` and create no node.

**Public embeds (Story 4)**

- **FR-024**: System MUST allow creation of a public, read-only embed backed by a saved NovaQL query and scoped to a share scope, returning an embed token + snippet.
- **FR-025**: System MUST execute the embed's NovaQL query at resolution and filter the result set to the share scope so the embed can NEVER surface a node outside the scope, even if the query matches it.
- **FR-026**: System MUST gate public embed creation behind a plan entitlement and reject creation on a non-entitled plan with `PLAN_REQUIRED`.
- **FR-027**: System MUST return precise NovaQL `PARSE_ERROR` (line/column) for malformed queries at embed create/resolve time, never a 500.

**Cross-cutting safety, audit & abuse control**

- **FR-028**: System MUST issue tokens with sufficient entropy to be unguessable and MUST rate-limit invalid-token resolution attempts per source to deter enumeration, without revealing whether a token was never valid vs. revoked/expired in a way that aids enumeration.
- **FR-029**: System MUST record an audit entry for share creation, revocation, intake submission (node created), and embed creation, each naming the actor (member, guest identity, or intake/system actor) and the affected scope/node.
- **FR-030**: System MUST keep the public/guest/intake/embed surfaces principal-distinct: a public/guest/intake token MUST NOT be usable as, or escalate to, a logged-in member principal or any action beyond its kind's allowance.
- **FR-031**: System MUST never blank-screen the public viewer on error: an invalid/revoked/expired token or a query error MUST render a clear message via the public surface, mapped from a machine-readable code.

### Key Entities *(graph model)*

- **Share (record, not a graph node)**: a durable row keyed by `workspace_id` with `id`, high-entropy `token`, `kind` (`public_read` | `guest` | `intake` | `embed`), `created_by`, `scope` (explicit node-id set and/or saved NovaQL query reference), optional `expires_at`, `revoked_at`/active flag, and timestamps. The leak-proof boundary object derived from it is the `ShareScope` (the in-scope id set).
- **Guest identity**: an external, scope-bound principal kind distinct from a member `Principal` and from the anonymous public reader; carries no workspace role beyond read+comment within its scope.
- **Comment node** (node type `comment`): created by guests (and members), holding comment body content; linked to its subject via a `comment_on` edge; attributed to its author identity. Reverse-traversal of `comment_on` yields a node's comments.
- **`comment_on` edge** (edge type): connects a Comment node to the node it comments on; both endpoints must be in-scope for a guest action.
- **Intake form (definition)**: configuration owned by a workspace describing input fields, their validation, the mapping to a target node `type` and properties, optional workflow trigger reference, and a published/closed state; surfaced via an `intake` Share token.
- **Intake-originated node**: a normal graph node (e.g. type `task`) created from a submission, carrying a marker that it came from intake and attributed to a system/intake actor; participates in the graph like any other node.
- **Embed (definition)**: an `embed`-kind Share referencing a saved NovaQL query plus a share scope, gated by a plan entitlement.

### Dependencies on prior epics

- **041 / 043** (token mechanism, rate-limiting, abuse controls): REQUIRED before the anonymous intake and public surfaces ship — no anonymous POST path or HTTP limiter exists today.
- **041** (real auth / principal resolution): provides the swap point so guest/intake/embed tokens are resolved as principal-distinct identities, never the dev `x-role` header.
- **042** (audit trail): the append-only ledger records each share/intake mutation (creation, revocation, intake-created node, embed creation) as a durable trail entry.
- **050** (guest read+COMMENT model): provides the collaboration/comments model the guest principal extends — in-scope read plus the ability to add a comment.
- **056** (per-node read-scope / authorization enforcement): guest/embed reads are confined so a share never leaks an unseen node. This epic provisions its OWN durable stores (shares, revocation, intake idempotency, rate counters) per the constitution's durability requirement.
- **060** (plan entitlements): gates the public embed feature.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A workspace member can create a public read-only share and obtain a working link in under 30 seconds, and an unauthenticated viewer can open it and read the shared content without any account.
- **SC-002**: In 100% of resolution attempts, no node outside the share scope and no node from another workspace is ever returned (zero cross-scope/cross-tenant leaks), verified by the leak-proof invariant test.
- **SC-003**: Revoking or expiring a share causes 100% of subsequent resolutions to fail with no node data, with the change taking effect immediately (durably) rather than after a process restart.
- **SC-004**: A guest can read in-scope nodes and add a comment, and is denied 100% of out-of-scope reads and all non-comment mutations.
- **SC-005**: An anonymous submitter can complete a valid intake form and receive confirmation in under 30 seconds, with exactly one node created per valid submission and exactly one node per idempotent retry.
- **SC-006**: The public intake endpoint rejects submissions beyond the configured rate with a 429 and creates zero nodes for rejected requests, even under a sustained flood from a single source.
- **SC-007**: A configured intake workflow fires exactly once per created node and a deliberately runaway workflow is killed/quarantined without affecting other requests' latency.
- **SC-008**: A public NovaQL-backed embed returns only in-scope nodes in 100% of resolutions even when the underlying query matches out-of-scope nodes, and embed creation is blocked on non-entitled plans.
- **SC-009**: Every share creation, revocation, guest comment, intake-created node, and embed creation produces exactly one audit entry naming the actor and scope.
- **SC-010**: No public/guest/intake/embed error produces a 500 for bad input or a blank screen; 100% of error cases map to a machine-readable code and a rendered message.

## Assumptions

- **Token mechanism & abuse controls (041/043) land first**: this epic builds the public/guest/intake/embed surfaces ON the token issuance, HTTP rate-limiting, and abuse-control primitives delivered by epics 041 and 043; it does not re-invent them. Until those exist, the anonymous surfaces are not exposed.
- **Real principal resolution (041) is the swap point**: guest/intake/embed identities are resolved through the same principal-resolution seam that replaces the dev `x-account-id/-workspace-id/-role` headers; the server is the sole authority for scope and identity.
- **Audit trail (042) records share/intake mutations**: each share creation, revocation, guest comment, intake-created node, and embed creation appends one entry to the append-only audit ledger.
- **Per-node read-scope enforcement (056) confines reads**: guest/embed reads are bounded so a share never leaks a node the sharer cannot see; this epic provisions its OWN durable stores (shares, revocation, intake idempotency, rate counters) using a persistent/shared store so behavior is correct across instances.
- **ShareScope.forShare is reused as-is**: the existing leak-proof builder (`packages/permissions/src/share-scope.ts`) is the single source of scope; this epic adds persistence + a resolver + enforcement on the read/query/edge routes (which enforce none today), not a new scope model.
- **Comments use existing CRDT/doc plumbing**: comment body content rides the existing `@novaflow/crdt` doc machinery; the Comment node + `comment_on` edge are the graph additions.
- **Workflows reuse the existing isolated sandbox**: intake-triggered workflows execute under the existing quota-bound `workflow-engine` sandbox; this epic adds the trigger wiring, not a new execution runtime.
- **Guest read+COMMENT model (050) backs the guest principal**: the guest identity extends the collaboration/comments model from epic 050 — in-scope read plus the ability to add a comment, nothing more.
- **Plan entitlements (060) gate embeds**: the embed feature checks an entitlement; on a self-host/community plan without the entitlement, embed creation returns `PLAN_REQUIRED` and the rest of the epic still functions.
- **Default share expiry**: shares are created without expiry unless the creator sets one; an explicitly set `expires_at` is honored. (Open default chosen: no expiry by default.)
- **Default intake actor**: intake-created nodes are attributed to a reserved system/intake actor scoped to the form's workspace; they are never attributed to a real member identity.

## Safety Invariants *(constitution: every feature names >=1)*

- **INV-SHARE-LEAKPROOF (Art. II/III)**: no public/guest/embed resolution ever returns a node outside the share scope or from another workspace — a share cannot leak what the sharer cannot see. (Backs SC-002; tested in the `invariants` project over `ShareScope` + the resolver.)
- **INV-ANON-WRITE-BOUNDED (Art. III/VII)**: the only anonymous write is intake, it writes exactly the mapped fields to exactly one node attributed to the intake actor, and a token can never escalate to a member principal. (Backs SC-005/SC-006.)
- **INV-INTAKE-EXACTLY-ONCE (Art. VI)**: an idempotent intake retry yields exactly one node and at most one workflow firing. (Backs SC-005/SC-007.)
