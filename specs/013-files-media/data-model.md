# Data Model: Files & Media

**Feature ID:** `013-files-media`

## Aggregate

### MediaAsset (aggregate root)
A stored file owned by one person within one organization. The single source of truth for an asset's
lifecycle, declared/actual type, size, storage location, and scan outcome.

**Lifecycle (states):** `pending` → `scanning` → `available` | `quarantined`, plus terminal `deleted`.

| Transition | Method | Effect |
|---|---|---|
| (none) → pending | `register(...)` | creates asset; emits `MediaUploadRegistered` |
| pending → scanning | `beginProcessing()` | marks processing has started |
| scanning → available | `resolve(actualType, 'clean', now)` when type matches | sets `actualType`, `scanResult='clean'`; emits `MediaAvailable` |
| scanning → quarantined | `resolve(actualType≠declared, *, now)` | `scanResult='type_mismatch'`; emits `MediaQuarantined{reason:'type_mismatch'}` |
| scanning → quarantined | `resolve(*, 'infected', now)` | `scanResult='infected'`; emits `MediaQuarantined{reason:'infected'}` |
| scanning → scanning | `resolve(*, 'error', now)` | `scanResult='error'`; stays scanning (retryable, FR-007); no event |
| any non-terminal → deleted | `markDeleted(now)` | emits `MediaDeleted` |

`resolve` is idempotent once the asset is `available`/`quarantined`/`deleted` (returns without change).

## Value objects (modeled implicitly on the snapshot)
- **MediaType:** the declared content type; constrained by the upload allow-list.
- **ByteSize:** positive integer size in bytes; bounded per type.
- **StorageKey:** the object-storage location `"{tenantId}/{assetId}/{sanitized-filename}"`; globally
  unique. *(filename sanitized to `[a-zA-Z0-9._-]`, capped at 200 chars.)*
- **ScanOutcome:** `clean | infected | error` (domain), persisted as `scan_result` (also `type_mismatch`).

> Note: the plan named `ContentChecksum` and explicit VO classes; this slice keeps them implicit on the
> aggregate snapshot rather than as separate VO types. *(inferred)*

## Invariants (Art. II)
- **INV-1 (no delivery before available):** `deliverable` is true only when `state === 'available'`; an
  asset reaches `available` only via a clean scan AND a declared/actual type match. No other path sets it.
- **INV-2 (tenant/owner isolation):** every read is filtered by `tenant_id`; the application layer
  additionally enforces resource-ownership, so no cross-org or non-owner read/write succeeds.
- **INV-3 (idempotent registration):** at most one stored asset per `(tenant_id, intent_key)`.

## Domain events (via transactional outbox, Art. VII)
- `MediaUploadRegistered` — on register (payload `{ assetId }`).
- `MediaAvailable` — on resolve-to-available.
- `MediaQuarantined` — on resolve-to-quarantined (payload `{ assetId, reason }`).
- `MediaDeleted` — on delete.

All appended to the outbox in the same transaction as the state write (`appendToOutbox` with
`aggregateType: 'MediaAsset'`). No in-slice subscriber beyond the outbox dispatcher.

## Prisma model

```prisma
model MediaAsset {
  id           String    @id @default(uuid(7)) @db.Uuid
  tenantId     String    @map("tenant_id") @db.Uuid
  ownerId      String    @map("owner_id") @db.Uuid
  intentKey    String?   @map("intent_key")     // idempotency for upload registration
  filename     String
  declaredType String    @map("declared_type")
  actualType   String?   @map("actual_type")
  sizeBytes    Int       @map("size_bytes")
  storageKey   String    @unique @map("storage_key")
  state        String    @default("pending")    // pending | scanning | available | quarantined | deleted
  scanResult   String?   @map("scan_result")    // clean | infected | error | type_mismatch
  createdAt    DateTime  @default(now()) @map("created_at")
  updatedAt    DateTime  @updatedAt @map("updated_at")
  deletedAt    DateTime? @map("deleted_at")

  @@unique([tenantId, intentKey])
  @@index([tenantId, ownerId])
  @@map("media_asset")
}
```

### Indexes & constraints
- `@@unique([tenantId, intentKey])` — enforces idempotent registration (INV-3).
- `@unique storage_key` — one asset per storage location.
- `@@index([tenantId, ownerId])` — tenant-scoped owner lookups.
- `deletedAt` — soft-delete (Art. IX), consistent with 002 conventions; no new migration extras.

## Notes / deferrals
- No separate `scan_result` or `derived_asset` tables in this slice: scan outcome is folded into the
  `media_asset.scan_result` column; derived assets (thumbnails/transcode) are deferred.
- Object bytes live only in object storage; Postgres holds metadata + lifecycle only.
