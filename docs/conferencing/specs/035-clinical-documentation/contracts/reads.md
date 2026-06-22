# Contract — Clinical reads: index, detail, the default-deny body (035)

The read surface (US5). The index + detail are metadata-only (`consent:read`, Owner/Admin/Auditor). The body read is route-gated by `consent:read` but enforces a SERVICE-layer DEFAULT-DENY (author OR `consent:manage`) and is AUDITED whether granted or refused. Source: `apps/api/src/clinical/clinical-admin.controller.ts`, `clinical.service.ts`.

---

## GET `/orgs/{orgId}/clinical-records` — the PII-free record index

`@OrgScoped` + `@RequirePermission('consent:read')`. Query params (all optional): `subjectKey`, `meetingId`, `limit` (clamped to [1, 200]; default 50). Returns `200` `ClinicalRecordIndexDto` `{ records: ClinicalRecordSummaryDto[] }`, ordered by `createdAt` desc. **Metadata only — NEVER the body.** A foreign org's index is empty (INV-3).

`ClinicalRecordSummaryDto`:

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string (uuid) | |
| `subjectKey` | string | |
| `recordType` | enum | |
| `authorAccountId` | string (uuid) | |
| `meetingId` | string (uuid) \| null | |
| `status` | `'DRAFT' \| 'ACTIVE' \| 'RETENTION_DELETED'` | |
| `currentVersionSequence` | number | the current (latest) version's sequence |
| `legalHold` | boolean | |
| `createdAt` / `updatedAt` | string (date-time) | |

---

## GET `/orgs/{orgId}/clinical-records/{recordId}` — record metadata + version chain

`@OrgScoped` + `@RequirePermission('consent:read')`. Returns `200` `ClinicalRecordDetailDto` `{ record: ClinicalRecordSummaryDto, versions: ClinicalVersionSummaryDto[] }` (versions ordered by `versionSequence` asc). **NO body.** A cross-org / unknown id → **404 `CLINICAL_RECORD_NOT_FOUND`**.

`ClinicalVersionSummaryDto`:

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string (uuid) | |
| `versionSequence` | number | |
| `supersedesVersionId` | string (uuid) \| null | null for v1 |
| `amendmentReason` | string \| null | PII-free; null for v1 |
| `contentHash` | string | sha256 of the plaintext (survives blob deletion) |
| `structuredScore` | `StructuredScoreDto \| null` | |
| `icd10Codes` | string[] \| null | |
| `authorAccountId` | string (uuid) | |
| `bodyAvailable` | boolean | true while the encrypted blob is present (`storageKey !== null`) |
| `createdAt` | string (date-time) | |

---

## GET `/orgs/{orgId}/clinical-records/{recordId}/body` — the DEFAULT-DENY audited body read (INV-2/INV-4)

`@OrgScoped` + `@RequirePermission('consent:read')` (route) **+ service-layer default-deny**. Query param: `versionId` (optional; omitted → the CURRENT version). Returns `200` `ClinicalBodyDto` with the DECRYPTED body.

**Authorization (in `ClinicalService.readVersionBody`):**
- The **authoring clinician** (`record.authorAccountId === actor.accountId`) → granted (basis `AUTHOR`).
- An actor holding **`consent:manage`** (Owner/Admin) → granted (basis `CONSENT_MANAGE`).
- Anyone else (e.g. an Auditor with only `consent:read`) → **403 `CLINICAL_BODY_DENIED`** (audited `clinical.access_denied`, reason `default_deny_not_author`).

**Other outcomes:**
- A cross-org / unknown record → **404 `CLINICAL_RECORD_NOT_FOUND`** (audited `access_denied`, reason `not_found_or_cross_org`).
- The version (by id or current) not found → **404 `CLINICAL_RECORD_NOT_FOUND`** (audited, reason `version_not_found`).
- The blob retention-deleted / unreadable → **410 `CLINICAL_BODY_UNAVAILABLE`** (audited, reason `body_unavailable`).
- A granted read appends an `ACCESSED` ledger event + records `clinical.record_accessed` BEFORE returning.

`ClinicalBodyDto`:

| Field | Type | Notes |
| --- | --- | --- |
| `recordId` | string (uuid) | |
| `versionId` | string (uuid) | the version read |
| `versionSequence` | number | |
| `body` | string | the DECRYPTED free-text clinical body |
| `contentHash` | string | sha256 of the plaintext (integrity proof) |
| `structuredScore` | `StructuredScoreDto \| null` | |
| `icd10Codes` | string[] \| null | |

`StructuredScoreDto` (shared by the write result, version summary, and body): `{ instrumentId: string, totalScore: number, severityBand: string, itemScores: Record<string, number> }` — PII-free.
