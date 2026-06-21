# Feature Specification: CRDT Core — Yjs adapter, op-log, snapshots, scalar LWW

**Feature Branch**: `006-crdt-core`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "@novaflow/crdt — the collaborative content engine behind a swappable Yjs
adapter (PRD §3, §5.3). Collaborative content (rich text, checklists, board layout, doc bodies) rides Yjs
binary ops persisted to an append-only op log; scalar node/edge metadata (status, assignee, due) uses an
LWW register. Load is latest-snapshot + ops-since for fast load, with full op history preserved for
time-travel. Merges are deterministic and order-independent (Art. IV, V)."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native and real-time: many people edit the same task body, checklist, board, or doc
  at once, often offline. This feature is the convergence spine that makes that safe — collaborative
  content is Yjs ops behind one swappable adapter, the server log is append-only so history powers
  time-travel, scalars converge by an LWW register, and a long-lived doc still loads fast via snapshots.
  Each slice below is independently testable: the in-memory CRDT primitives, the durable op-log + load
  path, and the scalar register can each be exercised on their own.
-->

### User Story 1 - Concurrent offline edits converge with no lost or duplicated data (Priority: P1)

Two workspace members edit the same collaborative content — a checklist, a rich-text body — at the same
time, possibly offline. When their changes sync, both clients must end up with the *same* document, with
every edit preserved (nothing lost) and no edit applied twice (nothing duplicated), no matter which order
the updates happened to arrive in. The application never hand-writes ops: a mutation is run inside one Yjs
transaction and captured as a single binary update through the `@novaflow/crdt` adapter.

**Why this priority**: This is the core promise of a real-time collaborative product and the constitution's
CRDT-correctness article (IV). If concurrent edits could lose or duplicate data, every collaborative
surface (task bodies, checklists, board layout, doc bodies) would be untrustworthy. It is the hard
foundation every collaborative feature inherits, and it is provable in memory with no database.

**Independent Test**: Seed a doc with a checklist item, fork it into two replicas, make a different edit on
each replica offline, exchange the two binary updates in *opposite* orders, and confirm both replicas hold
the union of all items in identical order. Repeat with two concurrent text inserts and confirm both
replicas converge to the same string containing every inserted run.

**Acceptance Scenarios**:

1. **Given** a checklist doc seeded with `milk`, forked into replicas A and B, **When** A appends `eggs`
   and B appends `bread` offline and the two updates are exchanged in opposite orders, **Then** both A and
   B hold exactly `{milk, eggs, bread}` (a union — nothing lost), and A's list equals B's list (converged
   identically).
2. **Given** a text doc seeded with `hello `, forked into replicas A and B, **When** A appends `world` at
   the end and B prepends `>> ` at the start, offline, and the updates are exchanged in opposite orders,
   **Then** both replicas converge to the same string, which still contains `hello ` and `world` and starts
   with `>> ` — no character lost, none duplicated.
3. **Given** any mutation expressed as a closure over a doc, **When** it is run through `captureUpdate`,
   **Then** exactly one binary `Update` is produced inside a single Yjs transaction and the update handler
   is detached afterward (no leaked listeners), and applying that update to a peer reproduces the mutation.

---

### User Story 2 - A long-lived doc loads fast while full history is preserved for time-travel (Priority: P1)

A collaborative doc accumulates a long op history. A client opening it should not have to replay every op
from the beginning of time; it loads from the latest periodic snapshot plus only the ops appended since
that snapshot. Crucially, taking a snapshot must NOT delete any server ops — the full op log stays intact
so time-travel (PRD §7) can still reconstruct any past state. The state produced by snapshot + ops-since
MUST be byte-for-byte equivalent to a full replay and to the live document.

**Why this priority**: This is the constitution's temporal / append-only article (V). It is what makes
collaborative docs both *scalable* (fast load via compaction on the load path) and *trustworthy* (history
is never destroyed). The server log is the source of truth; GC happens on the load path and on the client,
never by deleting server ops.

**Independent Test**: Append N ops to a doc, take a snapshot at version N, append M more ops, then load the
doc; assert the loaded state equals a from-scratch full replay of all N+M ops and equals the live document.
Separately, take a snapshot and assert the op log still lists every original op (count unchanged).

**Acceptance Scenarios**:

1. **Given** a doc with 10 committed ops and a snapshot taken at version 10, plus 5 more ops appended after
   it, **When** the doc is loaded via `CrdtService.load`, **Then** the loaded state equals a full replay of
   all 15 ops and equals the live document, with all 15 items present.
2. **Given** a doc with 6 committed ops, **When** a snapshot is taken, **Then** `listOps(docId)` still
   returns all 6 ops (snapshotting is append-only and non-destructive — time-travel history intact).
3. **Given** a `CrdtService` configured with `snapshotEvery: N`, **When** the op whose `server_seq` is a
   multiple of N is committed, **Then** an automatic snapshot is saved at that version; with
   `snapshotEvery: 0`, snapshots are taken only on explicit request.
4. **Given** ops committed against a doc, **When** they are committed, **Then** each receives a per-doc
   monotonic Lamport timestamp (max-for-doc + 1) and a server-assigned `server_seq`, and `listOps(sinceSeq)`
   returns only ops strictly after `sinceSeq`, in ascending `server_seq` order.

---

### User Story 3 - Scalar metadata converges by last-write-wins (Priority: P1)

Node and edge scalar metadata — a task's `status`, `assignee`, `due` — is single-valued: concurrent writers
can each set it, and the system must deterministically pick one winner that all replicas agree on. The
winner is the highest Lamport timestamp; ties break by server-seq; remaining ties break by client id. The
resolution is pure and order-independent — feeding the same set of writes in any order yields the same
value.

**Why this priority**: Scalars are the other half of CRDT correctness (Art. IV): collaborative *content*
uses Yjs, single-valued *scalars* use an LWW register. Status/assignee/due are among the most-edited fields
in the product; a non-deterministic resolution would mean two clients disagree on a task's status.

**Independent Test**: Build a set of scalar writes with mixed Lamport/server-seq/client-id values including
a Lamport tie, resolve it, and confirm the documented winner; reverse the input order and confirm the same
winner; resolve an empty set and confirm `undefined`.

**Acceptance Scenarios**:

1. **Given** scalar writes with Lamport values `1, 3, 3, 2` (the two `3`s differing by server-seq `20` vs
   `21`), **When** they are resolved, **Then** the winner is the write with the higher server-seq among the
   highest-Lamport pair (`server_seq 21`), not the one with the largest server-seq overall.
2. **Given** the same set of writes in reverse order, **When** resolved, **Then** the winner is identical
   (order-independent).
3. **Given** an empty set of writes, **When** resolved, **Then** the result is `undefined`.
4. **Given** two writes equal on Lamport and server-seq, **When** resolved, **Then** the tie breaks
   deterministically by the lexicographically greater client id.

---

### Edge Cases

- **Updates arrive out of order / duplicated**: Yjs CRDT semantics make `applyUpdate` commutative and
  idempotent for the convergence property — exchanging two concurrent updates in opposite orders converges,
  and re-applying an already-seen update does not duplicate data.
- **Empty mutation**: `captureUpdate` over a closure that mutates nothing returns an empty `Uint8Array`;
  applying it is a no-op.
- **Load with no snapshot**: `load` starts from an empty doc and replays all ops from `server_seq 0`.
- **Load with snapshot but no later ops**: `throughSeq` is the snapshot's `version`; no extra ops are
  replayed.
- **Snapshot upsert at an existing version**: `saveSnapshot` is idempotent on `(doc_id, version)` — it
  overwrites the stored state and refreshes `created` rather than erroring or duplicating.
- **Append-only enforcement**: any attempt to UPDATE or DELETE a row in `crdt_ops` is blocked at the
  database by a trigger (provided by the database foundation), so the op log cannot be silently rewritten.
- **Client log growth**: a client that retains unbounded op history is capped by `boundLocalLog`, which
  keeps only the most-recent `maxOps` ops after a `keepAfterSeq` watermark — the *server* log is untouched.
- **Lamport tie on scalars**: resolved deterministically by server-seq then client id, so two replicas never
  diverge on a single-valued field.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The package MUST wrap Yjs behind a thin internal adapter (`@novaflow/crdt`'s `yjs-adapter`)
  so the collaborative-content engine can be swapped without changing callers (PRD §3). Collaborative
  collections are exposed by name as `text`, `list`, and `map` accessors over a `CrdtDoc`.
- **FR-002**: The adapter MUST express a mutation as a single binary update via `captureUpdate`, which runs
  the mutation inside one Yjs transaction, captures the emitted update, and detaches its listener afterward;
  callers MUST NOT hand-craft ops.
- **FR-003**: The adapter MUST provide `createDoc`, `applyUpdate`, `encodeState` (full doc as one update,
  used for snapshots), `encodeStateVector`, `mergeUpdates`, and `diffUpdate` (the delta needed to bring a
  peer at a given state vector up to date).
- **FR-004**: Concurrent edits to the same collaborative content MUST converge to an identical state
  regardless of the order updates are applied, with no lost and no duplicated data (CRDT convergence).
- **FR-005**: The package MUST define an `OpLogStore` port with `append`, `listOps(sinceSeq)`,
  `latestSnapshot`, and `saveSnapshot`, decoupling the CRDT engine from any specific persistence.
- **FR-006**: `append` MUST persist a binary op for a `(workspaceId, docId, clientId)` and assign it a
  server-side `server_seq` and a per-doc monotonic Lamport timestamp (`max(lamport for doc) + 1`),
  returning the stored op with both.
- **FR-007**: `listOps(docId, sinceSeq)` MUST return only ops with `server_seq` strictly greater than
  `sinceSeq`, ordered ascending by `server_seq`; with no `sinceSeq` it returns the full op history.
- **FR-008**: The PostgreSQL adapter (`PgOpLogStore`) MUST store ops in the append-only `crdt_ops` table and
  snapshots in `crdt_snapshots`, marshalling `Uint8Array` ops to/from `bytea`, and MUST NOT issue any
  UPDATE/DELETE against `crdt_ops` (append-only history).
- **FR-009**: `saveSnapshot` MUST be idempotent on `(doc_id, version)`: an existing snapshot at that version
  is overwritten (state replaced, `created` refreshed) rather than duplicated.
- **FR-010**: `CrdtService.load(docId)` MUST reconstruct a doc from the latest snapshot plus the ops since
  it (fast load / compaction on the load path), returning the doc and the highest `server_seq` incorporated
  (`throughSeq`).
- **FR-011**: The state produced by `load` (snapshot + ops-since) MUST be equivalent to a full op replay
  from `server_seq 0` and to the live document (reconstruct invariant).
- **FR-012**: `CrdtService.commit(input)` MUST append the op via the store and, when `snapshotEvery > 0`
  and the new op's `server_seq` is a multiple of it, MUST take an automatic snapshot; `snapshotEvery: 0`
  means snapshots are taken only on explicit `snapshot(...)` calls.
- **FR-013**: `CrdtService.snapshot` MUST capture the full doc state (`encodeState`) at the loaded
  `throughSeq` as the snapshot `version`, and MUST NOT delete any server ops — full op history (time-travel)
  remains intact after snapshotting.
- **FR-014**: The package MUST provide a scalar register CRDT: `resolveScalar(writes)` returns the
  last-write-wins value ordered by Lamport, then `serverSeq`, then `clientId`; `compareScalar` exposes that
  total order; resolution MUST be pure and order-independent and MUST return `undefined` for no writes.
- **FR-015**: The package MUST provide `boundLocalLog(ops, maxOps, keepAfterSeq)`: a pure function that
  bounds a *client's* retained op history to the most-recent `maxOps` ops after a `keepAfterSeq` watermark,
  leaving the append-only server log untouched (PRD §11 bounded local history).
- **FR-016**: The package's public surface MUST be exported from a single `index.ts` barrel so consumers
  import the adapter, the op-log port, the Postgres adapter, the service, and the scalar register from one
  entrypoint, built ESM-first via `tsup` for Node.

### Key Entities *(include if feature involves data)*

- **CrdtDoc**: a Yjs document — the in-memory collaborative state. Holds named collections (`text` /
  `list` / `map`). Mutations produce binary `Update`s; never edited by hand.
- **Update**: a `Uint8Array` of Yjs binary op data — either a single captured mutation or a full encoded
  doc state (snapshot). The unit persisted to the op log and exchanged between peers.
- **StoredOp**: a persisted op — `serverSeq` (server-assigned global order), `docId`, the binary `op`,
  `lamport` (per-doc monotonic), `clientId`, and server-assigned `created` (ISO-8601, used by time-travel).
- **Snapshot**: a compacted doc state — `docId`, `version` (the `server_seq` up to and including which it
  incorporates ops), and the binary `state`. The fast-load anchor; never replaces history.
- **AppendOpInput**: the input to `append`/`commit` — `workspaceId`, `docId`, the binary `op`, and
  `clientId`.
- **ScalarWrite**: one write to a single-valued field — `value`, `lamport`, `serverSeq`, `clientId`. The
  unit resolved by the LWW register.
- **`crdt_ops` (table)**: append-only op log — `server_seq bigserial`, `workspace_id`, `doc_id`, `op bytea`,
  `lamport`, `client_id`, `created`; indexed by `(doc_id, server_seq)` and `(workspace_id, doc_id,
  server_seq)`; UPDATE/DELETE blocked by trigger. (Provided by the database foundation; consumed here.)
- **`crdt_snapshots` (table)**: compacted state — `(doc_id, version)` primary key, `state bytea`, `created`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Two replicas applying two concurrent edits in opposite orders converge to byte-identical state
  in 100% of cases, with zero lost and zero duplicated items/characters (proven by the convergence
  invariant).
- **SC-002**: For a doc with a snapshot at version N and M later ops, the state from `load` equals a full
  replay of all N+M ops and equals the live document in 100% of cases (proven by the reconstruct invariant).
- **SC-003**: Taking a snapshot deletes zero server ops — after snapshotting, the op log returns exactly the
  same op count as before (100% history retention; time-travel intact).
- **SC-004**: Scalar resolution is order-independent: resolving any set of writes and its reverse yields the
  identical winner in 100% of cases; an empty set yields `undefined`.
- **SC-005**: Loading a long-lived doc replays only the ops appended *since* the latest snapshot, not the
  full history — the number of ops replayed on load is bounded by ops-since-snapshot, not total ops.
- **SC-006**: The whole package's test suite (55 tests at merge: unit + DB-backed integration +
  convergence and reconstruct invariants) is green; DB-backed suites skip cleanly when `TEST_DATABASE_URL`
  is unset.

## Assumptions

- The `crdt_ops` and `crdt_snapshots` tables and their append-only triggers already exist (created by the
  database-foundation feature, `@novaflow/database`); this feature *consumes* them and adds no migration.
- DB-backed integration and reconstruct tests run against `TEST_DATABASE_URL` and skip cleanly when it is
  unset (`describe.skipIf(!hasTestDb)`), using the `@novaflow/database/testing` harness
  (`createTestPool` / `applyMigrations` / `resetDatabase`).
- Yjs (`yjs@^13.6.20`) is the collaborative-content engine, used only through the `@novaflow/crdt` adapter
  so it remains swappable (PRD §3); callers never import `yjs` directly.
- This feature ships the in-memory CRDT primitives, the durable op-log + load/snapshot path, and the scalar
  register. It does NOT ship the HTTP/WebSocket op endpoints, Conflict Cards, the add-wins observed-remove
  *set* CRDT, or a browser-safe subpath — those are later features (e.g. `025-crdt-browser` adds the
  `@novaflow/crdt/browser` subpath).
- `doc_id` is an opaque uuid identifying a collaborative document (e.g. a task body, a checklist); a node may
  own one or more docs. Mapping docs to graph nodes is out of scope for this package.
- The scalar register and `boundLocalLog` are pure functions with no I/O, usable on both server and client.
- Safety invariants guarding this feature: **CONVERGENCE** — two offline edits merge to a union with no lost
  or duplicated data, order-independent (constitution Principle IV); and **RECONSTRUCT** — `load(snapshot +
  ops-since)` equals a full replay equals the live doc, and snapshotting preserves full op history
  (constitution Principle V). Both are proven by named invariant tests shipped in this package.
