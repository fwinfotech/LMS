# Data Model: Consent & Compliance

**Feature ID:** `009-consent-compliance`
**Source:** `apps/api/src/modules/consent`, `packages/database/prisma/schema.prisma`,
`packages/database/prisma/migrations-extra/append_only.sql`

## Entities

### ConsentRecord (append-only ledger entry)
One immutable record of a single consent decision (grant or withdrawal).
- `id`, `tenantId`, `subjectId`, `purpose`, `basis`, `granted` (boolean), `wordingVersion`,
  `evidence` (sanitized JSON — see invariant), `createdAt`, `purgeAfter?`.
- Never updated or deleted (DB trigger). A change of mind = a new row.

### ConsentPurpose (per-tenant catalogue)
A named reason data may be used; configurable so new gated flows are added without re-deriving past
consent (FR-013).
- `id`, `tenantId`, `key`, `name`, `description`, `defaultBasis`, `wordingVersion`,
  `validityDays?` (null = no expiry; else re-consent after N days, FR-014), `active`, timestamps.
- `@@unique(tenantId, key)`. Idempotently auto-seeded from `DEFAULT_PURPOSES`.

### DataExportRequest
A subject's request for a machine-readable copy of their personal data (FR-007).
- `id`, `tenantId`, `subjectId`, `status` (pending|processing|completed|failed), `result?` (JSON
  snapshot — scrubbed on erasure), `error?`, `requestedAt`, `completedAt?`.

### ErasureRequest
A subject's request to render personal data unrecoverable (FR-008). Once-per-subject.
- `id`, `tenantId`, `subjectId`, `status`, `error?`, `requestedAt`, `completedAt?`.
- `@@unique(tenantId, subjectId)` — closes the read-then-create race; a non-completed request is resumed.

### CryptoShredKey
Per-subject encryption-key registry (inferred — implementation primitive). Destroying the key renders
ciphertext permanently unrecoverable, the erasure primitive that coexists with the append-only ledger.
- `id`, `tenantId`, `subjectId`, `keyMaterial?` (base64 DEK; set null on destruction), `createdAt`,
  `destroyedAt?`. `@@unique(tenantId, subjectId)`. `isErased` ⇔ `destroyedAt` set / `keyMaterial` null.

## Value objects
- `LegalBasis`: one of `consent | contract | legal_obligation | legitimate_interest | vital_interest |
  public_task`.
- `PurposeDef` / `PurposeKey`: catalogue entry shape (`key`, `name`, `description`, `defaultBasis`,
  `validityDays`, `gated`); launch keys `account_essentials` (not gated), `marketing`, `analytics`,
  `third_party_sharing`, `contact_details` (gated).
- `ConsentDecision`: the `granted` boolean (grant vs. withdrawal).
- `ConsentStatus`: derived current state — `{ purpose, granted, since, expiresAt, expired }`.
- `WordingVersion`: the consent-wording version a subject saw (snapshotted onto each record).

## Invariants
- **Append-only:** no UPDATE/DELETE on `consent_record` (and `audit_log`) — enforced by the
  `lumen_block_mutation` DB trigger, independent of app code. (FR-002, INV-1)
- **Latest-entry-wins:** current consent for `(subject, purpose)` = the most recent entry, with expiry
  applied; absent/withdrawn/expired ⇒ not consented. Deterministic latest via createdAt-desc, id-desc.
  (FR-004/014)
- **Deny-when-absent:** a gated flow is refused unless the latest decision is a non-expired grant; an
  erased subject is never consented even though prior grants remain in history. (FR-005, INV-2)
- **No raw PII in the ledger:** evidence is sanitized before append — identifying keys
  (`ip`, `useragent`, `email`, `phone`, `name`, …) one-way-hashed; blob bounded (≤20 keys, ≤512 chars
  per value). (FR-008/011)
- **Erasure-once-per-subject:** `@@unique(tenantId, subjectId)` on `erasure_request`; a non-completed
  prior request is resumed, never duplicated.
- **Erasure preserves history:** erasure destroys the key + pseudonymizes/scrubs cleartext but never
  deletes consent or audit records. (FR-008, INV-3)
- **Purge safety-delay:** `consent_record.purge_after`, when set, must be ≥ `created_at + 7 days` (DB
  check; destructive lifecycle owned by 026).

## Domain events
Realized today as append-only `AuditRecord`s (outbox + worker subscriber is a documented follow-up):
- `ConsentGranted` / `ConsentWithdrawn` — `consent.granted` / `consent.withdrawn`.
- `DataExportRequested` — `data_rights.export_requested`.
- `ErasureRequested` / `ErasureCompleted` — `data_rights.erasure_requested` /
  `data_rights.erasure_completed`.
None carry the personal data itself (only subject-ref, purpose, resource id).

## Prisma models & indexes
- `consent_record`: `@@index([tenantId, subjectId, purpose, createdAt])`; append-only triggers +
  purge-safety-delay check in `migrations-extra/append_only.sql`.
- `consent_purpose`: `@@unique([tenantId, key])`.
- `data_export_request`: `@@index([tenantId, subjectId])`, `@@index([status])`.
- `erasure_request`: `@@unique([tenantId, subjectId])`, `@@index([status])`.
- `crypto_shred_key`: `@@unique([tenantId, subjectId])`.
