# Data Model: DPDP Erasure & Export Completeness

**Feature ID:** `037-dpdp-erasure-completeness`
**Source/extends:** `apps/api/src/modules/consent` (009 — `SubjectDataRegistry`, `ExportFulfiller`,
`ErasureExecutor`, `CryptoShredService`, `DataExportRequest`, `ErasureRequest`),
`apps/api/src/common/audit/prisma-audit.adapter.ts` (025 — `audit_log`),
`apps/api/src/modules/retention/domain/retention-policy.ts` (026 — `APPEND_ONLY_TABLES`),
`packages/jobs` (003 — outbox relay + BullMQ + DLQ), `packages/database/prisma/schema.prisma`.

> This slice **extends existing models** (`DataExportRequest`, `ErasureRequest`) and adds two new
> tables (`LegalHold`, `ErasedSubjectReference`). The manifest and exemption list are **code constants**,
> not tables (mirroring 026's `PURGEABLE_TABLES`).

## Entities

### LegalHold *(new)*
A marker on a subject that blocks erasure until explicitly lifted (FR-010, FR-016). Org-scoped authority.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `subjectId` | UUID | the person under hold |
| `reason` | text | why the hold was placed (no PII) |
| `placedById` | UUID | the compliance/legal authority who placed it (008 principal) |
| `placedAt` | timestamp (UTC) | when placed |
| `liftedById` | UUID? | who lifted it (null while active) |
| `liftedAt` | timestamp (UTC)? | null while active; set on explicit lift only — never auto |

A hold is **active** ⇔ `liftedAt IS NULL`. No expiry column — holds never auto-expire (FR-016).
`@@index([tenantId, subjectId])` for the active-hold lookup; at most one active hold per subject is
enforced in the application layer (a partial unique on `(tenant_id, subject_id) WHERE lifted_at IS NULL`
via migrations-extra).

### ErasedSubjectReference *(new)*
The stable, opaque pseudonym every retained audit/consent entry resolves to once a subject is erased
(FR-009). Append-only — written once at erasure, never updated.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `subjectId` | UUID | the erased person's original id (the key audit rows still carry) |
| `pseudonym` | text | stable opaque label rendered in place of identity (e.g. `erased-subject-<short>`) |
| `erasedAt` | timestamp (UTC) | when the resolution was minted |

`@@unique([tenantId, subjectId])` — one pseudonym per erased subject. Resolve-on-read: the audit read
path looks up `actorId` against this table and substitutes `pseudonym`. The original `audit_log` row is
never modified (Art. II/IX append-only; preserves the hash chain).

### DataExportRequest *(extended — owned by 009)*
Adds two terminal/transition states to the existing `status` enum and a cancellation path.
- Existing: `id, tenantId, subjectId, status, result, error, requestedAt, completedAt`.
- `status` extended: `pending | processing | completed | failed | cancelled | dead`.
  - `cancelled` — set when an in-flight export is cancelled by an incoming erasure (FR-015, D9).
  - `dead` — DLQ: fulfilment failed past its retry budget; observable to the requester (FR-007, D10).
- `result` (the cleartext snapshot) is nulled by `scrubForSubject` during erasure (existing method).

### ErasureRequest *(extended — owned by 009)*
Adds the held lifecycle and DLQ state.
- Existing: `id, tenantId, subjectId, status, error, requestedAt, completedAt` with
  `@@unique(tenant_id, subject_id)` (once-per-subject — reused for idempotent resume, D5).
- `status` extended: `pending | processing | completed | failed | held | dead`.
  - `held` — suspended by an active `LegalHold` (FR-010); auto-resumed on lift (FR-011).
  - `dead` — DLQ (FR-007).
- `heldAt` (new, nullable, UTC) — when the request entered `held`; drives the 30-day escalation SLA (D8).

## Value objects

- **StoreKey** — a string discriminator (e.g. `enrollments`, `submissions`, `grading`, `certificates`,
  `discussions`, `progress`, `gamification`, `billing`, `calendar`, `consent_ledger`, `user_profile`)
  returned by each `SubjectDataProvider.storeKey()` / `SubjectDataEraser.storeKey()`, matched against a
  manifest entry's `key`.
- **CompletenessReport** — the pure result of the check:
  `{ covered: StoreKey[], uncovered: StoreKey[], exempt: StoreKey[], orphanExemptions: StoreKey[], ok: boolean }`.
  `ok` ⇔ `uncovered.length === 0 && orphanExemptions.length === 0`.
- **HoldState** — derived: `active` (`liftedAt` null) vs `lifted`.
- **SubjectPseudonym** — the opaque, non-reversible label minted at erasure (stable per subject).

## Read models / code constants (not tables)

- **PERSONAL_DATA_STORES** *(manifest)* — the authoritative version-controlled list:
  `ReadonlyArray<{ key: StoreKey; owningModule: string; description: string }>` covering all eleven
  personal-data stores. The single source the completeness check treats as authoritative (FR-014, D1).
- **PERSONAL_DATA_EXEMPTIONS** — declared exemptions:
  `ReadonlyArray<{ key: StoreKey; reason: string }>` for stores intentionally exempt from export/erasure
  (e.g. an append-only compliance store preserved by design). An exemption with no matching manifest
  entry is an `orphanExemption` and fails the check (FR-014).

## Invariants

- **Coverage is complete or the check fails (fail-closed)** — every `PERSONAL_DATA_STORES` entry has both
  a registered provider and eraser (matched by `storeKey()`), OR a declared exemption with a reason; any
  uncovered or orphan-exemption store fails `checkCompleteness`, asserted in `test:invariants:gate`.
  (FR-002, FR-014, SC-003)
- **Audit/consent never deleted or rewritten on erasure** — erasure destroys the crypto-shred key and
  pseudonymizes/scrubs cleartext, but writes nothing destructive to `audit_log` / `consent_record`
  (append-only DB triggers + `APPEND_ONLY_TABLES` guard). Subject references resolve at read time via
  `ErasedSubjectReference`. (FR-008, FR-009, SC-005)
- **Erasure is once-per-subject and retry-safe** — `ErasureRequest @@unique(tenant_id, subject_id)` +
  the `status==='completed'` short-circuit + convergent erasers ⇒ re-running completes exactly once, no
  second export copy, no partial re-erase. (FR-006, SC-004)
- **No cleartext copy survives a completed erasure** — an in-flight export is `cancelled` and every
  export `result` for the subject scrubbed before the erasure is marked `completed`. (FR-015, SC-002)
- **Erasure blocked under an active hold** — a subject with an active `LegalHold` is never erased; the
  request is `held`, not `completed`/`failed`. Lifting the last active hold resumes it. (FR-010, FR-011,
  SC-006)
- **Hold authority is org-scoped** — only an actor passing the org-scoped compliance authority check may
  place/lift a hold; holds never auto-expire. (FR-016)
- **No silently-stalled hold** — a `held` erasure older than the configurable SLA (default 30 days) is
  escalated (audit + operator notification); the hold is not auto-lifted. (FR-016)
- **Tenant isolation** — every manifest cross-check, hold, reference, export, and erasure filters by
  `tenantId`; no cross-org path. (FR-012, Art. IV)
- **Fulfilment off the request path** — accepting a request only persists `pending` + emits an outbox
  event; the worker fulfils. (FR-005)

## Domain events (via the 003 outbox; consumed by single-owner subscribers)

- **DataExportRequested** / **ErasureRequested** — already emitted as audit by 009; this slice also
  appends to the outbox so the worker subscriber drives fulfilment off the request path. (D4)
- **LegalHoldPlaced** / **LegalHoldLifted** — `legal_hold.placed` / `legal_hold.lifted` audit + outbox;
  lift triggers resume of any `held` erasure. (FR-010, FR-011, FR-013)
- **ErasureHeld** — `data_rights.erasure_held` audit (request suspended under a hold). (FR-013)
- **ErasureHoldEscalated** — `data_rights.erasure_hold_escalated` audit + operator notification when a
  held erasure passes the SLA. (FR-016, D8)
- **DataRightsRequestDeadLettered** — `data_rights.request_dead_lettered` audit when a request is routed
  to the DLQ. (FR-007, FR-013)
- **AuditReferencesResolved** — `data_rights.audit_references_resolved` audit when the
  `ErasedSubjectReference` pseudonym is minted on erasure. (FR-009, FR-013)

All payloads carry subject-ref/resource/request id only — never the personal data (FR-013).

## Prisma models *(new tables; the two extended models gain only enum string values + columns)*

```prisma
/// Legal/litigation hold on a subject (037). Blocks erasure; org-scoped authority; never auto-expires.
model LegalHold {
  id         String    @id @default(uuid(7)) @db.Uuid
  tenantId   String    @map("tenant_id") @db.Uuid
  subjectId  String    @map("subject_id") @db.Uuid
  reason     String
  placedById String    @map("placed_by_id") @db.Uuid
  placedAt   DateTime  @default(now()) @map("placed_at")
  liftedById String?   @map("lifted_by_id") @db.Uuid
  liftedAt   DateTime? @map("lifted_at")

  @@index([tenantId, subjectId])
  @@map("legal_hold")
}

/// Stable pseudonym an erased subject's retained audit/consent references resolve to (037). Append-only.
model ErasedSubjectReference {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  subjectId String   @map("subject_id") @db.Uuid
  pseudonym String
  erasedAt  DateTime @default(now()) @map("erased_at")

  @@unique([tenantId, subjectId])
  @@map("erased_subject_reference")
}

// DataExportRequest: status enum extended (cancelled | dead) — no new columns.
// ErasureRequest: status enum extended (held | dead) + new column:
//   heldAt DateTime? @map("held_at")
```

## Indexes

- `legal_hold`: `@@index([tenantId, subjectId])` — active-hold lookup on place/lift and erasure-time
  check; partial unique `(tenant_id, subject_id) WHERE lifted_at IS NULL` (migrations-extra) for
  at-most-one active hold.
- `erased_subject_reference`: `@@unique([tenantId, subjectId])` — one pseudonym per erased subject; backs
  the audit-read resolution.
- `erasure_request`: existing `@@index([status])` reused by the held-escalation sweep (filtered on
  `status='held'` + `heldAt`).
- `audit_log` (025, unchanged): existing `@@index([resource, resourceId])` supports resolving references.

## Migration notes

- New tables `legal_hold`, `erased_subject_reference`; `ALTER TABLE erasure_request ADD COLUMN held_at`.
- `status` enums are stored as strings (existing pattern) — no DB enum migration; the new values are
  application-validated.
- **migrations-extra:** add the partial-unique index for one active hold per subject. `audit_log` and
  `consent_record` keep the 002 append-only triggers untouched (erasure never deletes/updates them).
  `erased_subject_reference` is **not** added to `APPEND_ONLY_TABLES` (it is written once at erasure and
  retained for the legal window, but is not part of the tamper-evident chain); its
  immutability is enforced by writing-once in the executor, not a trigger.
