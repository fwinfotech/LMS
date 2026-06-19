# Data Model: Operator Recovery Console

**Feature ID:** `053-operator-recovery-console`

This slice reads three already-built parked-work stores and adds three small net-new concepts (the
operator grant, the legal hold, and a terminal unresolvable marker). It introduces **no** mirror of the
parked work itself (research D1) — the dead-letter event holding, parked webhook deliveries, and
set-aside requests stay the source of truth.

## Read-only sources (owned elsewhere; this slice reads them, tenant-filtered)

| Source model | Owner | Parked state read | Fields surfaced |
|---|---|---|---|
| `OutboxEvent` | 003 (`@repo/database`) | `status='dead'` | `id, tenantId, aggregateType, aggregateId, eventType, attempts, lastError, occurredAt, availableAt` |
| `WebhookDelivery` | 028 | `status='dead'` | `id, tenantId, endpointId, eventType, attempts, lastError, signature, payload, createdAt` |
| `DataExportRequest` | 037/026 | `status` ∈ `{pending,processing,completed,failed}` (`failed` = set-aside) | `id, tenantId, subjectId, status, error, requestedAt, completedAt` |
| `ErasureRequest` | 037/026 | `status` ∈ `{…,failed,held}` (`held` net-new, D4) | `id, tenantId, subjectId, status, error, requestedAt, completedAt` |

> Job DLQ note: in this codebase the durable async backbone routes failed *events and jobs* to the
> outbox DLQ (`OutboxEvent.status='dead'`) — that single store is the "dead-letter holding" the console
> lists for both events and jobs (FR-001). BullMQ failed-state retention exists structurally (003) but no
> feature currently parks BullMQ jobs; if one does later, the same list shape applies.

## Entities (net-new)

### PlatformOperatorGrant
The explicit, narrower-than-admin authority that gates the whole console (research D6, FR-014).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `accountId` | UUID | the account granted operator authority |
| `grantedBy` | UUID | the super_admin/owner who granted it (attribution) |
| `grantedAt` | timestamp (UTC) | when granted |
| `revokedAt` | timestamp (UTC) \| null | soft-revoke; a revoked grant denies recovery (fail-closed) |

### LegalHold
A marker that blocks a person's erasure while in place (research D4, FR-010).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `subjectId` | UUID | the person under hold |
| `reasonCode` | string | machine-readable reason (no free-text PII) |
| `placedBy` | UUID | operator who placed it (attribution) |
| `placedAt` | timestamp (UTC) | when placed |
| `releasedBy` | UUID \| null | operator who released it |
| `releasedAt` | timestamp (UTC) \| null | when released; null ⇒ active hold |

### RecoveryResolution
The terminal **unresolvable** marker for a parked entry whose originating record is gone (research D7,
FR-013). Kept as a small side-record so it works uniformly across the source tables this slice does not
own — keyed by the source kind + source row id.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `sourceKind` | string | `outbox_event` \| `webhook_delivery` \| `export_request` \| `erasure_request` |
| `sourceId` | UUID | the parked row this resolution pins to |
| `resolution` | string | `unresolvable` \| `dismissed` |
| `reasonCode` | string | machine-readable refusal reason (e.g. `origin_missing`) |
| `resolvedBy` | UUID | operator who resolved it (attribution) |
| `resolvedAt` | timestamp (UTC) | when resolved |

## Value objects

- **OperatorAuthority** — the in-domain decision derived from `PlatformOperatorGrant`: an actor may
  operate recovery iff `super_admin`, or a non-revoked grant exists for `(tenantId, accountId)`. Realized
  as `PolicyService.canOperateRecovery(actor)`.
- **BulkCeiling** — pure guard `assertWithinCeiling(n, max)`: `n <= max` (default 100, `RECOVERY_BULK_MAX`)
  else a validation refusal; never absent (FR-016).
- **ResendPace** — per-destination interval `1000 / RECOVERY_RESEND_RATE` ms (default 5/s) applied as the
  console schedules re-sends; protects each partner independently (research D8).
- **ParkedAge** — derived `now - occurredAt` (events) / `now - createdAt` (deliveries) / `now -
  requestedAt` (requests) rendered as "how long it has been parked" (FR-001/005).

## Read models

- **DeadLetterEntry** — `{ id, kind: 'event'|'job', type, aggregateRef, attempts, lastError, parkedSince,
  unresolvable: boolean }` over `OutboxEvent` rows where `status='dead'` (FR-001).
- **ParkedDelivery** — `{ id, endpointId, eventType, attempts, lastError, parkedSince }` over
  `WebhookDelivery` rows where `status='dead'`, grouped by destination (FR-005). Payload/signature are
  **never** in the read model — they ride untouched on re-send (FR-006/007).
- **RecoverableRequest** — `{ id, kind: 'export'|'erasure', subjectId, state:
  'in_progress'|'complete'|'held'|'set_aside', requestedAt, completedAt }` over the request rows, mapping
  `pending|processing→in_progress`, `completed→complete`, `failed→set_aside`, `held→held` (FR-008).
- **BulkOutcome** — `{ id, outcome: 'requeued'|'resent'|'refused'|'failed', reasonCode?: string }[]`
  returned per item from every bulk action (FR-004, SC-008).

## Invariants

- **Operator-only, fail-closed** — every recovery view and action is refused unless
  `canOperateRecovery(actor)`; an org_admin without a grant sees no recovery data (FR-014; invariants-gate).
- **Tenant isolation** — every source read and every action filters by `tenantId`; no path reaches
  another org's parked work, deliveries, requests, or holds (FR-012, SC-007; invariants-gate).
- **Replay is effectively-once** — a replayed event redelivered through the outbox is deduped by
  `runOnce`/`ProcessedMessage`; double replay (or replay of an already-processed row) never duplicates the
  effect (FR-003, SC-002; invariants-gate).
- **Re-send is content-stable** — re-send transmits the stored `payload` + `signature` verbatim; the
  console never alters content or origin proof (FR-006/007, SC-003).
- **Held erasure is never carried out** — while a `LegalHold` is active for a subject,
  `ErasureExecutor.execute` does not destroy the key or run erasers; it leaves the request `held`
  (FR-010, SC-005; invariants-gate).
- **Released hold completes the suspended erasure** — releasing the hold lets the next executor run
  complete the `held` request exactly once, with no re-request (FR-010, SC-005).
- **Retry completes exactly once** — export/erasure retry resumes the idempotent executor; no second copy,
  no partial re-erase (FR-009, SC-004; invariants-gate).
- **Never silently discarded** — a refused replay is marked `unresolvable` and retained with its reason;
  no parked item is auto-aged-out or purged (FR-013/015, SC-001).
- **Bulk within ceiling** — a single bulk replay/re-send never exceeds `RECOVERY_BULK_MAX`; over-ceiling is
  refused before any work (FR-016, SC-008).
- **No PII/secret in audit** — every recovery `AuditRecord` carries ids/counts only (FR-011, SC-006).

## Domain events

This slice **consumes** the existing outbox path rather than minting new event types: a replayed
`OutboxEvent` re-enters dispatch and reaches its original single-owner subscriber unchanged (research D2,
Art. XIV). No net-new domain event is emitted — the recovery actions are operator commands, recorded as
audit, not as outbox events. *(A `LegalHoldPlaced`/`Released` outbox event could be added later if a
consumer — e.g. notifications — needs it; none does today, so emitting one would add unconsumed outbox
surface. (inferred))*

## Prisma models

```prisma
/// Explicit platform-operator authority for the recovery console (053, Art. V).
/// Distinct from and narrower than org admin: granted explicitly, denied by default (fail-closed).
model PlatformOperatorGrant {
  id        String    @id @default(uuid(7)) @db.Uuid
  tenantId  String    @map("tenant_id") @db.Uuid
  accountId String    @map("account_id") @db.Uuid
  grantedBy String    @map("granted_by") @db.Uuid
  grantedAt DateTime  @default(now()) @map("granted_at")
  revokedAt DateTime? @map("revoked_at")

  @@unique([tenantId, accountId]) // at most one live grant per account
  @@index([tenantId, revokedAt])
  @@map("platform_operator_grant")
}

/// Legal hold blocking a subject's erasure (053/037, Art. VI). Active while releasedAt IS NULL.
model LegalHold {
  id         String    @id @default(uuid(7)) @db.Uuid
  tenantId   String    @map("tenant_id") @db.Uuid
  subjectId  String    @map("subject_id") @db.Uuid
  reasonCode String    @map("reason_code")
  placedBy   String    @map("placed_by") @db.Uuid
  placedAt   DateTime  @default(now()) @map("placed_at")
  releasedBy String?   @map("released_by") @db.Uuid
  releasedAt DateTime? @map("released_at")

  @@index([tenantId, subjectId, releasedAt]) // active-hold lookup the erasure executor consults
  @@map("legal_hold")
}

/// Terminal resolution for a parked entry that cannot be replayed (053, FR-013). Retained, never deleted.
model RecoveryResolution {
  id         String   @id @default(uuid(7)) @db.Uuid
  tenantId   String   @map("tenant_id") @db.Uuid
  sourceKind String   @map("source_kind") // outbox_event | webhook_delivery | export_request | erasure_request
  sourceId   String   @map("source_id") @db.Uuid
  resolution String   // unresolvable | dismissed
  reasonCode String   @map("reason_code")
  resolvedBy String   @map("resolved_by") @db.Uuid
  resolvedAt DateTime @default(now()) @map("resolved_at")

  @@unique([tenantId, sourceKind, sourceId]) // one resolution per parked row
  @@index([tenantId, sourceKind])
  @@map("recovery_resolution")
}
```

`ErasureRequest.status` gains `held` as an allowed value (no schema change — `status` is a free string
with a documented vocabulary; the migration note records the added value).

## Indexes

- `PlatformOperatorGrant @@unique([tenantId, accountId])` — at-most-one live grant; powers the
  `canOperateRecovery` point read.
- `PlatformOperatorGrant @@index([tenantId, revokedAt])` — list active operators for the admin grant view.
- `LegalHold @@index([tenantId, subjectId, releasedAt])` — the active-hold lookup
  `ErasureExecutor.execute` runs on every erasure (the fail-closed gate).
- `RecoveryResolution @@unique([tenantId, sourceKind, sourceId])` — one terminal resolution per parked row.
- Existing source indexes already cover the list reads: `OutboxEvent @@index([status, availableAt])`,
  `WebhookDelivery @@index([status, nextAttemptAt])`, `DataExportRequest/ErasureRequest @@index([status])`
  and `@@index([tenantId, subjectId])` — the console filters `status='dead'`/`'failed'` then by tenant.

## Migration notes

- Adds `platform_operator_grant`, `legal_hold`, `recovery_resolution` tables via Prisma migration (Art. IX
  CRUD/migrations).
- **No** append-only trigger added by this slice; `recovery.*` audit rows flow into the existing
  append-only `audit_log` (025, `prisma/migrations-extra/append_only.sql`) — unchanged here.
- Soft-delete posture (Art. IX): grants and holds use `revokedAt`/`releasedAt` (logical release), never a
  hard delete; `RecoveryResolution` is append-only-in-spirit (retained, never deleted — FR-015).
- Documents the new `held` value in the `ErasureRequest.status` vocabulary; no column change.
- Backfill: none — new tables start empty; existing parked rows become visible to the console immediately
  via the read models.
