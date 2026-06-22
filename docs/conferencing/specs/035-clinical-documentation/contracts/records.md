# Contract — Clinical records: author / amend / code (035)

The write surface (US1–US4). All three routes are `@OrgScoped` + `@RequirePermission('consent:manage')` (Owner/Admin) — a HOST or Auditor authoring is **403 `PERMISSION_DENIED`**. Each returns `201 Created` with a `ClinicalWriteResultDto`. Source: `apps/api/src/clinical/clinical-admin.controller.ts`, `dto/clinical.dto.ts`, `clinical.service.ts`.

---

## POST `/orgs/{orgId}/clinical-records` — author a record + its v1

`CreateClinicalRecordDto`:

| Field | Type | Required | Validation |
| --- | --- | --- | --- |
| `subjectKey` | string | yes | 1..200 chars; `'acct:<id>'` \| `'guest:<id>'` (the data-subject; NEVER a name) |
| `recordType` | `'SCREENING' \| 'SOAP_NOTE' \| 'TREATMENT_PLAN'` | yes | one of the frozen enum |
| `meetingId` | string (uuid) | no | the session this record concerns |
| `body` | string | no | ≤ 50000 chars; the free-text narrative (encrypted-at-rest; NEVER audited) |
| `instrumentId` | string | no\* | ≤ 40 chars; `PHQ-9` \| `GAD-7` — REQUIRED for SCREENING |
| `answers` | `Record<string, number>` | no\* | the SCREENING answers `{ [itemId]: 0..3 }` (Zod-validated; scored server-side) — REQUIRED for SCREENING |
| `icd10Codes` | string[] | no | validated against the frozen catalog |
| `correlationId` | string | no | server stamps if absent (Article XIII) |

\* For `recordType: 'SCREENING'`, both `instrumentId` and `answers` are required, else **422 `CLINICAL_INSTRUMENT_INVALID`**. The answers are Zod-validated (int 0..3 per item) then scored against the frozen catalog (every item present exactly once, no unknown items) — any invalidity → **422 `CLINICAL_INSTRUMENT_INVALID`**.

**Behavior.** Creates a DRAFT record (so its id namespaces the storage key), encrypts `{ narrative, answers }` to `clinical/<org>/<recordId>/v1`, writes v1 (`versionSequence: 1`), flips the record to ACTIVE pointing at v1, and audits `clinical.record_created` (+ `clinical.screening_scored` when scored, + `clinical.diagnosis_coded` when codes supplied). `retentionDueAt` is stamped from `CLINICAL_RETENTION_DEFAULT_DAYS`.

---

## POST `/orgs/{orgId}/clinical-records/{recordId}/amendments` — append a new version (INV-1)

`AmendClinicalRecordDto`:

| Field | Type | Required | Validation |
| --- | --- | --- | --- |
| `body` | string | yes | ≤ 50000 chars; the amended free-text body (encrypted-at-rest; NEVER audited) |
| `amendmentReason` | string | yes | 1..500 chars; a PII-free reason code/label (NEVER clinical free-text) |
| `instrumentId` | string | no | when re-scoring a SCREENING amendment |
| `answers` | `Record<string, number>` | no | the re-scored SCREENING answers |
| `icd10Codes` | string[] | no | validated against the frozen catalog |
| `correlationId` | string | no | server stamps if absent |

**Behavior.** APPENDS `versionSequence + 1` with `supersedesVersionId` = the prior current version + the `amendmentReason`, encrypts the new body, and bumps `record.currentVersionId`. The original version + blob + `contentHash` are retained immutably. A concurrent amend collides on the `@@unique([recordId, versionSequence])` (P2002) and is retried (≤5); exhaustion → **409 `CLINICAL_INVALID_STATE`**. Amending a `RETENTION_DELETED` record → **409 `CLINICAL_INVALID_STATE`**. Audits `clinical.record_amended`.

---

## POST `/orgs/{orgId}/clinical-records/{recordId}/diagnoses` — attach validated ICD-10 codes (US4)

`AttachDiagnosisDto`:

| Field | Type | Required | Validation |
| --- | --- | --- | --- |
| `icd10Codes` | string[] | yes | each validated against the frozen tele-therapy catalog; a code outside it → **422 `CLINICAL_ICD10_INVALID`** |
| `correlationId` | string | no | server stamps if absent |

**Behavior.** Codes are trimmed, uppercased, and de-duped (order preserved). Because versions are append-only, this carries the CURRENT body forward into a NEW version (re-decrypt → re-encrypt; the `contentHash` is preserved; an existing SCREENING score is carried) with the updated codes, `amendmentReason: 'diagnosis_coded'`. At least one valid code is required (an empty/all-invalid set → **422 `CLINICAL_ICD10_INVALID`**). Audits `clinical.record_amended` + `clinical.diagnosis_coded`.

---

## `ClinicalWriteResultDto` (201, all three)

| Field | Type | Notes |
| --- | --- | --- |
| `recordId` | string (uuid) | |
| `versionId` | string (uuid) | the new version |
| `versionSequence` | number | 1 on create; N+1 on amend/code |
| `recordType` | enum | |
| `contentHash` | string | sha256 of the plaintext body |
| `structuredScore` | `StructuredScoreDto \| null` | `{ instrumentId, totalScore, severityBand, itemScores }` (SCREENING) |
| `icd10Codes` | string[] \| null | the validated codes carried on this version |
| `createdAt` | string (date-time) | |

No body / raw answers / name is ever in the result (PII-free).
