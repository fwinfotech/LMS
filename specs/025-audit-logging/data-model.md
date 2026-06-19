# Data Model: Audit Logging

**Feature ID:** `025-audit-logging` · plan: `specs/025-audit-logging/plan.md`

## Entities

### AuditLog (audit entry)
One permanent record of a single sensitive action. Belongs to one organization (or global scope when no
organization applies, e.g. platform-level actions). Append-only and hash-chained.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid v7 | primary key (time-ordered) |
| `tenantId` | uuid, nullable | organization scope; `null` = global-scope action |
| `action` | string | the named sensitive action (descriptor supplied by the recording feature) |
| `actorId` | uuid, nullable | reference to the acting identity (not personal data); null for system |
| `resource` | string, nullable | affected record kind (e.g. enrollment, grade, certificate, consent) |
| `resourceId` | string, nullable | affected record identifier (non-identifying pointer) |
| `correlationId` | string, nullable | originating-context reference (the request that caused it) |
| `payload` | JSON, default `{}` | detail metadata — **never returned on review reads** (FR-008/015) |
| `prevHash` | string, nullable | hash of the previous entry in this tenant's chain (`null` = first) |
| `hash` | string, nullable | this entry's integrity marker (see invariant below) |
| `createdAt` | timestamp, default now() | absolute-timeline stored time (chain ordering key) |

Mapped to table `audit_log`.

## Value objects / derived rules

- **ActorRef** — `actorId` as a reference, never the actor's personal data.
- **AffectedRecordRef** — `(resource, resourceId)` pair; a non-identifying pointer.
- **EntryHash** — `hash = sha256(prevHash ‖ canonical(record))`.
- **Canonical serialization** — `JSON.stringify({ prevHash, action, actorId, tenantId, resource,
  resourceId, metadata })`. Deliberately excludes `occurredAt`/`createdAt` so the chain re-derives
  exactly from the persisted columns. `metadata` defaults to `{}`.

## Invariants

1. **Append-only (Art. II/IX):** no UPDATE or DELETE on `audit_log` — enforced by the 002 trigger
   (`migrations-extra`), which raises an `append-only` error. Corrections are new entries only.
2. **Tamper-evidence:** each entry's `hash` chains to the previous entry's `hash` via `prevHash`; any
   alteration, removal, insertion, or reorder breaks `verifyAuditChain`, which re-derives the whole
   per-tenant sequence in `createdAt` order and returns `{ valid, count }`.
3. **Linear per-tenant chain:** appends acquire `pg_advisory_xact_lock(hashtext(tenantId))` (key
   `'global'` when tenant is null) inside the write transaction, so reads of the current chain head and
   the new write are serialized per tenant without serializing across tenants.
4. **Tenant isolation (Art. IV):** every review read filters by `tenantId`; chains are per-tenant.
5. **No personal-data values returned (Art. VI):** review reads `select` only
   `id, action, actorId, resource, resourceId, createdAt` — the `payload` is omitted.
6. **Single source (Art. XIV):** the audit-record port is the only writer; audit is a terminal sink and
   never re-publishes to the outbox.

## Domain events

NONE emitted. Audit is a terminal sink — it consumes the audit-record contract and does not produce
further events (Art. XIV).

## Prisma model

```prisma
/// Append-only audit trail (Art. II/IX). UPDATE/DELETE blocked by triggers in migrations-extra. Hash-chaining owned by 025.
model AuditLog {
  id            String   @id @default(uuid(7)) @db.Uuid
  tenantId      String?  @map("tenant_id") @db.Uuid
  action        String
  actorId       String?  @map("actor_id") @db.Uuid
  resource      String?
  resourceId    String?  @map("resource_id")
  correlationId String?  @map("correlation_id")
  payload       Json     @default("{}")
  prevHash      String?  @map("prev_hash")
  hash          String?
  createdAt     DateTime @default(now()) @map("created_at")

  @@index([tenantId, createdAt])
  @@index([resource, resourceId])
  @@map("audit_log")
}
```

## Indexes

- `(tenant_id, created_at)` — backs the time-ordered, tenant-scoped review query (covering scan target
  for SC-004's 3 s / 1M-entry goal) and the chain-verification walk.
- `(resource, resource_id)` — backs filtering the trail by affected record.

## Migrations

- Model migration creates `audit_log` with the indexes above.
- `migrations-extra` registers the append-only trigger that rejects UPDATE/DELETE (owned by 002, applied
  here). The planned `audit_chain_anchor` (seal) and `audit_export` (job-state) tables were not built in
  this slice (inferred follow-ups).
