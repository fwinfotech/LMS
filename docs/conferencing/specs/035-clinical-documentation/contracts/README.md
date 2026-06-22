# Contracts — Tele-therapy Clinical Documentation (035)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators in `apps/api/src/clinical/clinical-admin.controller.ts` (+ `dto/clinical.dto.ts`); the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client/src/schema.ts` (`pnpm --filter @repo/api-client generate`). Frontends consume **`@repo/api-client` only** (Article XIX). This README is the human-readable per-feature excerpt; the machine-readable contract is the emitted schema.

There is **NO `@Public` participant plane** — clinical records are practitioner-authored. EVERY surface is `@OrgScoped` under `/orgs/{orgId}/clinical-records` over the request-scoped `TenantPrismaService`.

## Surfaces

| File | Surface | Permission (route) | Notes |
| --- | --- | --- | --- |
| [records.md](./records.md) | Author / amend / code clinical records (write) | `consent:manage` | SCREENING scored server-side; amend is append-only; ICD-10 validated |
| [reads.md](./reads.md) | The metadata index + detail + the DEFAULT-DENY body read | `consent:read` (+ service-layer default-deny on the body) | index/detail are metadata-only; the body is author-OR-Owner/Admin, audited |
| [errors.md](./errors.md) | Shared error envelope + the clinical error codes | — | — |

## Routes (at a glance)

| Method | Path | Permission | Request DTO | Response DTO |
| --- | --- | --- | --- | --- |
| POST | `/orgs/{orgId}/clinical-records` | `consent:manage` | `CreateClinicalRecordDto` | `ClinicalWriteResultDto` (201) |
| POST | `/orgs/{orgId}/clinical-records/{recordId}/amendments` | `consent:manage` | `AmendClinicalRecordDto` | `ClinicalWriteResultDto` (201) |
| POST | `/orgs/{orgId}/clinical-records/{recordId}/diagnoses` | `consent:manage` | `AttachDiagnosisDto` | `ClinicalWriteResultDto` (201) |
| GET | `/orgs/{orgId}/clinical-records` | `consent:read` | query: `subjectKey?`, `meetingId?`, `limit?` | `ClinicalRecordIndexDto` (200) |
| GET | `/orgs/{orgId}/clinical-records/{recordId}` | `consent:read` | — | `ClinicalRecordDetailDto` (200) |
| GET | `/orgs/{orgId}/clinical-records/{recordId}/body` | `consent:read` (service default-deny) | query: `versionId?` | `ClinicalBodyDto` (200) |

## Cross-cutting conventions

- **Tenant isolation (INV-3):** `@OrgScoped` binds `:orgId` to the actor's ACTIVE membership; all reads/writes go through `TenantPrismaService`. A foreign `:orgId`/record id → **404 `CLINICAL_RECORD_NOT_FOUND`** (indistinguishable from nonexistent — Article VII); the index for a foreign org is empty.
- **Permissions (reused, NO new permission):** `consent:read` (Owner/Admin/Auditor) for the metadata index/detail/body route; `consent:manage` (Owner/Admin) for authoring (create/amend/code). The body read is route-gated by `consent:read` but the **default-deny** decision is enforced in `ClinicalService.readVersionBody` (author OR `consent:manage`).
- **Default-deny body access (INV-2):** the decrypted body is readable ONLY by the authoring clinician (`authorAccountId === actor.accountId`) OR an actor holding `consent:manage`; anyone else → **403 `CLINICAL_BODY_DENIED`** (audited `clinical.access_denied`). The Auditor read-only invariant holds: `consent:read` sees the index, never the body.
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). SCREENING answers are additionally Zod-validated (int 0..3 per item) in `ClinicalScoringService`; ICD-10 codes are validated against the frozen catalog. A bad body/param → **400 `VALIDATION_FAILED`** or a specific clinical code.
- **Append-only (INV-1):** an amendment is a NEW `ClinicalNoteVersion` (`versionSequence + 1`, `supersedesVersionId`, `amendmentReason`); the original version + blob + `contentHash` are retained immutably (DB triggers). `attachDiagnosis` carries the body forward unchanged.
- **Encryption-at-rest (INV-5):** the free-text body + raw answers are AES-256-GCM ciphertext behind `OBJECT_STORAGE_PORT` under `clinical/<org>/<recordId>/v<seq>`; Postgres holds only `storageKey` + a sha256 `contentHash` + the PII-free `structuredScore`. No DTO ever projects a body/answers/name except the explicit default-deny `ClinicalBodyDto`.
- **Audit (INV-4):** every create/amend/score/code + every granted/refused body access + every retention deletion/suppression emits BOTH an append-only `ClinicalAccessEvent` and a 009 `AuditRecorder` event via the typed `ClinicalEvents` constructors — PII-free (ids / subjectKey / recordType / contentHash / structuredScore / reason only, NEVER the body/answers/name).
- **Correlation:** every request carries a `correlationId` (the DTO field, or the actor's) flowing to logs + the audit event (Article XIII).

## Error codes (added to `apps/api/src/common/error-codes.ts`)

| Code | HTTP | Meaning |
| --- | --- | --- |
| `CLINICAL_RECORD_NOT_FOUND` | 404 | A record/version addressed by id is not visible under the tenant (default-deny / cross-org; INV-3) |
| `CLINICAL_BODY_DENIED` | 403 | A body read refused: a non-author without `consent:manage` (default-deny; INV-2); records `clinical.access_denied` |
| `CLINICAL_INSTRUMENT_INVALID` | 422 | A SCREENING instrument id/answers failed the frozen-catalog scorer (unknown instrument / missing-or-unknown item / out-of-range; FR-001/FR-002) |
| `CLINICAL_ICD10_INVALID` | 422 | An ICD-10 code outside the frozen tele-therapy catalog was supplied (FR-007) |
| `CLINICAL_BODY_UNAVAILABLE` | 410 | The encrypted body blob was retention-deleted / is unreadable (the contentHash + evidence survive; FR-009) |
| `CLINICAL_INVALID_STATE` | 409 | An amend/code against a record not in an amendable state (e.g. RETENTION_DELETED), or an exhausted version-sequence retry |

Existing reused: `PERMISSION_DENIED` (403, the authoring guard), `VALIDATION_FAILED` (400).
