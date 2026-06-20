# Feature Specification: Database Foundation — Authoritative Graph Store & Append-Only Triggers

**Feature Branch**: `001-database-foundation`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Database foundation — the authoritative Postgres graph store every NovaFlow feature inherits (PRD §5.2): raw `nodes`/`edges`/`crdt_ops`/`crdt_snapshots` plus tenancy and audit tables, adjacency + GIN + partial indexes, append-only triggers on the op log and audit log, an inline-SQL migration runner, and the `pg` pool + test harness all DB-backed features build on. The first deliberate-deviation slice: raw `pg` + hand-written SQL migrations instead of an ORM."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native: every entity is a node, every relationship an edge. Nothing graph-shaped can
  exist until there is a place to put it. This feature is the floor of the whole product — the physical
  schema, its safety triggers, and the test harness every DB-backed feature inherits. There is no UI and
  no HTTP here; the "users" are the platform itself (later application services) and the engineers who
  build on top of this package. Each story below is an independently demonstrable slice of that floor.
-->

### User Story 1 - A durable, graph-shaped, multi-tenant schema to build on (Priority: P1)

The platform needs a physical home for the graph: workspaces, accounts and membership for tenancy, `nodes`
and `edges` for the graph itself, `crdt_ops` and `crdt_snapshots` for collaborative content and
time-travel, and an `audit_log` for the activity ledger — all created idempotently by a single migration
runner so any environment (CI, a developer laptop, a self-host) can stand the schema up from nothing and
re-run safely. Every graph row carries `workspace_id`, making workspace isolation a property of the schema
rather than an afterthought.

**Why this priority**: This is the absolute foundation (PRD §5.2). Nothing else in NovaFlow — no node API,
no edge API, no CRDT sync, no audit ledger — can exist without these tables and the runner that applies
them. It is the hard dependency of every downstream feature; without it the product has no storage at all.

**Independent Test**: Point the runner at an empty Postgres database, apply the migrations, and confirm the
core graph + CRDT + audit tables exist; insert a `Task` node into a workspace and read it back by
`(workspace_id, type)`; re-run the runner and confirm it applies nothing (idempotent). Delivers value on
its own: the schema is now stand-up-able and graph data can be persisted and queried.

**Acceptance Scenarios**:

1. **Given** an empty Postgres database, **When** the migration runner is applied, **Then** the tables
   `workspaces`, `accounts`, `crdt_ops`, `crdt_snapshots`, `edges`, `nodes`, and `audit_log` all exist in
   the public schema.
2. **Given** the schema is applied and a workspace exists, **When** a `Task` node is inserted with
   `properties = {"title":"Ship"}` and then queried by `WHERE workspace_id=$1 AND type='Task'`, **Then**
   the node is returned and its `properties->>'title'` reads back as `Ship`.
3. **Given** the schema has already been applied, **When** the runner is applied a second time against the
   same database, **Then** it records and applies no further migrations (idempotent re-run) and does not
   error.
4. **Given** a fresh database, **When** the runner applies a migration, **Then** the migration body and its
   `_migrations` bookkeeping row commit together in a single transaction, so a failure mid-migration leaves
   the database unchanged (rolled back) rather than partially migrated.

---

### User Story 2 - Tamper-evident history: the op log and audit log are append-only (Priority: P1)

NovaFlow's history is the source of truth for time-travel, and its audit log is the basis of the activity
ledger and compliance. Both must be tamper-evident: once an op or audit row is written, no client — not
even one with full SQL access — may rewrite or erase it. The schema enforces this physically with database
triggers that reject `UPDATE` and `DELETE` on `crdt_ops` and `audit_log`, so the append-only guarantee
holds beneath the application layer. `TRUNCATE` remains exempt (row-level triggers do not fire on it) so
the test harness can still reset between cases.

**Why this priority**: This is the constitution's NON-NEGOTIABLE temporal/append-only principle (Art. V)
made physical at the lowest layer. Time-travel and audit cannot be trusted if history can be silently
edited; pushing the guarantee into database triggers means every higher layer inherits it for free. It is
P1 because it is the named safety invariant of this feature and a structural prerequisite for the CRDT and
audit epics.

**Independent Test**: Seed a workspace, insert a `crdt_ops` row and an `audit_log` row, then attempt an
`UPDATE` and a `DELETE` on each and confirm both are rejected with an `append-only` error; separately
confirm a `TRUNCATE` of those tables still succeeds (so the harness reset works).

**Acceptance Scenarios**:

1. **Given** a `crdt_ops` row exists, **When** an `UPDATE crdt_ops SET lamport = 99` is attempted, **Then**
   the statement is rejected with an error matching `append-only` and the row is unchanged.
2. **Given** a `crdt_ops` row exists, **When** a `DELETE FROM crdt_ops` is attempted, **Then** the
   statement is rejected with an `append-only` error and the row is unchanged.
3. **Given** an `audit_log` row exists, **When** an `UPDATE` or a `DELETE` on `audit_log` is attempted,
   **Then** the statement is rejected with an `append-only` error and the row is unchanged.
4. **Given** rows exist in `crdt_ops` and `audit_log`, **When** the test harness runs `TRUNCATE` over those
   tables, **Then** the truncate succeeds (row triggers are exempt) and both tables are left empty.

---

### User Story 3 - The graph is efficiently traversable and queryable (Priority: P2)

Reading the graph must be cheap from the start: nodes filtered by `(workspace_id, type)`, nodes filtered on
their JSON `properties`, edges traversed from *either* endpoint, and the op log read in document order.
This story is the set of indexes that make those access patterns indexed rather than sequential scans:
`(workspace_id, type)` plus a GIN index over `properties` plus a partial index restricted to live
(`deleted IS NULL`) nodes; bidirectional adjacency indexes on edges (outgoing `from_id` and incoming
`to_id`); and a `(doc_id, server_seq)` index for ordered op replay.

**Why this priority**: Graph-native means traversal-heavy. Getting the indexes right at schema-creation
time means every downstream read (impact analysis, dependency views, CRDT load) is indexed by default. It
is P2 only because the schema and its safety triggers (US1, US2) must exist first; the indexes ride along
in the same `init` migration.

**Independent Test**: Apply the schema, then inspect `pg_indexes` and confirm the bidirectional edge
adjacency indexes, the GIN index on node `properties`, and the partial live-node index are present; insert
an `A depends_on B` edge and confirm it is reachable both as an outgoing edge of A and an incoming edge of
B.

**Acceptance Scenarios**:

1. **Given** the schema is applied, **When** the indexes on `edges` are inspected, **Then** both
   `edges_out_idx` (`workspace_id, from_id, type`) and `edges_in_idx` (`workspace_id, to_id, type`) exist,
   so an edge is indexed for traversal from both of its endpoints.
2. **Given** the schema is applied, **When** the indexes on `nodes` are inspected, **Then** the GIN index
   `nodes_properties_gin` over `properties` and the partial index `nodes_live_idx` (over
   `(workspace_id, type) WHERE deleted IS NULL`) both exist.
3. **Given** a workspace with nodes A and B and an edge `A depends_on B`, **When** outgoing edges of A are
   queried by `(workspace_id, from_id, type)`, **Then** the edge to B is returned; **And When** incoming
   edges of B are queried by `(workspace_id, to_id, type)`, **Then** the edge from A is returned.

---

### User Story 4 - A test harness every DB-backed feature inherits (Priority: P2)

Every future DB-backed feature needs the same three things: a way to skip cleanly when no test database is
configured, a way to apply the schema once per process, and a way to reset all rows between test cases. This
story is that shared harness — `hasTestDb`, `createTestPool`, `applyMigrations`, and `resetDatabase` — plus
the `pg` pool helpers (`createPool`, `getPool`, `closePool`) the application and one-off scripts use, and a
`db:push` CLI for standing the schema up against a real `DATABASE_URL`.

**Why this priority**: The harness is what makes the constitution's "DB-backed tests skip cleanly when
`TEST_DATABASE_URL` is unset" gate rule cheap to honor everywhere. It is the test-time twin of the schema
itself. P2 because it has no value until there is a schema to apply and reset (US1).

**Independent Test**: With `TEST_DATABASE_URL` unset, confirm `hasTestDb` is false and DB-backed suites
skip rather than fail; with it set, confirm `createTestPool` + `applyMigrations` stand the schema up and
`resetDatabase` empties every table (leaf→root TRUNCATE) between cases.

**Acceptance Scenarios**:

1. **Given** `TEST_DATABASE_URL` is unset, **When** a DB-backed suite is loaded, **Then** `hasTestDb` is
   `false` and the suite skips cleanly (`describe.skipIf(!hasTestDb)`) without attempting a connection.
2. **Given** `TEST_DATABASE_URL` is set, **When** `applyMigrations` is called more than once in a process,
   **Then** the schema is applied exactly once (memoized) and subsequent calls are no-ops.
3. **Given** the schema is applied and tables hold rows, **When** `resetDatabase` is called, **Then** every
   table in the canonical truncation order is emptied (`TRUNCATE ... RESTART IDENTITY CASCADE`) — including
   the append-only `crdt_ops` and `audit_log`, which TRUNCATE bypasses.
4. **Given** `DATABASE_URL` (or `TEST_DATABASE_URL`) is set, **When** the `db:push` CLI is run, **Then** the
   migrations are applied and the command reports which migrations it applied (or that the schema is already
   up to date); with neither variable set it exits non-zero with a clear message.

---

### Edge Cases

- **Runner applied to an already-migrated database**: the runner consults its `_migrations` table and
  applies only not-yet-recorded migrations; a fully-migrated database yields zero applied migrations and no
  error (idempotent).
- **A migration fails partway**: the migration body and its `_migrations` insert run inside one
  transaction; on error the transaction is rolled back and the connection released, so the database is never
  left half-migrated.
- **Client with raw SQL access tries to rewrite history**: an `UPDATE`/`DELETE` on `crdt_ops` or
  `audit_log` is rejected by the `novaflow_block_mutation` trigger with `restrict_violation`, regardless of
  the caller's privileges (the guarantee lives in the database, not the app).
- **Test reset must still clear append-only tables**: `resetDatabase` uses `TRUNCATE`, which does not fire
  row-level triggers, so the harness can wipe `crdt_ops`/`audit_log` between cases even though `DELETE` is
  blocked.
- **Duplicate account email**: a partial unique index on `lower(email) WHERE deleted IS NULL` enforces
  case-insensitive email uniqueness only among live accounts, leaving soft-deleted rows out of the
  constraint.
- **No `DATABASE_URL`/`TEST_DATABASE_URL` configured**: pool/harness helpers and the `db:push` CLI fail
  fast with an explicit "not set" message rather than connecting to an unintended default.
- **Bundle path fragility**: migration SQL is inlined as TypeScript string constants (not read from `.sql`
  files), so the package behaves the same whether run from `src` or the built `dist` (no `import.meta.url`
  / fs path assumptions).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The schema MUST define the multi-tenancy core — `workspaces`, `accounts`, and
  `workspace_members` (a `(workspace_id, account_id)` join with a `role`) — with `workspace_members`
  foreign-keyed to both `workspaces` and `accounts`.
- **FR-002**: Every graph row MUST carry a `workspace_id` (workspace isolation as a schema property,
  Art. II): `nodes` and `edges` are foreign-keyed to `workspaces`, and `crdt_ops` carries `workspace_id`.
- **FR-003**: The schema MUST define `nodes` (id, `workspace_id`, `type`, `properties` jsonb,
  created/updated timestamps, and a `deleted` soft-delete marker), with a default `gen_random_uuid()`
  primary key.
- **FR-004**: The schema MUST define `edges` as directed relationships (id, `workspace_id`, `from_id`,
  `to_id` both foreign-keyed to `nodes`, `type`, `properties` jsonb, `created`, and a `deleted` soft-delete
  marker).
- **FR-005**: The schema MUST define `crdt_ops` as the collaborative op log — a `bigserial server_seq`
  primary key, `workspace_id`, `doc_id`, the op payload as `bytea`, a `lamport` bigint, a `client_id`, and
  `created` — so collaborative content is stored as binary ops in server-sequence order.
- **FR-006**: The schema MUST define `crdt_snapshots` (`doc_id`, `version`, `state` bytea, `created`) keyed
  by `(doc_id, version)` as the compacted-state / GC anchor for fast document load.
- **FR-007**: The schema MUST define an append-only `audit_log` with the hash-chain columns present from the
  start (`seq` bigserial, `workspace_id`, `actor_id`, `action`, `target`, `payload`, `prev_hash`, `hash`,
  `ip`, `created`), so the later audit-ledger feature can populate the chain without a schema change.
- **FR-008**: The schema MUST block `UPDATE` and `DELETE` on `crdt_ops` and on `audit_log` via database
  triggers (`crdt_ops_append_only`, `audit_log_append_only`) backed by a `novaflow_block_mutation` function
  that raises an `append-only` exception with SQLSTATE `restrict_violation` (Art. V tamper-evidence).
- **FR-009**: The append-only triggers MUST be `FOR EACH ROW` so that `TRUNCATE` (which does not fire
  row-level triggers) remains permitted, allowing the test harness to reset those tables.
- **FR-010**: `nodes` MUST be indexed for `(workspace_id, type)` lookup, for JSON `properties` containment
  via a GIN index, and for live-node lookup via a partial index `WHERE deleted IS NULL`.
- **FR-011**: `edges` MUST carry bidirectional adjacency indexes — an outgoing index on
  `(workspace_id, from_id, type)` and an incoming index on `(workspace_id, to_id, type)`, both partial
  `WHERE deleted IS NULL` — so an edge is traversable from both of its endpoints.
- **FR-012**: `crdt_ops` MUST be indexed for ordered replay by `(doc_id, server_seq)` and by
  `(workspace_id, doc_id, server_seq)`.
- **FR-013**: `accounts` MUST enforce case-insensitive email uniqueness among live rows via a partial
  unique index on `lower(email) WHERE deleted IS NULL`.
- **FR-014**: A migration runner MUST apply not-yet-recorded migrations in declared order, each inside its
  own transaction together with its `_migrations` bookkeeping insert; a re-run MUST apply nothing
  (idempotent) and MUST return the names actually applied.
- **FR-015**: Migration SQL MUST be inlined as TypeScript string constants (not loaded from `.sql` files on
  disk) so the package is bundle-safe between `src` and `dist`.
- **FR-016**: The package MUST expose `pg` pool helpers — `createPool` (isolated pool from a config or
  connection string), `getPool` (lazily-created process-wide primary pool from `DATABASE_URL`, throwing if
  unset), and `closePool`.
- **FR-017**: The package MUST expose a test harness (`@novaflow/database/testing`): `hasTestDb` (true iff
  `TEST_DATABASE_URL` is set), `createTestPool`, `applyMigrations` (apply-once-per-process, memoized), and
  `resetDatabase` (TRUNCATE all tables in the canonical leaf→root order with `RESTART IDENTITY CASCADE`).
- **FR-018**: DB-backed suites MUST skip cleanly when `TEST_DATABASE_URL` is unset (via
  `describe.skipIf(!hasTestDb)`), never failing or hanging on a missing database.
- **FR-019**: The package MUST provide a `db:push` CLI that applies the migrations against `DATABASE_URL`
  (falling back to `TEST_DATABASE_URL`), reports what it applied, and exits non-zero with a clear message if
  neither variable is set.
- **FR-020**: The package MUST export canonical table-name constants (`TABLES`) and a `TRUNCATE_ORDER`
  (leaf→root) so consumers and the harness reference table names and reset order from one source of truth.

### Key Entities *(include if feature involves data)*

- **Workspace** (`workspaces`): the tenant root. Every graph row carries its `workspace_id`. Has `name`,
  `properties` jsonb, created/updated timestamps, and a `deleted` soft-delete marker.
- **Account** (`accounts`): a global identity (a person), with `email` (case-insensitively unique among live
  rows) and `display_name`. A person may belong to many workspaces.
- **Workspace member** (`workspace_members`): the `(workspace_id, account_id)` join carrying a `role`, tying
  an account into a workspace.
- **Node** (`nodes`): a graph entity (task, doc, goal, person, …). Scoped by `workspace_id`, typed by
  `type`, carrying schema-validated `properties` jsonb (validated in the app layer per type), with a
  `deleted` soft-delete marker.
- **Edge** (`edges`): a directed relationship `from_id → to_id` of a given `type` within a workspace, with
  `properties` jsonb and a `deleted` soft-delete marker. Traversable from both endpoints.
- **CRDT op** (`crdt_ops`): one collaborative operation — a binary `op` (`bytea`) for a `doc_id`, ordered by
  `server_seq` (bigserial), carrying `lamport` and `client_id`. Append-only; the source of truth for
  time-travel.
- **CRDT snapshot** (`crdt_snapshots`): a compacted document `state` (`bytea`) at a `version` for a
  `doc_id`; a fast-load and garbage-collection anchor.
- **Audit entry** (`audit_log`): an append-only, hash-chain-ready record (`seq`, `actor_id`, `action`,
  `target`, `payload`, `prev_hash`, `hash`, `ip`) of a workspace action. The basis of the activity ledger.
- **Migration record** (`_migrations`): the runner's bookkeeping — one row per applied migration `name`,
  with `applied_at` — that makes the runner idempotent.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Applying the runner to an empty Postgres database stands up 100% of the core graph + CRDT +
  audit tables (`workspaces`, `accounts`, `crdt_ops`, `crdt_snapshots`, `edges`, `nodes`, `audit_log`) in a
  single command, verified by querying `information_schema.tables`.
- **SC-002**: 100% of attempted `UPDATE`s and `DELETE`s against `crdt_ops` and `audit_log` are rejected with
  an `append-only` error (history is unrewritable), while `TRUNCATE` succeeds for the harness reset.
- **SC-003**: Re-running the migration runner against an already-migrated database applies 0 additional
  migrations and produces no error (idempotent).
- **SC-004**: An edge is reachable in one indexed lookup from both endpoints — as an outgoing edge of its
  `from` node and an incoming edge of its `to` node — confirmed by the bidirectional-traversal integration
  test.
- **SC-005**: The named append-only safety invariant is proven by 5 passing invariant tests, and the
  schema/traversal behavior by 4 passing integration tests, all of which skip cleanly when
  `TEST_DATABASE_URL` is unset.
- **SC-006**: A developer or CI job can stand the schema up against any reachable Postgres in under one
  command (`db:push`) with zero ORM, zero generated client, and zero manual SQL file management.

## Assumptions

- The storage engine is PostgreSQL with the `pgcrypto`/`gen_random_uuid()` function available (used for
  default UUID primary keys); the schema assumes a standard `public` schema.
- This feature is **deliberately ORM-free**: raw `pg` + a hand-written, inline-SQL migration runner is used
  instead of Prisma, because the schema is raw-SQL-shaped (`bytea` ops, `bigserial` seq, GIN / partial /
  adjacency indexes, append-only triggers) and the self-host story stays simpler (constitution "Deliberate
  deviation"). This is the first feature to exercise that deviation.
- `properties` JSON-schema validation per node/edge `type` happens in the application layer, not in the
  database; the schema stores `properties` as untyped `jsonb`.
- The `audit_log` hash-chain columns are present from this feature, but the chain-computation logic is
  explicitly deferred to the later audit-ledger feature (019); only the append-only guarantee and the column
  shape ship here.
- The `idempotency_keys` table referenced by Art. VI is **not** part of this feature's boundary; it was
  added by a later migration. This feature establishes the append-only triggers and the migration mechanism
  that exactly-once writes will later build on, but ships no idempotency table itself.
- Authentication/authorization, HTTP routes, and any application services are out of scope; this feature is
  the physical store and its test harness only — there is no runnable server here.
- DB-backed tests are not run in the default gate when `TEST_DATABASE_URL` is unset; they skip cleanly, per
  the constitution's quality-gate rule.
- Safety invariant guarding this feature: **`crdt_ops` and `audit_log` are append-only — `UPDATE` and
  `DELETE` are rejected at the database**, proven by the named invariant test
  `packages/database/src/append-only.invariant.test.ts` (constitution Principles I and V).
