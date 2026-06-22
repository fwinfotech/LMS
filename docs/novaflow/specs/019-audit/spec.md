# Feature Specification: Append-Only Hash-Chained Audit Log

**Feature Branch**: `019-audit`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Append-only hash-chained audit log (Art. V, PRD §11) — a per-workspace, tamper-evident chain over the already-append-only `audit_log` table. Each entry links to the previous one by hash so any forged or altered record is detectable. Database triggers already block UPDATE/DELETE; this feature adds the chain logic and a verifier on top."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow treats history as the source of truth (Constitution Art. V): `crdt_ops` and `audit_log` are
  append-only, with database triggers blocking UPDATE/DELETE. The triggers alone stop a mutation of an
  existing row, but they do NOT stop someone forging a brand-new INSERT, and they say nothing about WHAT
  was written or in WHAT ORDER. This feature closes that gap: it makes the audit log a per-workspace
  hash chain, where each entry's hash is computed over the previous entry's hash plus the entry's own
  canonical content. Tampering — a forged insert, a reordered row, an altered field — breaks the chain
  and is detectable by recomputation. The service is a framework-agnostic domain package (`@novaflow/audit`)
  ready to be called by writers; wiring it into sync-server routes is tracked as a follow-up.
-->

### User Story 1 - Append a tamper-evident audit entry (Priority: P1)

A writer in the system (today a programmatic caller; in a follow-up, a sync-server route after a node
create, edge link, restore, permission change, etc.) records that an action happened in a workspace —
who did it, what action, against what target, with an optional payload. The recorded entry must be
chained to the previous entry in that workspace so the log becomes tamper-evident: every entry carries
the hash of the one before it and a hash of its own canonical content, and the database already forbids
editing or deleting it after the fact.

**Why this priority**: This is the foundational capability and the reason the feature exists. Without a
durable, ordered, hash-linked append there is no chain to verify and no tamper evidence — the audit log
is just a table of rows the constitution (Art. V) requires to be the trustworthy source of truth. It is
a hard prerequisite of Story 2 (verification) and of the planned route integration.

**Independent Test**: Append two entries to one workspace and assert the first entry's `prevHash` is
null (chain head), the second entry's `prevHash` equals the first entry's `hash` (the link), and a
verify of the workspace reports `{ ok: true }`. Delivers value on its own: any caller can now write a
linked, tamper-evident audit record.

**Acceptance Scenarios**:

1. **Given** an empty audit log for a workspace, **When** a caller appends an entry
   (`action: 'node.created'`, `target: 'n1'`), **Then** the returned record's `prevHash` is `null` (it
   is the chain head) and its `hash` is the sha256 over its canonical content.
2. **Given** a workspace whose audit log already has one entry, **When** a caller appends a second entry,
   **Then** the second record's `prevHash` equals the first record's `hash`, and a verify of the
   workspace returns `{ ok: true }`.
3. **Given** 12 callers appending to the same workspace concurrently, **When** all appends complete,
   **Then** the log contains exactly 12 records with strictly increasing `seq`, each record's `prevHash`
   equals the prior record's `hash` (the chain stays linear, not forked), and verify returns `{ ok: true }`.
4. **Given** an injectable clock fixed to a known instant, **When** an entry is appended, **Then** the
   record's `created` timestamp is taken from that clock (not wall-clock `now()`), making appends
   deterministic under test.
5. **Given** an append that begins a transaction and then fails before commit, **When** the error
   propagates, **Then** the transaction is rolled back and the connection is released (no partial row,
   no leaked client).

---

### User Story 2 - Verify a workspace's chain and locate tampering (Priority: P1)

An auditor or an integrity check needs to confirm that a workspace's audit log has not been tampered
with, and — if it has — to learn where the chain first breaks. The verifier reads the workspace's
entries in order, recomputes each entry's expected hash from the running previous hash plus the entry's
content, and reports the first sequence number whose stored link or hash does not match.

**Why this priority**: The chain is only as valuable as the ability to check it. Verification is what
turns "we store hashes" into "we can detect forgery" — it is the safety property the feature claims
(Art. V tamper-evidence). It is co-equal P1 with the append because the two are useless apart.

**Independent Test**: Append two legitimate entries, then forge a third by inserting a raw row with a
bogus `prev_hash`/`hash` directly into `audit_log` (the table permits INSERT; only UPDATE/DELETE are
blocked). Call verify and assert `{ ok: false }` with a numeric `brokenAt` identifying the offending
`seq`.

**Acceptance Scenarios**:

1. **Given** a workspace whose every entry was appended through the service, **When** verify runs,
   **Then** it returns `{ ok: true }` with no `brokenAt`.
2. **Given** a workspace with two legitimate entries followed by a forged INSERT carrying a fabricated
   `prev_hash` and `hash`, **When** verify runs, **Then** it returns `{ ok: false }` and a numeric
   `brokenAt` equal to the `seq` of the first entry whose link/hash does not recompute.
3. **Given** an entry whose stored `prevHash` does not equal the running previous hash (a reordering or
   a broken link), **When** verify reaches it, **Then** verify reports that entry as the break point and
   stops.
4. **Given** two different workspaces each with their own chain, **When** either workspace is verified,
   **Then** the result depends only on that workspace's entries; one workspace's chain head always has a
   `null` `prevHash` regardless of the other (chains are isolated per workspace).

---

### Edge Cases

- **Empty workspace log**: verifying a workspace that has never been appended to returns `{ ok: true }`
  (an empty chain is trivially intact); listing it returns an empty array.
- **Concurrent appends to the same workspace**: serialized by a per-workspace Postgres transaction-scoped
  advisory lock (`pg_advisory_xact_lock(hashtext(workspaceId))`), so two simultaneous appends cannot both
  read the same "latest" entry and fork the chain — they take the lock in turn and chain linearly.
- **Forged INSERT**: the append-only DB triggers block UPDATE/DELETE but NOT INSERT; a directly-inserted
  row with a bogus hash is exactly what `verify()` is designed to catch.
- **Attempted UPDATE/DELETE of an existing entry**: rejected at the database by the
  `audit_log_append_only` trigger (`novaflow_block_mutation`, `restrict_violation`) — out of this
  package's hands and already proven by the database package's own append-only invariant.
- **Cross-workspace isolation**: every query is filtered by `workspace_id`; one workspace's entries
  never enter another workspace's chain or verification.
- **Optional fields**: `actorId`, `target`, `payload`, and `ip` are optional; absent values normalize
  deterministically (`null`, `null`, `{}`, `null`) so the hash is stable for the same logical entry.
- **Timestamp source**: `created` comes from an injectable `Clock` (defaulting to `systemClock`), so
  tests can fix time and appends are reproducible.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide an `AuditService.append(input)` that records an audit entry for a
  workspace and returns the persisted record, including its `seq`, `prevHash`, `hash`, and `created`.
- **FR-002**: Each appended entry MUST carry the hash of the previous entry in the same workspace as its
  `prevHash`; the first entry in a workspace MUST have `prevHash = null` (the chain head).
- **FR-003**: The system MUST compute an entry's `hash` as `sha256` over a canonical serialization of
  `(prevHash, workspaceId, actorId, action, target, payload, created)`, via a pure, deterministic
  `computeHash(prevHash, entry)` function.
- **FR-004**: `computeHash` MUST be deterministic — identical inputs produce an identical hash — and MUST
  change if the previous hash or any chained field (workspace, actor, action, target, payload, created)
  changes.
- **FR-005**: Appends to the same workspace MUST be serialized so the chain stays linear under
  concurrency: the service MUST take a per-workspace transaction-scoped Postgres advisory lock before
  reading the latest hash and inserting, guaranteeing each new entry chains to the true latest entry.
- **FR-006**: The system MUST provide `AuditService.verify(workspaceId)` that recomputes the chain in
  `seq` order and returns `{ ok: true }` for an intact chain or `{ ok: false, brokenAt }` identifying the
  `seq` of the first entry whose stored `prevHash`/`hash` does not match the recomputation.
- **FR-007**: `verify` MUST detect a forged entry that was inserted directly into the `audit_log` table
  (the append-only triggers block UPDATE/DELETE but not INSERT) by reporting a break at that entry.
- **FR-008**: The system MUST provide `AuditService.list(workspaceId)` returning the workspace's entries
  in ascending `seq` order, mapped to the typed `AuditRecord` shape.
- **FR-009**: All queries MUST be scoped by `workspace_id`; an entry, a chain, or a verification result
  for one workspace MUST never include another workspace's data (per-workspace chain isolation).
- **FR-010**: Optional inputs (`actorId`, `target`, `payload`, `ip`) MUST normalize deterministically
  (absent → `null`, `null`, `{}`, `null`) so the hash of a logically-identical entry is stable.
- **FR-011**: The entry timestamp (`created`) MUST be sourced from an injectable `Clock` (defaulting to
  `systemClock`), so appends are deterministic under a `fixedClock` in tests.
- **FR-012**: `append` MUST be transactional: it runs `BEGIN` → advisory lock → read-latest → INSERT →
  `COMMIT`, and on any error MUST `ROLLBACK` and release the pooled client (no partial row, no leak).
- **FR-013**: The package MUST be a framework-agnostic domain package (`@novaflow/audit`) depending only
  on `@novaflow/database` (the `Pool` port) and `@novaflow/shared-kernel` (the `Clock`), with no
  dependency on the API/HTTP layer, exporting `AuditService`, `computeHash`, `AuditInput`, `AuditRecord`.

### Key Entities *(include if feature involves data)*

- **Audit entry (`audit_log` row)**: an append-only record of one action in one workspace. Columns:
  `id` (uuid), `seq` (bigserial, the chain order), `workspace_id`, `actor_id` (nullable), `action`,
  `target` (nullable), `payload` (jsonb), `prev_hash` (nullable, the link), `hash` (the entry's own
  hash), `ip` (nullable), `created` (timestamptz). The table and its append-only UPDATE/DELETE triggers
  were created by the database package (migrations `0001_init` / `0002_append_only`); this feature owns
  the chain logic over it.
- **AuditInput**: the append payload — `workspaceId` (required), `action` (required), optional
  `actorId`, `target`, `payload`, `ip`.
- **AuditRecord**: the typed, camelCased read shape returned by `append`/`list` — `id`, `seq`,
  `workspaceId`, `actorId`, `action`, `target`, `payload`, `prevHash`, `hash`, `created` (ISO string).
- **Chain hash**: the sha256 over the canonical tuple `[prevHash, workspaceId, actorId, action, target,
  payload, created]`. The `prevHash` of entry N is the `hash` of entry N-1; the head's `prevHash` is null.
- **Verify result**: `{ ok: true }` for an intact chain, or `{ ok: false, brokenAt: <seq> }` pointing at
  the first broken link.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A sequence of appends to one workspace produces a fully verifiable chain — `verify` returns
  `{ ok: true }` — in 100% of untampered cases.
- **SC-002**: Under 12 concurrent appends to the same workspace, the result is exactly 12 entries with
  strictly increasing `seq` and a single unbroken linear chain (no fork, no duplicate seq) in 100% of
  runs (proven by the named invariant test).
- **SC-003**: A forged entry inserted directly into `audit_log` is detected by `verify` with
  `{ ok: false }` and a numeric `brokenAt` in 100% of cases.
- **SC-004**: Two workspaces' chains are fully isolated — each chain head has `prevHash = null` and each
  verifies independently — in 100% of cases.
- **SC-005**: `computeHash` is deterministic (same input → same hash) and sensitive (any changed field or
  prev-hash → different hash) in 100% of cases.
- **SC-006**: The package builds, typechecks, and lints clean and ships as part of the 142-test-green
  suite at merge.

## Assumptions

- The `audit_log` table, its `seq` bigserial ordering column, the `audit_log_ws_idx` index, and the
  append-only UPDATE/DELETE triggers (`novaflow_block_mutation` / `audit_log_append_only`) already exist
  from the database package (migrations `0001_init`, `0002_append_only`); this feature adds only the
  chain logic and verifier in `@novaflow/audit`, and introduces no migration of its own.
- Tamper-evidence is detective, not preventive at the application layer: UPDATE/DELETE are prevented by
  the DB trigger; forged INSERTs are not prevented (the table must accept appends) but are detected by
  `verify`. This split is intentional and is the constitution's Art. V design.
- Auto-emitting audit events from sync-server routes (after node/edge/permission/restore writes) is
  explicitly out of scope for this feature and is a tracked follow-up; no consumer imports
  `@novaflow/audit` yet. The service is delivered ready to be wired.
- The per-workspace advisory lock is transaction-scoped (`pg_advisory_xact_lock`) and released on commit
  or rollback; it keyed by `hashtext(workspaceId)`, accepting the standard low collision probability of
  `hashtext` as adequate for serializing appends.
- The canonical hash serialization (a JSON array of the chained fields, with `null`-coalesced optionals)
  is the contract both `append` and `verify` use; changing it would invalidate existing chains and is
  therefore frozen.
- Safety invariant guarding this feature: **AUDIT-CHAIN** — the per-workspace audit log is a
  tamper-evident, linear hash chain: links are verifiable, the chain stays linear under 12 concurrent
  appends, a forged INSERT is detected, and chains are isolated per workspace. Proven by a named
  invariant test (constitution Principle V; PRD §11).
