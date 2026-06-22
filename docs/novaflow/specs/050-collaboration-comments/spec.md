# Feature Specification: Collaboration — Comments, @Mentions, Reactions, Followers

**Feature Branch**: `050-collaboration-comments`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Lens-B comments + @mentions as Comment nodes (mentions is already a SYSTEM_EDGE_TYPE; comment body via existing CRDT doc plumbing; 'everything I'm mentioned in' = reverse traversal). Reactions as reacted_to edges with an emoji property (OR-set CRDT converges concurrent add/remove). Followers/subscriptions as subscribed_to edges (a second high-value event source for notifications, cascading via part_of)."

## User Scenarios & Testing *(mandatory)*

Collaboration is the biggest gap in NovaFlow today: there is no way to discuss a task, draw a teammate's attention to it, react lightly, or stay informed of changes. This epic makes the graph conversational. Every collaborative primitive is expressed in the existing graph model — a comment is a **Comment node**, a mention is a **`mentions` edge**, a reaction is a **`reacted_to` edge** with an emoji property, and a subscription is a **`subscribed_to` edge** — so the same multi-tenancy, authorization, CRDT, temporal, and impact machinery already proven by the platform applies without new bespoke tables.

This epic depends on Epic 040 (graph edge create/read, reused for the `mentions` / `reacted_to` / `subscribed_to` edges) and the existing `@novaflow/crdt` doc plumbing (collaborative content endpoints, reused for comment bodies). It produces mention and follow events consumed by Epic 051 (notification engine / `decide()` + transport + durable inbox).

### User Story 1 - Comment on any node (Priority: P1)

A member opens a task (or any node — doc, goal, epic) and writes a comment in a threaded discussion attached to that node. Other members with read access to the node see the comment appear, and comments persist as part of the graph so they are searchable, time-travellable, and impact-aware.

**Why this priority**: Comments are the foundational collaboration surface and the carrier for every other primitive in this epic (mentions live in comment bodies, reactions attach to comments, follows are triggered by comment activity). Without comments there is nothing to mention into or react to. This is the MVP slice that delivers value alone.

**Independent Test**: Create a node, post a comment on it via the API, and confirm the comment is returned when listing the node's comments and that a second member with read access can see it while a member of another workspace cannot.

**Acceptance Scenarios**:

1. **Given** a Task node the member can read, **When** the member posts a comment with body text on that Task, **Then** a Comment node is created, linked to the Task by a `part_of` edge, attributed to the author via `created_by`, and returned in the Task's comment list in chronological order.
2. **Given** an existing comment authored by the member, **When** the author edits the comment body, **Then** the change is applied as a CRDT op on the comment's body document and the prior text remains recoverable via history.
3. **Given** an existing comment, **When** the author (or a workspace admin) deletes it, **Then** the comment is removed from the active thread without destroying its append-only history, and any replies to it are handled per the orphan rule (see Edge Cases).
4. **Given** a comment, **When** another member replies to it, **Then** the reply is a Comment node linked to the parent comment by `part_of`, forming a thread that resolves to the same root node.
5. **Given** two members of different workspaces, **When** member A posts a comment on a node in workspace A, **Then** member B in workspace B can never read, list, or traverse to that comment.

---

### User Story 2 - @Mention a teammate and find everything I'm mentioned in (Priority: P1)

While writing a comment (or in any node's collaborative body), a member types `@` and references a Person/account. The mentioned person is recorded as a `mentions` edge from the comment to the person, a notification is delivered to them, and any member can later ask "show me everything I'm mentioned in" — which is answered by a reverse traversal of `mentions` edges.

**Why this priority**: Directed attention is what turns comments from a passive log into active collaboration, and it is the first real event source for the notification engine (Epic 051, the consumer). "Everything I'm mentioned in" via reverse traversal is the headline graph-native capability the gap analysis calls the biggest collaboration win.

**Independent Test**: Post a comment whose body references another member, then confirm a `mentions` edge exists from the comment to that member, that a notification was enqueued for them, and that the mentioned member's "mentions inbox" reverse-traversal query returns that comment.

**Acceptance Scenarios**:

1. **Given** a comment body that references member B by their account/Person handle, **When** the comment is created, **Then** exactly one `mentions` edge is created from the Comment node to B's Person node for that reference.
2. **Given** a newly created mention of member B, **When** the mention edge is committed, **Then** a notification event is produced for B through the notification engine exactly once (no duplicate on retry).
3. **Given** member B has been mentioned in several comments across different nodes, **When** B requests their mentions inbox, **Then** the system returns all Comment nodes that have a `mentions` edge pointing at B, newest first, scoped to B's workspace.
4. **Given** a comment that mentions a member who lacks read access to the underlying node, **When** the mention is processed, **Then** no notification is delivered that would leak the existence of a node the recipient cannot see, and the result is auditable.
5. **Given** an edit that removes a previously-mentioned member from a comment body, **When** the edit is saved, **Then** the corresponding `mentions` edge is removed and that member is no longer returned by their mentions-inbox traversal for that comment.

---

### User Story 3 - Follow/subscribe to a node and get its activity (Priority: P2)

A member follows a node they care about (a task, an epic, a goal). From then on they receive notifications about activity on that node — and, because subscriptions cascade along `part_of`, following an epic also subscribes them to activity on its child tasks. A member can unfollow at any time and can list everything they follow.

**Why this priority**: Subscriptions are the second high-value event source for the notification engine and the mechanism that keeps stakeholders informed without being explicitly mentioned each time. It builds on comments/mentions (P1) being present to generate activity, so it is P2.

**Independent Test**: Follow a node, generate an activity event on it (e.g., a new comment), and confirm a notification is delivered to the follower; then follow a parent epic, generate activity on a child task, and confirm the follower is notified via the `part_of` cascade.

**Acceptance Scenarios**:

1. **Given** a node the member can read, **When** the member follows it, **Then** a `subscribed_to` edge is created from the member to the node, and following again is idempotent (no duplicate edge).
2. **Given** a member following a node, **When** activity occurs on that node (new comment, status change, or other tracked event), **Then** a notification event is produced for the follower through the notification engine.
3. **Given** a member following an Epic, **When** activity occurs on a Task linked to that Epic by `part_of`, **Then** the follower is notified via the subscription cascade.
4. **Given** a member following a node, **When** the member unfollows it, **Then** the `subscribed_to` edge is removed and the member receives no further notifications for that node.
5. **Given** a member who is both the author of an activity event and a follower of the node, **When** the event fires, **Then** the member is not notified of their own action (self-notification suppression).
6. **Given** a member, **When** they request their subscriptions list, **Then** all nodes they have a `subscribed_to` edge to are returned, scoped to their workspace.

---

### User Story 4 - React to a comment or node with an emoji (Priority: P3)

A member adds a lightweight emoji reaction (👍, ❤️, 🎉, …) to a comment or node, and removes it later. Reactions are aggregated into counts ("3 👍") and concurrent add/remove from multiple members or offline clients converge deterministically with no lost or phantom reactions.

**Why this priority**: Reactions are a small, high-delight, zero-schema-change addition (a `reacted_to` edge carrying an emoji property). They depend on there being comments/nodes to react to, and are the least critical of the four primitives, so P3. They are the cleanest demonstration of OR-set CRDT convergence on edges.

**Independent Test**: Two clients concurrently add and remove the same emoji reaction on the same target while offline, then sync; confirm the converged reaction set is identical on both and matches the add-wins observed-remove semantics.

**Acceptance Scenarios**:

1. **Given** a comment or node the member can read, **When** the member reacts with an emoji, **Then** a `reacted_to` edge from the member to the target is created carrying that emoji as a property.
2. **Given** a member who has reacted with an emoji, **When** they react again with the same emoji, **Then** the reaction is not duplicated (one reaction per member per emoji per target).
3. **Given** a member who has reacted, **When** they remove that reaction, **Then** the corresponding `reacted_to` edge is removed and the aggregate count for that emoji decreases by one.
4. **Given** two offline clients, **When** client A adds 👍 and client B removes their own pre-existing 👍 on the same target concurrently and both sync, **Then** the merged reaction set is deterministic and order-independent (add-wins observed-remove), identical on both clients.
5. **Given** a target with reactions from several members, **When** any member views it, **Then** reactions are returned grouped by emoji with a count and the list of reactors.

---

### Edge Cases

- **Empty / oversized comment body**: a comment with an empty body is rejected with a machine-readable error code; bodies above the configured maximum length are rejected with a precise error, never a 500.
- **Comment on a node the author cannot read/comment on**: rejected by authorization with a typed error; no Comment node or edges are created.
- **Mention of a non-existent or non-member account**: the reference produces no `mentions` edge and no notification; the comment body text is still saved as written, and the unresolved reference is reported in the response metadata.
- **Mention of a member who cannot see the target node**: notification is suppressed to avoid leaking node existence (constitution Art. II/III); the suppression is auditable.
- **Self-mention / self-follow / self-reaction**: allowed structurally, but self-notifications are suppressed.
- **Deleting a comment that has replies**: the parent is tombstoned but its thread root is preserved so replies are not orphaned from their root node; replies remain readable and traceable.
- **Deleting/erasing a node that has comments, reactions, or followers**: dependent Comment nodes and `mentions`/`reacted_to`/`subscribed_to` edges are handled consistently with the platform's deletion/erasure rules; append-only history (Art. V) is preserved via tombstone, never destructive overwrite.
- **Duplicate follow / duplicate reaction under retry**: idempotent — a retried request produces exactly one edge (Art. VI), keyed by a natural key (follower+node, reactor+target+emoji).
- **Concurrent edit of the same comment body by two authors**: handled by CRDT merge; unresolvable scalar intents (e.g., comment "resolved" flag) yield exactly one Conflict Card with an owner (Art. IV).
- **Unfollowing then re-following rapidly**: converges to a single live `subscribed_to` edge with correct notification behavior; no notification storm.
- **High-fan-out cascade**: following an epic with thousands of `part_of` descendants must not block the request path; cascade notification fan-out is bounded and durable.
- **Mention burst / reaction spam**: collaborative write surfaces are rate-limited so a single actor cannot flood the notification engine.

## Requirements *(mandatory)*

### Functional Requirements

**Comments (US1)**

- **FR-001**: System MUST support a `Comment` node type whose collaborative body is stored and edited via the existing `@novaflow/crdt` document plumbing (the platform's CRDT op endpoints), so comment text merges deterministically.
- **FR-002**: Users MUST be able to create a comment on any node they have permission to read/comment on; the comment MUST be linked to its target node by a `part_of` edge and attributed to its author by a `created_by` edge.
- **FR-003**: Users MUST be able to reply to a comment, producing a Comment node linked to the parent comment by `part_of`, forming a thread that resolves to the same root target node.
- **FR-004**: System MUST list a node's comments (and threaded replies) in deterministic chronological order, scoped to the requester's workspace and filtered to comments on nodes the requester can read.
- **FR-005**: Comment authors (and workspace admins) MUST be able to edit and delete their own comments; deletion MUST tombstone the comment without destroying append-only history (Art. V), and edits MUST be CRDT ops recoverable via history.
- **FR-006**: System MUST reject empty comment bodies and bodies exceeding a configured maximum length with machine-readable error codes, never a 500 (Art. IX).

**Mentions (US2)**

- **FR-007**: System MUST detect @mentions in a comment (or collaborative) body and, for each resolvable referenced member, create exactly one `mentions` edge from the Comment node to that member's Person/account node.
- **FR-008**: System MUST, on creation of a `mentions` edge, produce exactly one notification event for the mentioned member through the notification engine (Epic 051), idempotent under retry (Art. VI).
- **FR-009**: System MUST answer "everything I'm mentioned in" as a reverse traversal of `mentions` edges, returning all Comment nodes mentioning the requester, newest first, workspace-scoped.
- **FR-010**: System MUST suppress mention notifications that would reveal a node the recipient cannot read, and MUST record the suppression in the audit log.
- **FR-011**: System MUST reconcile `mentions` edges on comment edit — adding edges for newly referenced members and removing edges for references that were deleted — so the mention set always matches the current body.
- **FR-012**: System MUST handle unresolved mentions (non-existent / non-member references) by saving the body text unchanged, creating no edge or notification, and reporting unresolved references in response metadata.

**Followers / Subscriptions (US3)**

- **FR-013**: Users MUST be able to follow (subscribe to) and unfollow any node they can read; follow MUST create a `subscribed_to` edge from the member to the node, and unfollow MUST remove it.
- **FR-014**: Following a node MUST be idempotent (natural key: follower + node) so retries produce exactly one `subscribed_to` edge (Art. VI).
- **FR-015**: System MUST notify followers of tracked activity on a followed node (at minimum: new comment, reaction on the node, and node property changes) through the notification engine.
- **FR-016**: System MUST cascade subscriptions along `part_of` so following an ancestor node delivers notifications for activity on its descendants, with bounded fan-out that does not block the request path.
- **FR-017**: System MUST suppress self-notifications: a member who is the author of an activity event MUST NOT be notified of that event even if they follow / are mentioned in the target.
- **FR-018**: Users MUST be able to list all nodes they follow (their `subscribed_to` outbound edges), workspace-scoped.

**Reactions (US4)**

- **FR-019**: Users MUST be able to add an emoji reaction to a comment or node, recorded as a `reacted_to` edge from the member to the target carrying the emoji as an edge property (no schema change beyond registering the edge type).
- **FR-020**: System MUST enforce at most one reaction per (member, emoji, target) — re-adding the same emoji is a no-op, keyed by a natural key (Art. VI).
- **FR-021**: Users MUST be able to remove their own reaction, removing the corresponding `reacted_to` edge.
- **FR-022**: System MUST converge concurrent add/remove of reactions deterministically and order-independently using add-wins observed-remove (OR-set) semantics (Art. IV), so offline clients reach an identical reaction set after sync.
- **FR-023**: System MUST return reactions for a target grouped by emoji, with a count and the list of reactors, workspace-scoped.

**Cross-cutting**

- **FR-024**: Every Comment node and every `mentions` / `reacted_to` / `subscribed_to` edge MUST carry `workspace_id`; no collaboration artifact MUST be readable, listable, or traversable across workspace boundaries (Art. II).
- **FR-025**: All collaboration actions MUST be authorized server-side against the resolved principal's role and node access; client-supplied role/claims MUST NOT grant access (Art. III). A member MUST NOT comment on, react to, follow, or mention into a node they cannot read.
- **FR-026**: Comment creation/edit/delete, mention/follow/reaction add/remove MUST be recorded in the append-only audit log with the acting principal and target.
- **FR-027**: Collaborative write endpoints (comment create/edit, reaction add, mention processing) MUST be rate-limited per principal using a durable/shared counter (Security & Operability requirements), so a single actor cannot flood the notification engine.
- **FR-028**: The `reacted_to` and `subscribed_to` edge types MUST be registered as system edge types alongside the existing `mentions` and `part_of` (`SYSTEM_EDGE_TYPES`); `Comment` MUST be registered as a system node type.

### Key Entities *(include if feature involves data)*

- **Comment (node)**: A unit of discussion. Properties: a collaborative body (CRDT document), optional `resolved` flag (LWW scalar), created/updated timestamps. Linked to its target by `part_of` (target node or parent comment) and to its author by `created_by`. Replies are Comment nodes `part_of` a parent Comment; the thread root resolves to a non-Comment target node.
- **`mentions` (edge)**: Directed edge Comment → Person/account, one per resolved referenced member in the body. Reverse traversal answers "everything I'm mentioned in." Already a `SYSTEM_EDGE_TYPE`.
- **`reacted_to` (edge)**: Directed edge member → target (Comment or any node) carrying an `emoji` property. Modeled as an OR-set (add-wins observed-remove) so concurrent add/remove converge. Natural key: (reactor, emoji, target).
- **`subscribed_to` (edge)**: Directed edge member → node expressing a follow. Natural key: (follower, node). Notifications cascade to followers of ancestors via `part_of`.
- **`part_of` (edge)**: Existing system edge; reused to attach comments to targets and replies to parent comments, and to cascade subscriptions.
- **`created_by` (edge)**: Existing system edge; reused to attribute comment authorship and to drive self-notification suppression.
- **Notification event**: Produced (not stored here) for the notification engine of Epic 051 on mention and on tracked activity for followers; carries actor, recipient, target, and reason (mention / follow), and is dedup / idempotent.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member can post a comment on any readable node and a second member with read access sees it on next fetch, while a member of another workspace never can — verified for 100% of cross-workspace attempts (zero leaks).
- **SC-002**: 100% of resolvable @mentions produce exactly one `mentions` edge and exactly one notification (no duplicates under retry; no notification for unresolved or unauthorized mentions).
- **SC-003**: A member's "everything I'm mentioned in" query returns every comment that mentions them and nothing that does not, in newest-first order, in a single request (reverse traversal), p95 under 300 ms on a workspace of 100k comments.
- **SC-004**: Following an ancestor node results in the follower being notified of activity on its `part_of` descendants for 100% of tracked activity, and unfollowing stops all further notifications.
- **SC-005**: Two clients performing concurrent offline add/remove of the same reaction reach a byte-identical reaction set after sync in 100% of randomized convergence trials (add-wins observed-remove).
- **SC-006**: No collaboration action (comment, mention, reaction, follow) succeeds for a principal who cannot read the target node — 0 unauthorized successes across the authorization test matrix.
- **SC-007**: A member is never notified of their own action (self-notification suppression holds in 100% of author-is-recipient cases).
- **SC-008**: Comment create/edit/delete, follow/unfollow, and reaction add/remove each produce exactly one append-only audit entry and no destructive history overwrite.
- **SC-009**: Under a burst of 1000 reactions/mentions from a single principal, rate limiting caps notification fan-out and the API never returns a 500; over-limit requests return a machine-readable 429.

## Assumptions

- **Dependency on Epic 040 (graph edge API)**: the `mentions`/`reacted_to`/`subscribed_to` edges are created and read (including the reverse traversal behind the mentions inbox) via the edge API; comment bodies reuse the existing `@novaflow/crdt` doc plumbing (the platform's CRDT op endpoints), not new CRDT transport.
- **Dependency on Epic 051 (notification engine)**: this epic produces mention and follow events and consumes the engine's `decide()` + durable inbox + transport; the durable queue itself is owned by 051. If 051's transport is not yet wired, mention/follow events are enqueued durably and delivered once it is.
- **Principal & roles from the server**: authorization uses the platform's server-resolved principal (the `resolvePrincipal` swap point), not client-supplied headers; the dev header stand-in is acceptable only until real auth lands.
- **Mention syntax**: mentions are referenced in the body by a stable account/Person handle or id; exact rendering syntax (e.g., `@handle`) is a UI concern resolved to account ids server-side. Default assumption: one `mentions` edge per distinct resolved member regardless of how many times referenced in one body.
- **Reaction vocabulary**: any single Unicode emoji is a valid reaction value; no curated allow-list is enforced in v1 (the emoji is stored as an edge property).
- **Tracked activity for followers (v1)**: new comment on the node, new reaction on the node, and node property/status changes. Broader activity types can be added later without schema change since they ride the same `subscribed_to` source.
- **Cascade direction**: subscriptions cascade downward along `part_of` (ancestor follow ⇒ descendant activity). Cycles are not possible in `part_of` containment; fan-out is bounded and processed off the request path.
- **Out of scope for v1**: real-time live cursors / typing presence (separate presence epic), rich-text formatting / attachments in comments beyond plain collaborative text, reaction analytics dashboards, and guest-portal commenting (Epic 018).
