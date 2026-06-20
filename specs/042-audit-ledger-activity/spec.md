# Feature Specification: Audit Ledger Wiring, Activity Feed & Trust Page

**Feature Branch**: `042-audit-ledger-activity`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Audit ledger + Lens-C activity feed + Lens-D trust page. The hash-chained, append-only audit ledger (AuditService.append/list/verify over audit_log) is built but never imported by the sync-server. Emit append() from every mutating handler; add GET /v1/audit + an audit viewer UI; build a workspace activity feed as a projection of the append-only audit + CRDT logs (deep-linking into time-travel); add a trust/status page exposing the chain head-hash for independent verification."

## User Scenarios & Testing *(mandatory)*

<!--
  Each story is an independently shippable slice. P1 makes the ledger real; everything else
  builds on the trail it produces.
-->

### User Story 1 - Every mutation is recorded in the tamper-evident ledger (Priority: P1)

As a workspace administrator accountable for what changes in my workspace, when anyone creates,
updates, deletes, links, restores, or runs a privileged action, I need that action written to the
append-only, hash-chained audit ledger automatically, so that there is a complete, tamper-evident
record of who did what and when — with no gaps a malicious actor could exploit.

**Why this priority**: The ledger code exists but is never invoked, so today the workspace has **no**
accountable trail. Wiring `append()` into every mutating handler is the foundation: the activity feed,
the audit viewer, and the trust page are all projections of this trail and cannot exist without it.
This story alone delivers a complete, verifiable record even before any UI is built.

**Independent Test**: Drive each mutating route (node create/update/delete, edge create, doc op
commit, doc restore, and any privileged admin action) and confirm exactly one audit entry is appended
per successful mutation, each entry links to the previous via `prev_hash`, the chain verifies clean,
and a failed/rejected mutation appends nothing.

**Acceptance Scenarios**:

1. **Given** an empty workspace, **When** a member creates a node, **Then** exactly one audit entry
   is appended with action `node.created`, the actor's resolved principal id, the node id as target,
   and `prev_hash` = null (genesis link).
2. **Given** a workspace with prior audit entries, **When** a member updates a node, **Then** a new
   entry with action `node.updated` is appended whose `prev_hash` equals the `hash` of the immediately
   preceding entry, keeping the chain linear.
3. **Given** a node delete request, **When** the delete succeeds, **Then** an entry `node.deleted` is
   appended; **And When** the delete is rejected by authorization, **Then** no audit entry is appended.
4. **Given** an edge create and a CRDT doc op commit, **When** each succeeds, **Then** an
   `edge.created` and a `doc.op.committed` entry respectively are appended referencing the affected
   entity.
5. **Given** two members concurrently performing mutations in the same workspace, **When** both
   succeed, **Then** the chain remains linear (no two entries share a `prev_hash`) and verification
   reports `ok: true`.
6. **Given** an audit entry has been written, **When** anyone attempts to UPDATE or DELETE that row,
   **Then** the database rejects it (append-only) and the operation fails with a restrict violation.

---

### User Story 2 - Read the audit ledger via API and an audit viewer (Priority: P2)

As an administrator investigating an incident, I need to query the audit ledger for my workspace
through `GET /v1/audit` and browse it in a viewer that lists who did what and when, with filtering by
actor, action, target, and time range, so I can reconstruct exactly what happened without database
access.

**Why this priority**: Once the trail exists (P1), it must be readable to be useful. This is the
primary investigative surface and the read foundation the activity feed (P3) and trust page (P4) reuse.

**Independent Test**: With seeded audit entries spanning multiple actors and actions, call
`GET /v1/audit` and confirm it returns the workspace's entries (and only that workspace's) in a
`{ data, meta }` envelope, honors filter and pagination parameters, and the viewer renders the same
rows with working filters.

**Acceptance Scenarios**:

1. **Given** a workspace with audit entries, **When** an admin calls `GET /v1/audit`, **Then** the
   response is a `{ data, meta }` envelope listing that workspace's entries in chain (seq) order, each
   exposing seq, actor, action, target, payload summary, hash, and timestamp.
2. **Given** entries from two workspaces, **When** an admin of workspace A calls `GET /v1/audit`,
   **Then** only workspace A's entries are returned — workspace B's are never visible.
3. **Given** `GET /v1/audit?action=node.deleted&actor=<id>&from=<ts>&to=<ts>`, **When** called,
   **Then** only entries matching all filters are returned.
4. **Given** more entries than one page, **When** a page limit and cursor are supplied, **Then** the
   response returns at most the requested count plus a cursor in `meta` for the next page.
5. **Given** a caller without an admin/audit-read role, **When** they call `GET /v1/audit`, **Then**
   the request is denied with a machine-readable authorization error code, never a 500.
6. **Given** the audit viewer is open, **When** the admin selects an action filter, **Then** the list
   re-queries and shows only matching entries, and a banner (not a blank screen) is shown if the
   request errors.

---

### User Story 3 - Workspace activity feed deep-linking into time-travel (Priority: P3)

As any member of a workspace, I want a human-readable activity feed that merges the append-only audit
trail with the CRDT op/version history into one reverse-chronological stream, where each entry that
touched a collaborative document deep-links into the time-travel view at the exact version, so I can
see "what's happening" and jump straight to the state as it was.

**Why this priority**: This is the everyday, Lens-C member-facing value. It is a pure projection over
the trail from P1/P2 plus the existing CRDT history endpoints, so it is downstream and safe to ship
after the read API.

**Independent Test**: With audit entries and CRDT ops for a document, open the activity feed and
confirm it shows a unified, time-ordered stream of plain-language items; clicking a document edit item
navigates to the time-travel view at that document's corresponding version.

**Acceptance Scenarios**:

1. **Given** a workspace with node mutations and document edits, **When** a member opens the activity
   feed, **Then** entries from both the audit ledger and the CRDT op log appear merged in
   reverse-chronological order with plain-language descriptions (actor, what, target, when).
2. **Given** an activity item describing a document edit, **When** the member clicks it, **Then** the
   app navigates to the time-travel view for that document at the version corresponding to that edit.
3. **Given** the feed has many items, **When** the member scrolls/pages, **Then** older items load
   incrementally without re-fetching the whole history.
4. **Given** a member of workspace A, **When** they view the feed, **Then** no activity from workspace
   B ever appears.
5. **Given** an entry whose actor is no longer a member (or was pseudonymized for erasure), **When**
   shown in the feed, **Then** it renders gracefully with a placeholder actor label rather than
   failing or leaking removed personal data.

---

### User Story 4 - Trust/status page with independently verifiable chain head-hash (Priority: P4)

As a security-conscious customer (or auditor), I want a trust/status page that exposes the current
audit-chain head-hash and a verification result for my workspace, so I can independently attest that
the ledger is intact and has not been tampered with, and detect the exact point if it ever was.

**Why this priority**: This is the Lens-D enterprise trust differentiator. It depends on the ledger
(P1) and the read path (P2) and is the smallest surface, so it ships last.

**Independent Test**: With a verified-clean chain, the trust page shows the head-hash, the entry
count, and a green "verified" state; after a forged row is injected directly into the table, calling
verify reports `ok: false` with the broken seq, and the page reflects the failure.

**Acceptance Scenarios**:

1. **Given** a workspace with a clean chain, **When** an authorized user opens the trust page, **Then**
   it displays the head (latest) hash, the total entry count, and a "chain verified" status.
2. **Given** the same workspace, **When** the user triggers verification, **Then** the system
   recomputes the chain and returns `{ ok: true }`, and the page shows the verified timestamp.
3. **Given** a row was forged/inserted out of band (broken `prev_hash` or `hash`), **When**
   verification runs, **Then** it returns `{ ok: false, brokenAt: <seq> }` and the page shows a clear
   "verification failed at entry N" warning.
4. **Given** the head-hash shown on the page, **When** an external party re-derives the chain from an
   exported entry list, **Then** the recomputed head-hash matches the published head-hash (independent
   verifiability).
5. **Given** the verification endpoint, **When** called by a caller without the required role, **Then**
   it is denied with a machine-readable error, never a 500.

---

### Edge Cases

- **First/genesis entry**: the very first append in a workspace has `prev_hash = null`; verification
  treats null as the valid genesis predecessor.
- **Concurrent appends**: two mutations committing at the same instant must not both attach to the same
  `prev_hash`; appends serialize per workspace so the chain stays linear.
- **Mutation succeeds but audit append fails**: the system must not silently lose the record — the
  audit append commits with the mutation (same transaction) so a failed append rolls back the
  mutation. No successful mutation may exist without its audit entry.
- **Read-only / failed / rejected operations**: produce no audit entry (only effected mutations are
  logged).
- **Erasure / pseudonymization (Art. VIII)**: when a person's data is crypto-shredded or pseudonymized,
  the audit chain must remain verifiable — payloads are redacted/pseudonymized via the sanctioned
  mechanism without breaking hashes; the activity feed shows a placeholder actor.
- **Large payloads**: audit `payload` stores a bounded summary of the change, not unbounded blobs, so
  the chain and viewer stay performant.
- **Cross-workspace isolation**: audit reads, the feed, and verification operate strictly within one
  workspace; a head-hash from workspace A never validates against workspace B's entries.
- **Empty workspace**: `GET /v1/audit` returns an empty list with a valid envelope; the trust page
  shows "no entries yet" and a trivially-verified (empty) chain.
- **Time-travel target version missing**: if an activity item references a doc version that cannot be
  resolved, the deep-link degrades to the document's history view with an explanatory banner.
- **Pagination cursor tampering**: an invalid/garbage cursor returns a precise machine-readable error,
  never a 500.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST append exactly one audit ledger entry for every successful mutating
  operation: node create, node update, node delete, edge create, CRDT document op commit, and CRDT
  document restore.
- **FR-002**: The system MUST append an audit entry for every privileged/administrative action that
  changes authorization or workspace state (e.g., role/membership changes) once such actions exist, so
  the ledger is the complete accountability trail.
- **FR-003**: The system MUST NOT append an audit entry for an operation that fails validation, fails
  authorization, or is otherwise rejected — only effected mutations are recorded.
- **FR-004**: Each audit entry MUST record the resolved server-side principal (actor) — never a
  client-supplied identity — the action name, the target entity identifier, a bounded payload summary
  of the change, the workspace, and a timestamp.
- **FR-005**: Each audit entry MUST be chained to its predecessor via `prev_hash` = the previous
  entry's `hash`, with the first entry's `prev_hash` = null, forming a per-workspace tamper-evident
  hash chain.
- **FR-006**: The audit ledger MUST be append-only: the system MUST reject any attempt to update or
  delete an existing audit entry (enforced at the database layer).
- **FR-007**: Concurrent appends within one workspace MUST serialize so the chain remains strictly
  linear (no branch, no two entries sharing a `prev_hash`).
- **FR-008**: A successful mutation MUST NOT exist without a corresponding audit entry; the audit
  append and the mutation MUST be atomic with respect to each other (if the append cannot be recorded,
  the mutation is not considered successful).
- **FR-009**: The system MUST expose `GET /v1/audit` returning the calling workspace's audit entries
  in chain (seq) order, in the standard `{ data, meta }` envelope.
- **FR-010**: `GET /v1/audit` MUST support filtering by actor, action, target, and time range
  (from/to), and MUST support cursor-based pagination with the next cursor returned in `meta`.
- **FR-011**: The system MUST enforce that audit reads, the activity feed, and verification return
  data only for the caller's own workspace — workspace B's entries are never reachable from workspace A.
- **FR-012**: The system MUST restrict `GET /v1/audit` and the verification endpoint to roles with
  audit-read authority; unauthorized callers MUST receive a machine-readable error code (never a 500).
- **FR-013**: The system MUST provide an audit viewer UI that lists entries with actor, action,
  target, timestamp, and payload summary, and supports the same filters as the API.
- **FR-014**: The system MUST provide a workspace activity feed that is a projection merging the
  append-only audit trail and the CRDT op/version history into one reverse-chronological stream with
  plain-language descriptions.
- **FR-015**: Each activity-feed item that corresponds to a collaborative document change MUST
  deep-link into the time-travel view at the version matching that change.
- **FR-016**: The activity feed MUST page/scroll incrementally (load older items without refetching the
  whole history).
- **FR-017**: The system MUST provide a verification capability that recomputes a workspace's chain and
  returns `{ ok: true }` for an intact chain or `{ ok: false, brokenAt: <seq> }` identifying the first
  broken link.
- **FR-018**: The system MUST expose the current chain head-hash (the latest entry's hash) and entry
  count for a workspace so it can be independently re-derived from an exported entry list.
- **FR-019**: The system MUST provide a trust/status page that displays the head-hash, entry count,
  and verification status, and lets an authorized user trigger verification and see the result
  (including the broken seq on failure).
- **FR-020**: The head-hash computation MUST be deterministic and documented such that an external
  party re-deriving the chain from the entry list arrives at the identical head-hash.
- **FR-021**: Audit payloads MUST store a bounded change summary (not unbounded content), and the
  redaction/pseudonymization of personal data MUST occur without breaking the hash chain's
  verifiability (Art. V + Art. VIII coexistence).
- **FR-022**: All audit/activity/trust UI surfaces MUST render an error banner or boundary on failure
  and MUST never blank-screen (Art. IX); a 401 triggers exactly one refresh+retry, never a loop.
- **FR-023**: The activity feed MUST render entries whose actor has been removed or pseudonymized with
  a safe placeholder label, without failing and without leaking erased personal data.

### Key Entities *(graph model)*

- **Audit entry (ledger record)**: an append-only row in the per-workspace hash chain. Attributes:
  `seq` (monotonic order), `id`, `workspace_id`, `actor_id` (resolved principal), `action` (e.g.,
  `node.created`, `node.updated`, `node.deleted`, `edge.created`, `doc.op.committed`, `doc.restored`,
  `member.role.changed`), `target` (the affected node/edge/doc id), `payload` (bounded change summary),
  `prev_hash`, `hash`, `ip`, `created`. Not a graph node itself — it is the immutable provenance record
  *about* nodes/edges and their CRDT mutations.
- **Actor (principal)**: the server-resolved identity performing the action; in the graph model a
  Person node (`account`) related to the workspace via a `member-of` edge. Referenced by `actor_id`;
  may be pseudonymized after erasure.
- **Target entity**: the node, edge, or collaborative document the action affected; referenced by
  `target`. Document targets carry a version that links to CRDT history for time-travel.
- **Chain head**: the derived head-hash + entry count for a workspace; the public attestation surface
  on the trust page. A projection, not stored as a node.
- **Activity item**: a derived, read-only projection combining one audit entry (and/or CRDT op/version
  record) into a human-readable feed element with an optional time-travel deep-link target. Computed,
  never stored.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of successful mutating operations across all mutating routes produce exactly one
  audit entry (zero gaps, zero duplicates) when exercised by an end-to-end driver.
- **SC-002**: 0 successful mutations exist without a corresponding audit entry, and 0 audit entries
  exist for rejected/failed operations.
- **SC-003**: Under concurrent mutation load in a single workspace, the chain remains 100% linear and
  verification reports `ok: true` (no branched or duplicated `prev_hash`).
- **SC-004**: Any out-of-band tampering (forged row, altered payload, reordered entry) is detected by
  verification, which reports the exact `brokenAt` seq in 100% of injected-tamper cases.
- **SC-005**: An external party re-deriving the chain from the exported entry list computes a head-hash
  identical to the one published on the trust page in 100% of cases.
- **SC-006**: `GET /v1/audit` never returns another workspace's entries across read, filter, and
  pagination paths (0 cross-workspace leaks).
- **SC-007**: An administrator can locate every entry touching a specific node or actor within a chosen
  time window using the viewer's filters without reading the database directly.
- **SC-008**: From an activity-feed document-edit item, a member reaches the correct time-travel
  version in one click in 100% of resolvable cases.
- **SC-009**: All audit/activity/trust surfaces render a banner or boundary (never a blank screen) on
  every error path tested, and unauthorized API calls return a machine-readable error code rather than
  a 500.

## Assumptions

- The existing `AuditService.append/list/verify` over the append-only `audit_log` table
  (`packages/audit`) is the single ledger implementation; this epic wires it in and builds read/UI
  surfaces on top of it rather than introducing a second ledger.
- The append-only triggers on `audit_log` (and `crdt_ops`) already enforce immutability at the DB
  layer; this epic relies on them and does not weaken them.
- The actor recorded in each entry is the server-resolved `Principal` from the principal-resolution
  function (the dev header stand-in today, real auth later per epic 041); the ledger never trusts a
  client-supplied identity.
- Atomicity (FR-008) is achieved by appending the audit entry inside the same database transaction as
  the mutation; where a route is not already transactional, it is made so for this purpose. This is the
  chosen default over a best-effort post-write append.
- The activity feed reuses the existing CRDT history/time-travel endpoints (`/v1/docs/:docId/history`,
  `/at/:version`) for deep-linking; this epic adds the projection/merge, not a new time-travel engine.
- `GET /v1/audit` and verification are admin/audit-read scoped; the read-only activity feed is
  available to any workspace member (it shows only workspace-internal activity).
- Audit-read authorization reuses the existing role/permissions model; a dedicated `audit:read`
  capability is assumed and mapped to admin-tier roles by default.
- Pagination is cursor-based on `seq` (stable, append-only ordering) rather than offset-based.
- Personal-data redaction for erasure uses the sanctioned crypto-shred/pseudonymize mechanism (Art.
  VIII), out of scope to build here but assumed available; this epic ensures the chain stays verifiable
  through it.
- Real-time push of new activity (live-updating feed) is a nice-to-have; the v1 feed may poll/refresh,
  with live streaming deferred unless trivially available via existing ws infrastructure.
