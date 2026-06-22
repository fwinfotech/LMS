# Phase 1 — Data Model: Tele-therapy Clinical Documentation (035)

All changes are **additive** to `packages/database/prisma/schema.prisma`. **No existing model is altered** except `Organization` (additive back-relations only) and `Meeting` (one additive `ClinicalRecord[]` back-relation; the FK on the clinical side is `onDelete: SetNull` so a deleted meeting never cascade-deletes clinical evidence). One versioned migration (`20260620172242_035_clinical_documentation`). Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation, `@@index([organizationId, …])`, `createdAt`, `correlationId` (Article XIII), and `@@map(snake_case)` on the two append-only ledgers (so the DB trigger's unquoted identifier matches).

**Tenant scoping rule (Article VII / INV-3):** every owned model carries `organizationId` and is read/written ONLY through the request-scoped `TenantPrismaService` on the admin plane (`apps/api/src/clinical/clinical.service.ts`); the retention sweeper (the one non-request consumer) uses the RAW global `PrismaClient` filtered by an explicit `organizationId` (the 008/033 sweeper precedent). All three models are registered in `packages/database/src/tenant.ts` `TENANT_OWNED_MODELS`. A cross-org record is `404 CLINICAL_RECORD_NOT_FOUND` by construction.

**Append-only rule (Article XVI / INV-1 / INV-4):** `ClinicalNoteVersion` and `ClinicalAccessEvent` are DB-hardened append-only — `BEFORE UPDATE`/`BEFORE DELETE` triggers (`audit_append_only()`, the `consent_record` / `crisis_event` / `ai_transcription_event` precedent) reject any in-place mutation or delete. The triggers live in `packages/database/prisma/migrations-extra/append_only.sql` and are mirrored into the migration's `migration.sql` tail. `ClinicalRecord` itself is **MUTABLE** (its `status` and `currentVersionId` pointer move as the chain advances).

**Encryption-at-rest rule (Article XIII / INV-5 / FR-003):** the free-text clinical body (SOAP S/O/A/P narrative, treatment-plan text) and the raw SCREENING answers live as AES-256-GCM ciphertext behind `OBJECT_STORAGE_PORT` (the `FilesystemObjectStorageAdapter` in dev, bound PRIVATELY in `clinical.module.ts` under the SAME `RECORDING_ENC_KEY`) at the DISTINCT key namespace `clinical/<org>/<recordId>/v<seq>`. Postgres holds only **facts + `storageKey` + a sha256 `contentHash` + the PII-free `structuredScore`**. No clinical free-text, raw answers, or patient name is ever in a row column, a log line, or an audit payload.

---

## 1. Enums (additive)

```prisma
/// The kind of clinical document (FROZEN; additive). SCREENING is scored server-side;
/// SOAP_NOTE + TREATMENT_PLAN are free-text narrative.
enum ClinicalRecordType {
  SCREENING       // a scored instrument administration (PHQ-9 / GAD-7) — structuredScore set
  SOAP_NOTE       // a per-session SOAP / progress note (free-text S/O/A/P body)
  TREATMENT_PLAN  // a treatment plan (free-text narrative body)
}

/// The clinical record's lifecycle (FR-004/FR-009). DRAFT is transient (created, awaiting v1);
/// ACTIVE is the steady state (a current version exists + readable); RETENTION_DELETED = every
/// version blob was retention-deleted (the contentHash + record + ledgers SURVIVE, FR-009).
enum ClinicalRecordStatus {
  DRAFT
  ACTIVE
  RETENTION_DELETED
}

/// The append-only clinical access-event type (FR-006) — the body custody trail.
enum ClinicalAccessEventType {
  CREATED               // a record + its v1 was created
  AMENDED               // a new version was appended (the chain advanced, INV-1)
  ACCESSED              // an authorized actor read the decrypted body (INV-2/INV-4)
  ACCESS_DENIED         // a body read was refused (default-deny / cross-org, INV-2/INV-3)
  SCREENING_SCORED      // a SCREENING instrument was scored server-side (FR-001)
  DIAGNOSIS_CODED       // validated ICD-10 codes were attached to the current version (FR-007)
  RETENTION_DELETED     // a version blob was retention-deleted on schedule (FR-009)
  LEGAL_HOLD_SUPPRESSED // a due deletion was suppressed by a legal hold (FR-009)
}
```

`AuditActorType` (`ACCOUNT | GUEST | SYSTEM`, feature 001) is **reused** for the `ClinicalAccessEvent` actor attribution — not a new enum.

---

## 2. `ClinicalRecord` — the MUTABLE control-plane record (US1–US6)

`@@map("clinical_record")`. The mutable parent of one clinical document about a `subjectKey`, authored by `authorAccountId`. The free-text body lives encrypted behind the version chain; this row holds the facts, the `currentVersionId` pointer (the amend bumps it; the original version is RETAINED, INV-1), and the retention/legal-hold custody.

| Field | Type | Optional | Notes |
| --- | --- | --- | --- |
| `id` | `String` `@id @default(uuid())` | no | PK |
| `organizationId` | `String` | no | **tenant boundary (INV-3)** |
| `subjectKey` | `String` | no | the data-subject (`'acct:<id>'` \| `'guest:<id>'`, the consent-subject precedent). NEVER a patient name |
| `recordType` | `ClinicalRecordType` | no | SCREENING \| SOAP_NOTE \| TREATMENT_PLAN |
| `authorAccountId` | `String` | no | the authoring clinician (the default-deny body-access basis, INV-2) |
| `meetingId` | `String?` | yes | the session this record concerns; FK `onDelete: SetNull` |
| `occurrenceId` | `String?` | yes | the occurrence the record concerns (null for a single meeting) |
| `currentVersionId` | `String? @unique` | yes | the current (latest) version pointer (INV-1); null only transiently in DRAFT |
| `status` | `ClinicalRecordStatus @default(DRAFT)` | no | lifecycle (FR-004/FR-009) |
| `retentionDueAt` | `DateTime?` | yes | delete-after time; the sweeper buckets by this (Article X) |
| `legalHold` | `Boolean @default(false)` | no | when true, retention deletion is suppressed (FR-009) |
| `createdAt` | `DateTime @default(now())` | no | |
| `updatedAt` | `DateTime @updatedAt` | no | |
| `correlationId` | `String` | no | the create correlation id (Article XIII); flows to the audit event |

**Relations:** `organization` (Organization), `meeting` (Meeting?, `onDelete: SetNull`), `versions` (`ClinicalNoteVersion[]`, relation `"ClinicalRecordVersions"`), `currentVersion` (`ClinicalNoteVersion?`, relation `"ClinicalRecordCurrentVersion"`, FK `currentVersionId`), `accessEvents` (`ClinicalAccessEvent[]`).

**Indexes:**
- `@@index([organizationId, subjectKey, createdAt(sort: Desc)])` — the per-subject record index
- `@@index([organizationId, authorAccountId, createdAt(sort: Desc)])` — the author's records
- `@@index([organizationId, meetingId])` — a session's records
- `@@index([status, retentionDueAt])` — the retention sweeper's due-row claim (Article X)

**Role + invariants.** The durable identity of a clinical document. **Mutable** (status DRAFT → ACTIVE on v1; ACTIVE → RETENTION_DELETED by the sweeper; `currentVersionId` advances on each amend) — yet the version chain it points at is append-only, so amend never destroys history (INV-1). `meetingId` is `SetNull` so deleting a meeting can never cascade-delete clinical evidence (the record outlives the session). A foreign org's record is invisible (INV-3).

---

## 3. `ClinicalNoteVersion` — the APPEND-ONLY versioned body (US2/US3, INV-1)

`@@map("clinical_note_version")` (the trigger's unquoted identifier). An amendment is a NEW row (`versionSequence + 1`, `supersedesVersionId` + `amendmentReason`); the original row + its encrypted blob + `contentHash` are retained immutably (DB `no_update`/`no_delete` triggers). The body lives encrypted in the object store under `clinical/<org>/<recordId>/v<seq>`; this row holds the `storageKey` + a sha256 `contentHash` over the PLAINTEXT (which SURVIVES blob deletion, FR-009) + a PII-free `structuredScore` (SCREENING) + validated `icd10Codes`.

| Field | Type | Optional | Notes |
| --- | --- | --- | --- |
| `id` | `String` `@id @default(uuid())` | no | PK |
| `organizationId` | `String` | no | **tenant boundary (INV-3)** |
| `recordId` | `String` | no | the record this version belongs to |
| `versionSequence` | `Int` | no | 1-based; the `@@unique([recordId, versionSequence])` is the chain primitive + the seq-race guard |
| `supersedesVersionId` | `String?` | yes | the version this one supersedes; null for v1 (INV-1) |
| `amendmentReason` | `String?` | yes | the PII-free amendment reason code/label; null for v1. NEVER clinical free-text |
| `storageKey` | `String?` | yes | `clinical/<org>/<recordId>/v<seq>`; **CLEARED to null after retention deletion** |
| `contentHash` | `String` | no | sha256 hex of the PLAINTEXT body; **SURVIVES blob deletion** (FR-009/INV-5) |
| `structuredScore` | `Json?` | yes | the PII-free server-scored instrument result (SCREENING only): `{ instrumentId, totalScore, severityBand, itemScores }` (FR-001). NEVER the raw answers |
| `icd10Codes` | `Json?` | yes | the validated ICD-10 codes (`string[]`), validated against the frozen catalog at write time (FR-007) |
| `authorAccountId` | `String` | no | the clinician who authored this version (FR-005) |
| `createdAt` | `DateTime @default(now())` | no | (no `updatedAt` — append-only) |
| `correlationId` | `String` | no | flows to logs + the AuditRecorder event (same id, Article XIII) |

**Relations:** `organization` (Organization), `record` (`ClinicalRecord`, relation `"ClinicalRecordVersions"`, FK `recordId`, `onDelete: Cascade`), `currentOfRecord` (`ClinicalRecord?`, relation `"ClinicalRecordCurrentVersion"` — the inverse of the record's `currentVersion` pointer).

**Constraints / indexes:**
- `@@unique([recordId, versionSequence])` — one version per (record, sequence): the append-only chain primitive AND the concurrency guard (a racing amend collides on P2002 and the service retries with a fresh max — see `appendVersion`)
- `@@index([organizationId, recordId, versionSequence])` — a record's chain (the admin read)

**Append-only triggers (migrations-extra):** `clinical_note_version_no_update` (BEFORE UPDATE) + `clinical_note_version_no_delete` (BEFORE DELETE), both calling `audit_append_only()` — a raw UPDATE/DELETE is REFUSED at the DB.

**Role + invariants.** The immutable evidentiary body chain (INV-1). `attachDiagnosis` carries the body forward into a NEW version (re-decrypt → re-encrypt; the `contentHash` is preserved because the body is unchanged). The retention sweep **nulls `storageKey` indirectly by deleting the blob** — the row, the `contentHash`, and the chain stay; a later body read returns `410 CLINICAL_BODY_UNAVAILABLE`. `bodyAvailable` in the DTO is derived from `storageKey !== null`.

---

## 4. `ClinicalAccessEvent` — the APPEND-ONLY custody / access ledger (INV-4)

`@@map("clinical_access_event")` (the trigger's unquoted identifier). Records FACTS, NEVER clinical free-text / answers / names. DB-hardened append-only (`no_update`/`no_delete`). It SURVIVES blob deletion (the retention sweeper preserves it, FR-009). This is the feature-local custody trail in addition to the global 009 hash-chained `AuditRecorder` event — every state change writes BOTH.

| Field | Type | Optional | Notes |
| --- | --- | --- | --- |
| `id` | `String` `@id @default(uuid())` | no | PK |
| `organizationId` | `String` | no | **tenant boundary (INV-3)** |
| `recordId` | `String` | no | the record this event concerns |
| `versionId` | `String?` | yes | the version this event concerns (null for record-level events like ACCESS_DENIED) |
| `eventType` | `ClinicalAccessEventType` | no | the trust-relevant action (FR-006) |
| `actorType` | `AuditActorType` | no | ACCOUNT \| GUEST \| SYSTEM (the retention sweep is SYSTEM) |
| `actorAccountId` | `String?` | yes | |
| `actorGuestId` | `String?` | yes | |
| `reason` | `String?` | yes | PII-free denial/suppression/failure reason code, or a capability label (`AUTHOR` / `CONSENT_MANAGE`) |
| `contentHash` | `String?` | yes | the integrity proof on CREATED/AMENDED/ACCESSED (FR-009) |
| `createdAt` | `DateTime @default(now())` | no | (no `updatedAt` — append-only) |
| `correlationId` | `String` | no | flows to logs + the AuditRecorder event (same id, Article XIII) |

**Relations:** `organization` (Organization), `record` (`ClinicalRecord`, FK `recordId`, `onDelete: Cascade`).

**Indexes:**
- `@@index([organizationId, recordId, createdAt])` — a record's custody history (the admin read)
- `@@index([organizationId, createdAt])` — the org-wide clinical access trail

**Append-only triggers (migrations-extra):** `clinical_access_event_no_update` + `clinical_access_event_no_delete` — a raw UPDATE/DELETE is REFUSED.

**Role + invariants.** The PII-free, tamper-evident custody record of every create/amend/score/code, every granted body read (with the basis), and every refusal/cross-org denial (INV-2/INV-4). It is the durable evidence that an action occurred even after the body blob is retention-deleted.

---

## 5. `Organization` + `Meeting` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  clinicalRecords      ClinicalRecord[]
  clinicalNoteVersions ClinicalNoteVersion[]
  clinicalAccessEvents ClinicalAccessEvent[]
}

model Meeting {
  // … existing fields/relations unchanged …
  clinicalRecords ClinicalRecord[] // feature 035 — additive; the clinical FK is onDelete: SetNull
}
```

No other existing model is touched. The `Meeting`↔`ClinicalRecord` FK is `onDelete: SetNull` on the clinical side specifically so that deleting a meeting **must not** cascade-delete the clinical evidence.

---

## 6. Migration & constraints

- One additive migration `packages/database/prisma/migrations/20260620172242_035_clinical_documentation/migration.sql`.
- Non-declarative constraints in `prisma/migrations-extra/append_only.sql` (mirrored into the migration tail, Article XVI): the four append-only triggers on `clinical_note_version` and `clinical_access_event` reusing `audit_append_only()`. The `@@unique([recordId, versionSequence])` is declarative (in the schema).
- Encryption uses the existing `RECORDING_ENC_KEY` (no new key) behind `OBJECT_STORAGE_PORT`; the key namespace `clinical/<org>/<recordId>/v<seq>` is distinct from recording/transcription.
- After the schema change: `prisma migrate dev --create-only --name 035_clinical_documentation`, paste the triggers + `@@unique`, then `prisma migrate dev`; register the 3 models in `tenant.ts` `TENANT_OWNED_MODELS` (+ update the tenant-catalog test); regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
