# Feature Specification: Temporal Graph — Time-Travel, Diff & Non-Destructive Restore

**Feature Branch**: `011-temporal`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Time-travel over the collaborative document layer (PRD §7, Constitution Art. V): reconstruct a document's exact historical state as-of a version or a timestamp, scrub its op-log timeline, diff two versions ('what changed since'), and restore a prior version — where the restore is itself a NEW op so history stays intact and the action is reversible, never a destructive overwrite."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow's collaborative content (docs, rich-text fields, ordered lists) rides Yjs ops behind the
  @novaflow/crdt adapter and is persisted to an append-only `crdt_ops` log (DB triggers block
  UPDATE/DELETE) plus periodic snapshots. That append-only log is the source of truth for time-travel
  (Constitution Art. V). Before this feature the log could be appended to and replayed forward, but there
  was no service to ask "what did this document look like at version N / at time T", "what changed between
  two versions", or "put it back the way it was" — and crucially, no guarantee that a restore would not
  rewrite history. This feature adds @novaflow/temporal over the existing op log and wires three HTTP
  routes, turning the append-only log into a usable time-travel surface for the doc layer.
-->

### User Story 1 - Reconstruct a document's exact historical state (Priority: P1)

A workspace member (or any internal client: a future doc-history panel, an audit view, a diff UI) needs to
read what a collaborative document looked like at a specific point in its history — either at a known
op-log version (`server_seq`) or as-of a wall-clock timestamp. The append-only op log already records every
op with a monotonically increasing `server_seq`, a Lamport clock, a client id, and now a server-assigned
`created` timestamp; this story reconstructs the exact CRDT state by replaying from the nearest snapshot at
or before that version plus the ops since it.

**Why this priority**: This is the foundational time-travel primitive (PRD §7). Every other capability here
depends on it — diffing two versions is two reconstructions, and a non-destructive restore re-creates a
prior reconstructed state as a new op. Without exact as-of reconstruction there is no time-travel at all.

**Independent Test**: Append three single-character ops ('a', then 'b', then 'c') to a fresh doc, capturing
the `server_seq` returned for each. Call as-of reconstruction at each version and confirm the document text
is exactly `'a'`, then `'ab'`, then `'abc'` — proving each historical state is reconstructed precisely.

**Acceptance Scenarios**:

1. **Given** a document whose op log contains three ops at versions v1, v2, v3 building the text `a` → `ab`
   → `abc`, **When** the client reconstructs the document as-of v1, then v2, then v3, **Then** the
   reconstructed text is exactly `a`, `ab`, and `abc` respectively (state after applying every op with
   `server_seq <= version`).
2. **Given** a document with a stored snapshot taken at some version S and further ops after S, **When** the
   client reconstructs as-of a version `>= S`, **Then** reconstruction starts from the snapshot (applies its
   state, then only the ops with `server_seq > S` up to the requested version) rather than replaying from
   the beginning — and yields the identical state.
3. **Given** a document and an ISO-8601 timestamp T, **When** the client reconstructs as-of that timestamp,
   **Then** the state returned is the state at the highest `server_seq` whose op `created <= T` (the latest
   op at or before T); ops created after T are not applied.
4. **Given** a client requesting the op-log timeline for a document, **When** it asks for the history,
   **Then** it receives, in ascending `server_seq` order, an entry per op carrying `serverSeq`, `lamport`,
   `clientId`, and the `created` ISO timestamp — the data needed to scrub a timeline.

---

### User Story 2 - See what changed between two versions (Priority: P2)

A member comparing two points in a document's history wants a "what changed since I last looked" view (PRD
§7): for a text field, the before/after text and whether it changed; for an ordered list field, the items
added and the items removed between the two versions.

**Why this priority**: Diff is the human-facing read on top of as-of reconstruction. It is P2 because it is
pure composition over Story 1 (reconstruct `from`, reconstruct `to`, compare) and delivers no new
persistence — but it is the capability that makes time-travel legible.

**Independent Test**: On a doc that grew from `a` (v1) to `abc` (v3), request a text diff between v1 and v3
and confirm the result reports `before: 'a'`, `after: 'abc'`, `changed: true`. For a list field, seed two
versions and confirm the diff reports exactly the added and removed items.

**Acceptance Scenarios**:

1. **Given** a text field that read `a` at v1 and `abc` at v3, **When** the client diffs the text field
   between v1 and v3, **Then** the result is `{ before: 'a', after: 'abc', changed: true }`.
2. **Given** a text field whose value is identical at the two requested versions, **When** the client diffs
   it, **Then** `changed` is `false` and `before === after`.
3. **Given** an ordered-list field that held `['a','b']` at one version and `['b','c']` at another, **When**
   the client diffs the list between those versions, **Then** the result reports `added: ['c']` and
   `removed: ['a']` (set-style diff keyed by value; objects compared by their JSON form).

---

### User Story 3 - Restore a prior version without rewriting history (Priority: P1)

A member who wants to undo a stretch of edits restores the document's text to a chosen prior version. The
restore must NOT delete or rewrite any op in the log (the log is append-only and is the source of truth);
instead it appends a NEW op that re-creates the chosen historical text on top of the current state. The
restore is therefore auditable (it shows up as one more op in history) and reversible (a member can restore
forward again to the later state, because that later state is still in the log).

**Why this priority**: This is the headline safety property of the feature and of Constitution Art. V —
"Restores are new ops, never destructive overwrites." It is P1 because getting it wrong (a destructive
overwrite, or rewriting history) violates a NON-NEGOTIABLE constitutional principle. It depends on Story 1
(it reconstructs the target version's text to know what to restore to).

**Independent Test**: On a doc with ops at v1 (`a`), v2 (`ab`), v3 (`abc`), count the ops in the log, then
restore the text to v1. Confirm the log has exactly one MORE op than before (an op was added, nothing was
deleted), the current state is now `a`, AND the historical state at v3 is still `abc` (history intact). Then
restore to v3 and confirm the current state is `abc` again — proving the restore is reversible.

**Acceptance Scenarios**:

1. **Given** a document whose log has N ops and whose text at version v1 was `a`, **When** the member
   restores the text to v1, **Then** the log has exactly N+1 ops (one op was APPENDED, none deleted), and
   the current reconstructed text is `a`.
2. **Given** that same restore, **When** the member then reconstructs the document as-of an earlier version
   v3 that pre-dates the restore, **Then** the historical state at v3 is unchanged (`abc`) — the restore did
   not rewrite history.
3. **Given** the document was restored back to v1, **When** the member restores again to v3, **Then** the
   current reconstructed text is `abc` again (the restore is reversible because the later state survives in
   the append-only log).
4. **Given** a restore whose target text equals the document's current text (restoring to the state it is
   already in), **When** the restore runs, **Then** no op is appended and the operation reports that nothing
   was restored (the captured update is empty → `null`), so a no-op restore does not pollute the log.
5. **Given** an HTTP restore request, **When** it is processed, **Then** the caller must be an authenticated
   principal and must hold the `node:update` ability (the server enforces authorization; restore is a write
   to the doc's history), and the response reports whether a change was applied.

---

### Edge Cases

- **As-of a version below the first op / version 0**: reconstructing as-of a version that precedes every op
  (e.g. 0) replays no ops and yields the empty initial document state, not an error.
- **As-of a version above the latest op**: reconstructing as-of a version beyond the current head applies
  every existing op (there are none past the head to apply) and yields the current head state.
- **As-of a timestamp before any op exists**: no op has `created <= T`, so the computed version is 0 and the
  empty initial state is returned (not an error).
- **Snapshot newer than the requested version**: when the latest snapshot's version is GREATER than the
  requested version, the snapshot is NOT used as the base (it incorporates ops the caller has time-travelled
  before); reconstruction falls back to replaying ops from the beginning up to the requested version.
- **Restore to the current state (no-op)**: the captured update is empty; no op is appended and the result
  is `null` — the append-only log is not grown by a meaningless op.
- **Restoring an empty prior state**: if the target version's text was empty, the restore deletes the
  current text (as a new op) and inserts nothing, so the current state becomes empty — still via an appended
  op, history intact.
- **Empty history**: requesting history for a doc with no ops returns an empty timeline array, not an error.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST reconstruct a collaborative document's exact CRDT state as-of a given op-log
  version, defined as the state after applying every op whose `server_seq <= version`.
- **FR-002**: As-of-version reconstruction MUST use the load-path optimization of the append-only log: start
  from the latest snapshot whose `version <= requested version` (applying its state and counting it as the
  starting point), then apply only the ops with `server_seq` greater than the snapshot version up to the
  requested version. When no usable snapshot exists (or the latest snapshot is newer than the requested
  version), it MUST replay ops from the beginning.
- **FR-003**: The system MUST reconstruct a document's state as-of an ISO-8601 timestamp by selecting the
  highest `server_seq` whose op `created <= timestamp` and reconstructing as-of that version; ops created
  after the timestamp MUST NOT be applied.
- **FR-004**: The system MUST expose a document's op-log timeline (history) as an ascending-`server_seq`
  list of entries, each carrying `serverSeq`, `lamport`, `clientId`, and the server-assigned `created`
  ISO-8601 timestamp.
- **FR-005**: The system MUST diff a text field between two versions, returning the `before` text, the
  `after` text, and a `changed` boolean (`before !== after`), each side obtained by as-of reconstruction.
- **FR-006**: The system MUST diff an ordered-list field between two versions, returning the items `added`
  and the items `removed` as a set-style diff keyed by value (objects compared by their canonical JSON
  form), each side obtained by as-of reconstruction.
- **FR-007**: The system MUST restore a document's text to a prior version by appending a NEW op that
  re-creates that version's text on top of the current state — it MUST NOT delete, update, or rewrite any
  existing op in the log (the append-only log remains the source of truth, Constitution Art. V).
- **FR-008**: A restore whose re-created text equals the document's current text MUST append no op and MUST
  report that nothing was restored (return `null`), so a no-op restore does not grow the log.
- **FR-009**: After a restore, history MUST remain intact and the restore MUST be reversible: reconstructing
  as-of a pre-restore version MUST still yield that historical state, and restoring forward to a later
  version MUST yield that later state (because it survives in the append-only log).
- **FR-010**: The CRDT op record (`StoredOp`) and the Postgres op-log store MUST carry a server-assigned
  `created` ISO-8601 timestamp for every op (selected on `append` and on `listOps`), since timestamp-based
  time-travel (FR-003) and the history timeline (FR-004) depend on it.
- **FR-011**: The HTTP surface MUST expose, under `/v1`: a route to read a document's history, a route to
  read its reconstructed state as-of a version (base64-encoded CRDT state in the `{ data, meta }` envelope),
  and a route to restore a prior version.
- **FR-012**: Every temporal route MUST require an authenticated principal; the restore route MUST
  additionally enforce the `node:update` ability via the policy service (the server is the sole authority).
- **FR-013**: The restore route body MUST be validated by a JSON schema requiring an integer `version` and a
  string `clientId` with `additionalProperties: false`, so malformed input is rejected at the boundary
  rather than producing a 500.
- **FR-014**: All temporal routes MUST return the standard `{ data, meta }` envelope; the as-of route MUST
  return the reconstructed CRDT state base64-encoded, and the restore route MUST return whether a change was
  applied (`{ restored: boolean }`).

### Key Entities *(include if feature involves data)*

- **StoredOp** (op-log record): one appended CRDT update for a document — `serverSeq` (monotonic version),
  `docId`, the binary `op`, `lamport`, `clientId`, and `created` (the server-assigned ISO-8601 timestamp
  added by this feature). The append-only `crdt_ops` table is the source of truth for time-travel.
- **Snapshot**: a materialized CRDT state for a document at a given `version` (`server_seq` up to and
  including which it incorporates ops). Used as the base of as-of reconstruction to avoid replaying the full
  log; never required for correctness (the log alone suffices).
- **HistoryEntry**: a timeline element exposed to clients — `serverSeq`, `lamport`, `clientId`, `created` —
  the scrub-able op-log view of a document.
- **TextDiff**: the result of diffing a text field — `{ before, after, changed }`.
- **ArrayDiff<T>**: the result of diffing an ordered-list field — `{ added, removed }`, a set-style diff
  keyed by value.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a document built op-by-op, as-of reconstruction returns the exact text at every version
  (100% of versions reconstruct to the precise historical state — proven by the named invariant test).
- **SC-002**: A restore appends exactly one op and deletes zero ops: the log size after a restore is
  exactly `previous + 1` (or `+0` for a no-op restore), never less — history is never destroyed.
- **SC-003**: After any restore, reconstructing as-of a pre-restore version still yields that historical
  state in 100% of cases (history intact), and a forward restore recovers the later state (reversible).
- **SC-004**: A text diff between two versions correctly reports `changed` (true iff the text differs) and
  the exact `before`/`after`, and a list diff reports the exact added/removed sets, in 100% of cases.
- **SC-005**: Timestamp-based as-of reconstruction selects the latest op at or before the timestamp in 100%
  of cases (ops after the timestamp are never applied).
- **SC-006**: No temporal route returns a 500 for malformed restore input: a missing/invalid `version` or
  `clientId`, or an extra property, is rejected by the route schema as a typed 4xx.

## Assumptions

- This feature is scoped to the **document/CRDT** layer (collaborative content over `crdt_ops`). As the
  commit notes, workspace/node-level NovaQL `asOf` is a deliberate follow-up: nodes are LWW-updated in place
  and are not yet routed through the op log, so node-version history does not exist to time-travel over.
- Reconstruction relies on the existing `@novaflow/crdt` adapter (`createDoc`, `applyUpdate`, `captureUpdate`,
  `text`, `list`, `encodeState`) and the existing `OpLogStore` port (`listOps`, `latestSnapshot`, `append`);
  this feature adds NO new persistence and NO new table.
- The append-only guarantee that makes restore safe is enforced by the database triggers shipped in earlier
  features (`001-database-foundation`, `006-crdt-core`) that block UPDATE/DELETE on `crdt_ops`; this feature
  depends on that guarantee rather than re-implementing it.
- The `created` timestamp is **server-assigned** (the DB `created` column on `crdt_ops`), normalized to an
  ISO-8601 string by the Postgres store; clients do not supply it.
- `restoreText` restores the **text** field of a doc (default field name `content`); list/text diffs accept
  an explicit field name. A general structured restore beyond text is out of scope for v1.
- The list diff is a value-set diff ("what items are in one and not the other"), not a positional/edit-script
  diff; reordering with the same membership reports no added/removed items.
- The as-of HTTP route returns the reconstructed CRDT state as a base64-encoded binary update for a client
  to materialize; it does not render the document server-side.
- Authorization reuses the existing `@novaflow/permissions` `PolicyService` and the existing principal
  resolution (`requirePrincipal`); restore gates on `node:update`, the existing write ability for a node/doc.
- Safety invariant guarding this feature: **TIME-TRAVEL** — as-of reconstructs each historical state exactly,
  and a restore is itself a NEW op so history stays intact and the restore is reversible — proven by a named
  invariant test (Constitution Principle V; also Principle IV CRDT correctness).
