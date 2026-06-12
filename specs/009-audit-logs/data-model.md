# Data Model: Audit Logs & Compliance Evidence (feature 009)

**Additive only, and an *in-place upgrade* of the existing `AuditEvent` model.**
This feature **does not create a parallel store** (feature-specific standing
decision, Article XIV): it extends the `AuditEvent` model feature 001 established
with the three hash-chain columns, adds one small bookkeeping table
(`AuditChainHead`), and adds the database-level append-only triggers (the audit
table, the `consent_record` template for 012, and 008's recording tables whose
triggers the placeholder deferred to 009). **No feature-001..008 model is
rewritten.** Source-of-truth schema: `packages/database/prisma/schema.prisma`. The
non-declarative SQL lives in `packages/database/prisma/migrations-extra/append_only.sql`
and is applied via a versioned migration (Article XVI; the identity/lobby precedent).

---

## 1. `AuditEvent` — three additive chain columns

The existing model (organization, actor, action, target, old/new value,
correlation id, createdAt; see `schema.prisma`) gains:

```prisma
model AuditEvent {
  // ... all existing columns unchanged ...

  // --- Feature 009: per-organization append-only hash chain (FR-001..FR-005) ---
  /// Strictly-monotonic position within this event's chain. The chain is the
  /// org (organizationId) or, for org-less account events, the '__account__'
  /// partition. Assigned under a per-chain advisory lock (no fork, no gap).
  sequence Int

  /// The previous event's hash in this chain; the genesis sentinel (AUDIT_CHAIN_GENESIS)
  /// for sequence 1. NOT NULL (the sentinel keeps it total — no null branch in hashing).
  prevHash String

  /// sha256(canonical(content) || prevHash) — hex. The link that makes the log
  /// tamper-evident: any edit/insert/delete/reorder breaks it at/after this point.
  hash String

  // organization relation unchanged

  // existing indexes unchanged, PLUS:
  /// The per-chain ordered re-walk (verification) and the deterministic timeline tiebreak.
  @@unique([organizationId, sequence]) // structural anti-fork guard (NULL orgId rows = the __account__ chain)
  @@index([organizationId, sequence])
}
```

**Notes.**

- **Columns are non-null going forward.** The dev/test DB is rebuilt from migrations
  (no production data yet — 009 ships before launch), so the migration adds the
  columns and the trigger/chain machinery against a fresh table; there is no
  backfill of pre-existing rows to design. (Were there historical rows, the
  migration would seed them onto a chain in `createdAt, id` order; recorded here for
  completeness, **not** needed tonight.)
- **`@@unique([organizationId, sequence])`** is the belt-and-suspenders fork guard
  (R-B). Postgres treats `NULL` org rows as distinct under a normal unique index, so
  the org-less `__account__` chain's uniqueness is enforced by the `AuditChainHead`
  monotonic counter + the advisory lock (R-C) rather than this index; org chains get
  both guards. (A partial unique index on `COALESCE(organizationId,'__account__')`
  may be added in `append_only.sql` to extend the structural guard to the account
  chain — documented in §4.)
- **Canonical content for `hash`** is defined in §3; it includes `sequence` and
  `prevHash` so a reorder is detectable.

---

## 2. `AuditChainHead` — per-chain tail bookkeeping (new, additive)

```prisma
/// Feature 009 — the tail of each append-only audit chain, for O(1) lookup of the
/// next sequence + the prevHash at append time (read + advanced under the per-chain
/// advisory lock inside the caller's transaction). One row per chain: an organization,
/// or the literal '__account__' for org-less account events (FR-003/FR-004, R-B/R-C).
model AuditChainHead {
  /// The chain key: an Organization id, or '__account__'. PK.
  chainKey     String   @id

  /// The last assigned sequence in this chain (next = lastSequence + 1).
  lastSequence Int      @default(0)

  /// The last event's hash (becomes the next event's prevHash); the genesis
  /// sentinel until the first event is appended.
  lastHash     String

  updatedAt    DateTime @updatedAt
}
```

**Why a head table.** It caches both the next sequence **and** the prior hash, so an
append is one head read (under the lock) + one insert + one head update — no
`MAX(sequence)` scan and no second read for `prevHash` (R-B). It is **not** a second
audit store: it holds no event content, only the chain tail; it is derivable by
re-walking the chain (and is reconciled by verification).

**Tenant scoping.** `AuditChainHead` is **infrastructure**, addressed only by the
recorder via `chainKey` under the advisory lock; it is **never** exposed on a read
surface. The org's events themselves are tenant-scoped via `AuditEvent.organizationId`
through `TenantPrismaService` (Article VII). The head for org A is keyed by A's id;
the recorder only ever touches the head for the event's own chain.

---

## 3. Canonical content & the hash (FR-001, R-A)

The hash input is a **deterministic canonical serialization** of the event content,
produced by a shared canonicaliser in `packages/shared/src/audit.ts` (so a future
external verifier shares the exact rule). The hashed content is the tuple:

```
canonical(content) = stableStringify({
  organizationId : organizationId ?? "__account__",
  actorType,
  actorAccountId : actorAccountId ?? null,
  actorGuestId   : actorGuestId   ?? null,
  action,
  targetType : targetType ?? null,
  targetId   : targetId   ?? null,
  oldValue   : oldValue   ?? null,   // post-scrub (forbidden keys already stripped)
  newValue   : newValue   ?? null,   // post-scrub
  correlationId,
  createdAt  : createdAt.toISOString(),   // fixed ms precision
  sequence,                                // binds the event to its position
  prevHash,                                // links to the prior event
})

hash = sha256( canonical(content) || prevHash )   // hex; the standing-decision formula
```

`stableStringify` = JSON with **lexicographically sorted object keys** (recursively),
explicit `null`s, no insignificant whitespace, arrays in order. Constants:

- `AUDIT_CHAIN_GENESIS` — the fixed `prevHash` for sequence 1 (a documented 64-hex
  sentinel, e.g. all-zeroes, exported from `packages/shared/src/audit.ts`).
- `ACCOUNT_CHAIN_KEY = "__account__"` — the org-less chain key (R-C).

Verification recomputes `hash` per row from the stored content + `prevHash` and
compares to the stored `hash`; a mismatch is the break point (§5 of plan / contracts).

---

## 4. Append-only enforcement SQL (`migrations-extra/append_only.sql`)

The placeholder file (which already documents this exact plan and the deferred 008
triggers) gains the real statements. Applied via the migration's `migration.sql` tail
(Article XVI). Shape (authoritative wording lives in the SQL file):

```sql
-- AUDIT LOG — append-only at the DB level (FR-006/FR-007; US2). INSERT + SELECT only.
CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AuditEvent is append-only (feature 009): % refused', TG_OP;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER audit_event_no_update BEFORE UPDATE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
CREATE TRIGGER audit_event_no_delete BEFORE DELETE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();

-- Optional structural anti-fork guard extended to the org-less chain (R-B/R-C):
CREATE UNIQUE INDEX IF NOT EXISTS audit_event_chain_seq
  ON "AuditEvent" (COALESCE("organizationId", '__account__'), "sequence");

-- CONSENT RECORD — the SAME append-only template, authored here for feature 012's
-- table; applied ONLY when 012 has created it (FR-008; US2-AS4). Reuses the function.
DO $$
BEGIN
  IF to_regclass('public.consent_record') IS NOT NULL THEN
    EXECUTE 'CREATE TRIGGER consent_record_no_update BEFORE UPDATE ON consent_record
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'CREATE TRIGGER consent_record_no_delete BEFORE DELETE ON consent_record
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;

-- RECORDING tables (feature 008 — triggers DEFERRED to 009 by the placeholder marker).
-- Recording: refuse DELETE always, and refuse UPDATE of contentHash / integrity fields
--   once contentHash is set (retention NULLs storageKey via the app, never deletes the
--   row — FR-022); other column updates (status/retention/legalHold) remain allowed.
-- RecordingLifecycleEvent / RecordingAccessEvent: refuse ANY UPDATE/DELETE (append-only).
-- (Full statements in the SQL file; a dedicated trigger fn guards the conditional
--  Recording case so legitimate status/retention writes still succeed.)
```

**Reproducibility.** These statements are the source of truth in `append_only.sql`
**and** are pasted into the generated migration's `migration.sql` so
`prisma migrate deploy` recreates them in every environment (the identity/lobby
precedent). The audit-table triggers and the recording triggers are unconditional;
the `consent_record` template is guarded by `to_regclass(...)` so it is a no-op until
012's table exists and binds automatically thereafter.

---

## 5. Read-surface shapes (composed views, not new stored entities)

These are **read views** over `AuditEvent` (+ 008's recording tables for the pack),
not new tables. Their DTOs are in `contracts/`.

- **Audit explorer item** — the existing `AuditEventViewDto` (id, action, actor,
  target, oldValue, newValue, correlationId, createdAt) **plus** the chain position
  (`sequence`) so a viewer/exporter can anchor an event to its chain. Redaction (R-E)
  is applied before return.
- **Chain verification result** — `{ chainScope, intact, brokenAtSequence?, reason?,
  lastVerifiedSequence, checkedAt }` (Key Entity "Chain Verification Result").
- **Session timeline** — an **ordered** array of explorer items for one session ref,
  correlated by session/room reference + correlation id, ordered by
  `(createdAt asc, sequence asc)` (deterministic tiebreak), redacted by role.
- **Session evidence pack** — `{ session, timeline[], recording{ metadata, contentHash,
  accessTrail[] }, fileAccess[] (seam, empty until 010), consent[] (seam, empty until
  012), verification }` (Key Entity "Session Evidence Pack"), redacted by role.

---

## 6. Entity relationships (additive)

```
Organization 1───* AuditEvent           (existing; organizationId nullable for account events)
AuditEvent   ─ belongs to one chain     (organizationId, or the __account__ partition)
AuditChainHead 1 row per chain          (chainKey = organizationId | '__account__')   [infra; not a relation target]

Evidence pack (composed read; tenant-scoped) draws from:
  AuditEvent              (timeline + the events the pack covers)
  Recording               (008 — lifecycle facts, contentHash)              by mediaSessionId
  RecordingLifecycleEvent (008 — custody/lifecycle trail)                   by mediaSessionId
  RecordingAccessEvent    (008 — access trail: issuance + each use + denial) by mediaSessionId
  [file.* AuditEvents]    (010 — seam, empty now)
  [consent_record]        (012 — seam, empty now)
```

**Tenant scoping (Article VII).** Every read (explorer, timeline, verify, pack) is
issued through the request-scoped `TenantPrismaService` so the `organizationId`
predicate is applied at the data-access layer — a handler cannot forget it, and
another org's events/chain are unreachable by construction. `AuditChainHead` is
infrastructure touched only by the recorder under the advisory lock and is never
read cross-tenant (it is keyed by the event's own chain).

---

## 7. Migration plan (Article XVI)

1. `pnpm --filter @repo/database migrate:dev -- --name audit_hash_chain` after editing
   `schema.prisma` (adds `AuditEvent.sequence/prevHash/hash`, the
   `@@unique([organizationId, sequence])`/`@@index`, and the `AuditChainHead` model).
2. Append the **trigger + structural-index + consent template + recording-table
   blocks** from `migrations-extra/append_only.sql` into the generated migration's
   `migration.sql` tail (the lobby/identity precedent), so `migrate deploy` reproduces
   them.
3. Regenerate the Prisma client (`postinstall` / `prisma generate`) and the API
   contract (`pnpm --filter @repo/api-client generate`) after the read/evidence
   endpoints are added.

The migration is **additive** (new columns default-safe on a fresh table, a new
table, new triggers) — it never alters or drops a 001–008 model.
