# Requirements Quality Checklist: Database Foundation — Authoritative Graph Store & Append-Only Triggers

**Purpose**: Unit-test the REQUIREMENTS of feature 001-database-foundation — are they complete, clear, consistent, measurable, and do they cover the scenarios and edge cases? This evaluates the spec's quality, not the shipped code. An unchecked box means the spec under-specifies something even though the feature is already built.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are the required tenancy-core tables (`workspaces`, `accounts`, `workspace_members`) each given a defining requirement? [Completeness, Spec FR-001]
- [x] CHK002 Is a requirement present for every core graph/CRDT/audit table the success criteria assert must exist (`nodes`, `edges`, `crdt_ops`, `crdt_snapshots`, `audit_log`)? [Completeness, Spec FR-003..FR-007, SC-001]
- [x] CHK003 Is the migration runner's idempotency, ordering, per-migration transactionality, and return value all specified as requirements? [Completeness, Spec FR-014]
- [x] CHK004 Are the `pg` pool helpers (`createPool`/`getPool`/`closePool`) and their behaviors specified as requirements? [Completeness, Spec FR-016]
- [x] CHK005 Are the test-harness surface members (`hasTestDb`, `createTestPool`, `applyMigrations`, `resetDatabase`) each specified with their semantics? [Completeness, Spec FR-017]
- [x] CHK006 Is the `db:push` CLI's success and failure behavior specified as a requirement? [Completeness, Spec FR-019]
- [ ] CHK007 Are the foreign-key ON DELETE / ON UPDATE behaviors specified for `workspace_members`, `nodes`, `edges`, and `crdt_ops` (cascade vs restrict vs no-action)? [Gap]
- [ ] CHK008 Is the column data type / size discipline specified for textual identity-ish columns (e.g., `nodes.type`, `edges.type`, `workspace_members.role`, `crdt_ops.client_id`) — bounded length vs unbounded `text`? [Gap]
- [ ] CHK009 Is there a requirement defining structured logging / observability for the migration runner and `db:push` (e.g., what is logged on apply, on skip, on rollback)? [Gap, Constitution Observability]
- [x] CHK010 Is the bookkeeping `_migrations` table's shape and role (one row per applied migration `name`, `applied_at`) specified? [Completeness, Spec §Key Entities, FR-014]

## Requirement Clarity

- [x] CHK011 Is "append-only" given an unambiguous operational meaning (which statements are blocked, which exempt) rather than left as a slogan? [Clarity, Spec FR-008, FR-009]
- [x] CHK012 Is "idempotent re-run" defined concretely (consults `_migrations`, applies 0 not-yet-recorded migrations, no error) rather than left vague? [Clarity, Spec FR-014, §Edge Cases]
- [x] CHK013 Is "bundle-safe between `src` and `dist`" pinned to a concrete requirement (SQL inlined as TS constants, no fs/`import.meta.url`) rather than an undefined adjective? [Clarity, Spec FR-015, §Edge Cases]
- [x] CHK014 Is "skip cleanly" defined precisely (via `describe.skipIf(!hasTestDb)`, no connection attempt, no fail/hang) rather than open to interpretation? [Clarity, Spec FR-018]
- [ ] CHK015 Is "case-insensitive email uniqueness" precise about the normalization function used (`lower(email)`) AND whether leading/trailing whitespace or Unicode case-folding is in scope? [Ambiguity, Spec FR-013]
- [ ] CHK016 For FR-019, is "reports what it applied" quantified to a verifiable output format (exact strings / exit codes), so success and the "already up to date" path are checkable? [Clarity, Spec FR-019]
- [x] CHK017 Is the exception contract for blocked mutations clear (error text matches `append-only`, SQLSTATE `restrict_violation`)? [Clarity, Spec FR-008]

## Requirement Consistency

- [x] CHK018 Do the table names asserted in the acceptance scenarios match the tables named in the functional requirements and Key Entities? [Consistency, Spec FR-001..FR-007, US1 AS-1]
- [x] CHK019 Are the index names referenced in acceptance scenarios (`edges_out_idx`, `edges_in_idx`, `nodes_properties_gin`, `nodes_live_idx`) consistent with the index requirements? [Consistency, Spec FR-010, FR-011, US3 AS-1/AS-2]
- [x] CHK020 Is the TRUNCATE-exemption rationale stated consistently across the trigger requirement, the harness requirement, and the edge cases (row-level triggers do not fire on TRUNCATE)? [Consistency, Spec FR-009, FR-017, §Edge Cases]
- [ ] CHK021 Is the truncation order claim consistent — FR-020 / FR-017 call it "leaf→root" while the harness uses `CASCADE`; is the relationship between an explicit order and CASCADE reconciled so they cannot contradict? [Conflict, Spec FR-017, FR-020]
- [x] CHK022 Are the deferred-scope items (`idempotency_keys`, hash-chain computation) consistently excluded in Assumptions, Requirements, and Constitution Check rather than half-promised? [Consistency, Spec §Assumptions, FR-007]

## Acceptance Criteria Quality

- [x] CHK023 Are the success criteria measurable/verifiable (e.g., "100% of tables stood up", "0 additional migrations", "5 invariant + 4 integration tests pass")? [Acceptance Criteria, Spec SC-001..SC-005]
- [x] CHK024 Is each user story given a concrete, independently runnable "Independent Test" describing how to demonstrate its value? [Acceptance Criteria, Spec US1..US4]
- [x] CHK025 Are the append-only acceptance scenarios specified to assert the row is UNCHANGED after a rejected UPDATE/DELETE (not merely that an error is raised)? [Acceptance Criteria, Spec US2 AS-1..AS-3]
- [ ] CHK026 Does SC-006 ("under one command", "zero ORM/manual SQL") define a measurable threshold, or is "in under one command" an unquantified qualitative claim? [Ambiguity, Spec SC-006]
- [ ] CHK027 Are there acceptance criteria for the performance/indexing intent (e.g., that a `(workspace_id, type)` or adjacency read uses the index rather than a sequential scan), or is performance asserted only narratively? [Gap, Spec FR-010..FR-012, §Performance]

## Scenario Coverage

- [x] CHK028 Is the primary happy path (empty DB → apply → tables exist → node round-trips by `(workspace_id, type)`) covered by an acceptance scenario? [Coverage, Spec US1 AS-1/AS-2]
- [x] CHK029 Is bidirectional edge traversal (reachable from both `from_id` and `to_id`) covered as an explicit scenario? [Coverage, Spec US3 AS-3, SC-004]
- [x] CHK030 Is the "no test DB configured" path covered (suites skip, helpers/CLI fail fast with a clear message)? [Coverage, Spec FR-018, FR-019, US4 AS-1/AS-4]
- [x] CHK031 Is the apply-once-per-process (memoized `applyMigrations`) behavior covered by a scenario? [Coverage, Spec FR-017, US4 AS-2]

## Edge Case Coverage

- [x] CHK032 Is the mid-migration failure path specified (body + `_migrations` insert in one transaction; rollback leaves DB unchanged)? [Edge Case, Spec FR-014, US1 AS-4, §Edge Cases]
- [x] CHK033 Is the raw-SQL-privileged-caller path covered (append-only holds regardless of caller privileges because it lives in the DB)? [Edge Case, Spec §Edge Cases, FR-008]
- [x] CHK034 Is the soft-deleted-row vs uniqueness edge specified (partial unique on `lower(email) WHERE deleted IS NULL` excludes soft-deleted rows)? [Edge Case, Spec FR-013, §Edge Cases]
- [ ] CHK035 Is concurrent/parallel invocation of the runner addressed (e.g., two `db:push` or `applyMigrations` racing on `_migrations` — advisory lock or documented assumption of single-writer)? [Gap]
- [ ] CHK036 Is an out-of-order / removed / renamed / previously-applied-but-now-missing migration addressed (what the runner does when `_migrations` contains a name not in `MIGRATIONS`, or vice versa)? [Gap, Spec FR-014]
- [ ] CHK037 Is partial-failure of `resetDatabase` (TRUNCATE on a table that does not yet exist, or order drift vs the live schema) considered? [Edge Case, Spec FR-017]

## Non-Functional Requirements

- [x] CHK038 Is workspace isolation expressed as a schema-level non-functional requirement (every graph row carries `workspace_id`; `nodes`/`edges` FK to workspaces; `crdt_ops` carries it)? [NFR, Spec FR-002, Constitution Art. II]
- [x] CHK039 Is the append-only tamper-evidence invariant named and tied to a specific invariant test, per the constitution? [NFR, Spec FR-008, SC-005, §Assumptions, Constitution Art. V]
- [ ] CHK040 Are connection-pool non-functionals specified (max connections, idle/connection timeout) for `createPool`/`getPool`/`createTestPool` beyond the test pool's `max: 4`, or are production pool sizes left unspecified? [Gap, Spec FR-016, FR-017]
- [x] CHK041 Is the fail-fast-on-missing-connection-string requirement stated for both pool helpers and the CLI (explicit "not set" message, no unintended default)? [NFR, Spec FR-016, FR-019, §Edge Cases]
- [ ] CHK042 Is idempotency at the data layer (Art. VI) explicitly bounded out with the boundary stated, so a reader knows exactly-once writes are NOT this feature's responsibility? [Assumption, Spec §Assumptions]

## Dependencies & Assumptions

- [x] CHK043 Is the PostgreSQL dependency (with `gen_random_uuid()`/`pgcrypto`, `public` schema) stated as an explicit assumption? [Assumption, Spec §Assumptions]
- [x] CHK044 Is the ORM-free deliberate deviation documented as an assumption with its justification (raw-SQL-shaped schema, simpler self-host)? [Assumption, Spec §Assumptions, Constitution Deliberate deviation]
- [x] CHK045 Is the out-of-scope boundary (no auth/authz, no HTTP routes, no application services, no runnable server) stated explicitly? [Assumption, Spec §Assumptions]
- [ ] CHK046 Is the assumption that `properties`/`payload` JSON-schema validation happens in the app layer paired with any requirement on what the DB does (or does not) guarantee about malformed JSON? [Assumption, Spec §Assumptions, FR-003]

## Ambiguities & Conflicts

- [ ] CHK047 Is `workspace_members.role` defined with an allowed value set / constraint, or is it an unconstrained free-text column whose meaning is undocumented here? [Ambiguity, Spec FR-001, §Key Entities]
- [ ] CHK048 Are `crdt_ops.doc_id` and `crdt_snapshots.doc_id` defined with respect to referential integrity (do they reference `nodes`, are they free `uuid`/`text`)? Their type and FK relationship are left implicit. [Ambiguity, Spec FR-005, FR-006]
- [x] CHK049 Is the relationship between the "deliberate deviation" (no ORM) and the constitution's locked-stack/governance clause reconciled rather than left as an apparent contradiction? [Consistency, Spec §Assumptions, Constitution Governance]
</content>
</invoke>
