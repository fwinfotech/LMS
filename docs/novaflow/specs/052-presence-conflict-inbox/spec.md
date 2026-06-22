# Feature Specification: Realtime-lite — Presence Heartbeat & Durable Conflict Inbox

**Feature Branch**: `052-presence-conflict-inbox`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Lens-C presence + Bucket-1 conflict inbox: lightweight presence via a REST heartbeat (ephemeral 'viewing' edge) — 80% of awareness value while the live ws server stays deferred. Plus a DURABLE conflict-cards inbox endpoint to populate the already-built resolve UI (conflict-card.tsx:28-66); the conflict store is in-memory today and /conflicts is an honest empty stub."

## User Scenarios & Testing *(mandatory)*

<!--
  Two independent value slices ship here. Each is a standalone MVP: presence awareness, and a
  durable conflict inbox. They share nothing but the workspace boundary, so either can ship alone.
-->

### User Story 1 - Durable conflict inbox feeds the resolve UI (Priority: P1)

A collaborator opens the Conflicts inbox and sees the real, unresolved scalar conflicts in their
workspace — each card showing the field, the node it belongs to, every competing value with its
author, and an owner. Today this screen is an honest empty stub because the only conflict store is
in-process memory and there is no endpoint to read or resolve cards. This story makes the inbox
durable: conflicts that the merge engine raises survive a server restart, are listed over HTTP, and
can be resolved (keep-mine / keep-theirs / merge) with the choice persisted and audited.

**Why this priority**: The resolve UI (`conflict-card.tsx:28-66`) is already fully built; the
CRDT principle (IV) promises "exactly one Conflict Card with an owner and an audit entry" for
unresolvable scalar intents. Without a durable store the guarantee is single-instance and lost on
restart — the most direct, highest-trust gap to close, and the constitution explicitly names conflict
inboxes as state that "must use a persistent / shared store before being trusted beyond a single
instance."

**Independent Test**: Force a scalar conflict on a node, restart the server, then `GET` the inbox and
confirm the card is still listed with both candidate values and an owner; resolve it and confirm the
status flips to resolved, an audit entry is written, and the card no longer appears as open. Fully
testable without any presence feature.

**Acceptance Scenarios**:

1. **Given** two competing scalar writes to the same node field produced an open conflict card,
   **When** a member of that workspace requests the conflict inbox, **Then** the response contains
   exactly one card for that node+field with both candidate values, each value's author, the field
   name, the node id, an owner, and status `open`.
2. **Given** an open conflict card exists, **When** the server process restarts and the inbox is
   requested again, **Then** the same card is still returned (the store is durable, not in-memory).
3. **Given** an open conflict card, **When** an authorized member resolves it with choice
   `mine`/`theirs`/`merge` and a chosen value, **Then** the card's status becomes `resolved`, the
   resolution records who resolved it, the choice, the value, and a timestamp, and an append-only
   audit entry (`conflict.resolved`) is written.
4. **Given** a resolved conflict card, **When** the inbox is requested with a filter for open cards,
   **Then** the resolved card is excluded; when requested with no filter or an `all` filter it is
   included with status `resolved`.
5. **Given** two distinct workspaces each with an open conflict on the same field name, **When** a
   member of workspace A reads the inbox, **Then** only workspace A's card is returned and workspace
   B's card is never reachable (workspace isolation).
6. **Given** a member attempts to resolve a conflict card that belongs to another workspace,
   **When** the resolve is submitted, **Then** the server rejects it with a not-found / forbidden
   machine-readable error code and writes no resolution.
7. **Given** the merge engine raises the same node+field conflict a second time while a card is
   already open, **When** the inbox is read, **Then** still exactly one card exists for that
   node+field (deduped, no duplicate cards), with the additional competing value merged into its
   candidate list.

---

### User Story 2 - Lightweight presence via REST heartbeat (Priority: P2)

A collaborator opens a node (a task, doc, goal) and the client periodically posts a presence
heartbeat. Other people viewing the same node see "who's here" — names/avatars of co-viewers —
without any live websocket connection. When a viewer leaves or stops heart-beating, their presence
fades out on its own. Presence is modeled as an ephemeral `viewing` edge from a person node to the
viewed node, carrying a last-seen timestamp; it is never durable history and expires automatically.

**Why this priority**: Awareness is high-value collaboration polish, but it is strictly additive — no
correctness guarantee depends on it, and the gap analysis frames it as "80% of awareness value while
the deferred `ws` server stays deferred." It ranks below the conflict inbox, which closes a stated
trust/durability gap.

**Independent Test**: From two clients, post heartbeats for the same node, query presence for that
node, and confirm both viewers are listed; stop one client's heartbeats, advance past the expiry
window, re-query, and confirm the stale viewer has dropped off. Testable with no conflict feature
present.

**Acceptance Scenarios**:

1. **Given** a member is viewing a node, **When** their client posts a presence heartbeat for that
   node, **Then** an ephemeral `viewing` presence is recorded (created or refreshed) from that
   member to that node with a current last-seen timestamp.
2. **Given** two members have posted recent heartbeats for the same node, **When** anyone in the
   workspace queries presence for that node, **Then** both members are listed as current viewers with
   their identity and last-seen time.
3. **Given** a member stopped heart-beating longer ago than the presence expiry window, **When**
   presence for the node is queried, **Then** that member is no longer listed (presence is treated as
   expired and not returned).
4. **Given** a member posts heartbeats repeatedly for the same node, **When** presence is recorded,
   **Then** exactly one current `viewing` presence exists for that member+node (refreshed in place,
   never accumulating duplicates).
5. **Given** member A in workspace W1 is viewing node N, **When** member B in workspace W2 queries
   presence, **Then** A's presence is never visible to B (workspace isolation).
6. **Given** a presence heartbeat targets a node the member is not permitted to read, **When** the
   heartbeat is posted, **Then** the server rejects it with a machine-readable error code and records
   no presence (presence cannot reveal nodes a person cannot see).
7. **Given** a member explicitly leaves a node (e.g., closes it), **When** the client sends a leave
   signal, **Then** that member's `viewing` presence for the node is cleared immediately rather than
   waiting for expiry.

---

### Edge Cases

- **Heartbeat for a deleted/non-existent node**: rejected with a machine-readable not-found code; no
  presence created; never a 500.
- **Presence query for a node with no viewers**: returns an empty viewer list with a success
  envelope, not an error.
- **Clock skew on last-seen**: expiry is judged against the server clock, never a client-supplied
  timestamp, so a client with a fast/slow clock cannot keep itself artificially "present" or vanish.
- **Resolving an already-resolved conflict card**: idempotent — returns the existing resolution
  without writing a second audit entry or overwriting the first resolver.
- **Resolving with a `merge` value not among the candidate values**: accepted (merge may produce a
  new value) but the chosen value is recorded verbatim and audited.
- **Conflict inbox requested when empty**: returns an empty list with a success envelope (the
  honest-stub screen becomes an honest empty state, not an error).
- **Stale presence accumulation**: expired `viewing` presence must not grow unbounded; it is swept or
  filtered so the store stays bounded even if many clients never send a leave signal.
- **Two near-simultaneous resolves of the same open card**: exactly one wins and is audited once; the
  other observes the resolved state (no double-resolution, no second audit row).
- **Heartbeat flood from one client**: a single member cannot create unbounded presence rows for one
  node (refresh-in-place), and an abusive heartbeat rate is rate-limited rather than amplifying load.

## Requirements *(mandatory)*

### Functional Requirements

#### Conflict inbox (P1)

- **FR-001**: System MUST persist conflict cards in a durable, shared store (not in-process memory)
  so that open cards survive a server process restart and are visible across instances.
- **FR-002**: System MUST expose a read endpoint that lists conflict cards scoped to the requester's
  workspace, returning for each card: id, node id, field, the full set of candidate values each with
  its author/device/timestamp, the owner, status (`open`/`resolved`), created-at, and (when resolved)
  the resolution.
- **FR-003**: The conflict inbox listing MUST support filtering by status (at least `open`, plus a
  way to see resolved/all) so the resolve UI can default to open cards.
- **FR-004**: System MUST expose a resolve action that accepts a card id, a choice
  (`mine`/`theirs`/`merge`), and the chosen value, and MUST set the card to `resolved` recording who
  resolved it, the choice, the value, and a timestamp.
- **FR-005**: System MUST write exactly one append-only audit entry (`conflict.resolved`) when a card
  is resolved, and MUST NOT write a second audit entry if the same card is resolved again
  (idempotent resolve).
- **FR-006**: System MUST ensure at most one open conflict card per node+field; a repeated conflict
  on the same node+field MUST merge new competing values into the existing open card rather than
  create a duplicate.
- **FR-007**: System MUST never silently drop a conflict: any unresolvable scalar intent surfaced by
  the merge engine MUST be represented as a durable card that appears in the inbox.
- **FR-008**: System MUST enforce workspace isolation on every conflict read and resolve so that no
  card from another workspace is listable, readable, or resolvable.
- **FR-009**: System MUST require an authorized principal for reading and resolving conflict cards,
  and MUST reject cross-workspace or unauthorized resolves with a machine-readable error code
  (never a 500 for a bad/forbidden request).
- **FR-010**: System MUST return all conflict responses in the `{ data, meta }` envelope with
  machine-readable error codes, consistent with the existing API discipline.

#### Presence heartbeat (P2)

- **FR-011**: Users MUST be able to post a presence heartbeat for a node they are currently viewing,
  which records or refreshes their presence on that node with a current server-assigned last-seen
  timestamp.
- **FR-012**: Presence MUST be modeled as an ephemeral `viewing` edge from the viewing person to the
  viewed node, carrying the last-seen timestamp; presence MUST NOT be recorded as durable history or
  appear in dependency/impact/time-travel surfaces.
- **FR-013**: Users MUST be able to query the current viewers of a node and receive the list of
  members whose presence has not expired, each with identity and last-seen time.
- **FR-014**: System MUST treat presence as expired after a defined inactivity window measured
  against the server clock, and MUST exclude expired viewers from query results.
- **FR-015**: System MUST keep at most one current `viewing` presence per member+node; repeated
  heartbeats MUST refresh in place and never accumulate duplicate presence records.
- **FR-016**: Users MUST be able to explicitly clear their presence on a node (leave), removing their
  `viewing` presence immediately rather than waiting for expiry.
- **FR-017**: System MUST reject a heartbeat targeting a node the principal cannot read, or a
  non-existent/deleted node, with a machine-readable error code and record no presence.
- **FR-018**: System MUST enforce workspace isolation on presence: viewers from one workspace are
  never visible to another, and a heartbeat may only target a node in the principal's workspace.
- **FR-019**: System MUST bound presence storage so expired `viewing` presence does not accumulate
  unbounded (swept or filtered out), keeping the store size proportional to active viewers.
- **FR-020**: System MUST rate-limit presence heartbeats per principal so a single client cannot
  amplify load or create excessive presence churn.

### Key Entities *(graph model)*

- **Conflict Card** (durable record, keyed by workspace): one unresolvable scalar disagreement on a
  node's field. Attributes: id, workspace id, target node id, field name, ordered list of candidate
  values (each with value, author, device, client id, timestamp), owner (a person), status
  (`open`/`resolved`), created-at, and an optional resolution (chosen value, resolver, choice,
  timestamp). Uniqueness: at most one `open` card per (workspace, node, field). Relates to: the
  **Node** it concerns and the **Person** (owner / resolver). Resolution emits an **Audit entry**.
  Reuses the existing `ConflictCard` shape in `packages/conflicts/src/conflict.ts`.
- **Viewing presence** (ephemeral `viewing` edge): a `viewing` edge from a **Person** node to the
  node being viewed, carrying a `lastSeen` timestamp in its properties. Distinguished from the
  durable `SYSTEM_EDGE_TYPES` by being expiry-bounded and excluded from impact/dependency/history
  traversals. Uniqueness: at most one current `viewing` edge per (workspace, person, target node).
  Recognizing `viewing` as an edge type and storing it with an expiry-aware filter/sweep are plan
  concerns.
- **Audit entry**: an append-only `conflict.resolved` record linking the resolved card, the resolver
  (person), and the chosen value/choice — the accountability trail required by Principle V.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The Conflicts inbox screen shows real cards instead of the empty stub: 100% of open
  scalar conflicts raised by the merge engine appear in the inbox for an authorized workspace member.
- **SC-002**: Open conflict cards survive a full server restart: after restart, 100% of
  previously-open cards are still returned by the inbox (durability proven).
- **SC-003**: For any node+field that has experienced one or more conflicts, the inbox shows exactly
  one open card (zero duplicates) for that node+field.
- **SC-004**: Every resolve produces exactly one `conflict.resolved` audit entry; re-resolving the
  same card adds zero additional audit entries.
- **SC-005**: No conflict card or presence record from another workspace is ever returned to a
  requester (0 cross-workspace leaks across read, list, query, and resolve), verified by an isolation
  test.
- **SC-006**: When two members view the same node and both heartbeat within the active window, a
  presence query lists both viewers; after one stops for longer than the expiry window, that viewer
  drops off — verified deterministically against the server clock.
- **SC-007**: Repeated heartbeats by one member for one node yield exactly one current presence
  record (no duplicate accumulation), and expired presence does not grow the store unbounded over a
  sustained run.
- **SC-008**: A presence query for a node returns within a small, bounded latency suitable for
  periodic polling, and an inbox listing returns the workspace's open cards without scanning other
  workspaces' data.
- **SC-009**: No conflict or presence endpoint returns a 500 for bad, forbidden, or cross-workspace
  input; all such cases return a typed `{ error: { code } }` the client can map.

## Assumptions

- **Presence transport is REST polling, not websockets.** The live `ws` server stays deferred; the
  client posts heartbeats and polls presence on an interval (assumed default heartbeat ~15s, expiry
  window ~45s — exact intervals are a plan/config decision). This is the deliberate "realtime-lite"
  scope.
- **Presence is ephemeral and lossy by design.** A missed heartbeat or a crashed client simply lets
  presence expire; no durability, ordering, or delivery guarantee is claimed for presence (unlike
  conflict cards, which are durable).
- **The `viewing` edge is not a durable system edge.** It is excluded from dependency/impact/CPM and
  time-travel traversals; presence edges are never part of graph history. Whether it is stored in the
  `edges` table (with an expiry-aware filter/sweep) or a dedicated presence store is a plan decision;
  the spec only requires the ephemeral-`viewing`-edge model and expiry behavior.
- **The conflict store moves from the in-memory `ConflictService` to a durable, shared store.** The
  existing `ConflictCard` shape (`packages/conflicts/src/conflict.ts`) and resolve choices
  (`mine`/`theirs`/`merge`) are reused; the durable store backs the same domain port so the merge
  engine and resolve UI need no shape change.
- **The resolve UI already exists** (`apps/web/src/components/conflict-card.tsx:28-66`) and only
  needs a real endpoint behind it; this epic does not redesign that UI — it makes `/conflicts` return
  real, durable data and accept resolves.
- **The dev header principal stand-in remains** (`x-account-id`/`x-workspace-id`/`x-role`) resolved
  through the single principal-resolution function; this epic does not introduce real auth but MUST
  go through that function and rely on the server as the sole authority for workspace/role.
- **Depends on epic 040** (per its stated dependency) for the durable-store / persistence groundwork
  this feature builds on; conflict durability assumes that foundation is available.
- **Read-permission for presence and conflicts** reuses the existing node-read authorization;
  per-node read-scope enforcement beyond current behavior is out of scope here.
