# Contracts: Interop & Import (feature 039)

OpenAPI-first (Article XI): these endpoints are declared with `class-validator` DTOs + `@nestjs/swagger` decorators in [`apps/api/src/interop`](../../../apps/api/src/interop), emitted into `apps/api/openapi.json` via `pnpm --filter @repo/api openapi:emit`, and consumed by frontends ONLY through the regenerated `@repo/api-client` (`pnpm --filter @repo/api-client generate`). **The machine-readable contract is the emitted `apps/api/openapi.json` / `packages/api-client/src/schema.ts`; this README is the human-readable per-feature excerpt.**

All request bodies are class-validator DTOs behind the global `ValidationPipe` (`whitelist` + `forbidNonWhitelisted` + `transform`). No DTO ever projects a name, email, DOB, clinical/file text, or another org's data — only ids / kind / status / the object-store `resultRef` / a sha256 / counts / PII-free outcome+error codes.

## Surfaces

The feature owns two org-scoped controllers; both are **admin-only** (no `@Public` plane).

| Controller | Base path | Surface |
| --- | --- | --- |
| [`InteropExportController`](../../../apps/api/src/interop/export.controller.ts) | `/orgs/:orgId/interop/exports` | Request / list / get / download a vertical export (FHIR / DMS / LMS) |
| [`InteropImportController`](../../../apps/api/src/interop/import.controller.ts) | `/orgs/:orgId/interop/imports` | Run a CSV dry-run or idempotent apply / list / get with the per-row report |

`@ApiTags('interop')`. Both `:orgId` params are `format: uuid`.

---

## Export surface — `/orgs/:orgId/interop/exports`

| Method | Path | Permission | Request DTO | Response DTO | Success |
| --- | --- | --- | --- | --- | --- |
| POST | `/orgs/:orgId/interop/exports` | `interop:manage` (MFA) | `CreateExportDto` | `ExportJobDto` | 201 |
| GET | `/orgs/:orgId/interop/exports` | `interop:read` | — | `ExportJobListDto` | 200 |
| GET | `/orgs/:orgId/interop/exports/:jobId` | `interop:read` | — | `ExportJobDto` | 200 |
| GET | `/orgs/:orgId/interop/exports/:jobId/artifact` | `interop:read` | — | `ExportArtifactDto` | 200 |

### `CreateExportDto`
- `kind` — enum `FHIR_BUNDLE | LEGAL_DMS | LMS_GRADE_PASSBACK` (required).
- `subjectKey?` — string, ≤200 (FHIR_BUNDLE only; an `'acct:<id>' | 'guest:<id>'` selector; absent = the whole org cohort).
- `matterId?` — uuid (LEGAL_DMS only; absent = the whole org file/matter corpus).
- `cohortId?` — uuid (**required for LMS_GRADE_PASSBACK**; the cohort whose completion grades are exported).

### `ExportJobDto`
`id` (uuid), `kind`, `status` (`PENDING | COMPLETED | FAILED`), `resultRef?` (object-store key of the encrypted artifact), `resultSha256?` (hex integrity hash), `resultBytes?`, `recordCount?`, `failureCode?` (PII-free), `createdAt`, `completedAt?`.
`ExportJobListDto` = `{ items: ExportJobDto[] }`.

### `ExportArtifactDto`
`jobId` (uuid), `contentType` (`application/fhir+json` for FHIR, else `application/json`), `sha256` (hex), `contentBase64` (the decrypted-at-rest bytes, base64).

### Export behavior notes
- **Lifecycle:** POST creates a `PENDING` job + the `interop.export_requested` audit in one tx, then the deterministic mock adapter produces the artifact, which is encrypted + stored under `interop/<org>/export/<id>`, then the job → `COMPLETED` (`resultRef`/`resultSha256`/`resultBytes`/`recordCount` set) + `interop.export_completed` in one tx. A produce/store failure → `FAILED` + `interop.export_failed`.
- **Determinism:** the same source state yields a byte-identical artifact and the same `resultSha256`.
- **Download guards:** a non-`COMPLETED` job → **409 `INTEROP_VALIDATION_FAILED`**; a job whose artifact is gone → **404 `INTEROP_NOT_FOUND`**.

---

## Import surface — `/orgs/:orgId/interop/imports`

| Method | Path | Permission | Request DTO | Response DTO | Success |
| --- | --- | --- | --- | --- | --- |
| POST | `/orgs/:orgId/interop/imports` | `interop:manage` (MFA) | `CreateImportDto` | `ImportJobDto` | 201 |
| GET | `/orgs/:orgId/interop/imports` | `interop:read` | — | `ImportJobListDto` | 200 |
| GET | `/orgs/:orgId/interop/imports/:jobId` | `interop:read` | — | `ImportJobDto` | 200 |

### `CreateImportDto`
- `kind` — enum `CLIENT_ROSTER | STUDENT_ROSTER | GUEST_LIST` (required).
- `dryRun` — boolean (required; `true` = validate-only no-writes; `false` = idempotent apply).
- `csv` — string, non-empty, ≤2,000,000 chars (a header row + data rows; validated row-by-row).
- `cohortId?` — uuid (**required for STUDENT_ROSTER**; the cohort learners are enrolled into).
- `meetingRef?` — string, ≤200 (**required for GUEST_LIST**; the meeting the guest authorizations are scoped to).

CSV columns by kind: CLIENT_ROSTER → `email`; STUDENT_ROSTER → `display_name` + optional uuid `account_id`; GUEST_LIST → `display_name`.

### `ImportJobDto` (full, with the per-row report)
`id` (uuid), `kind`, `status` (`PENDING | DRY_RUN | APPLIED | FAILED`), `dryRun`, `sourceSha256` (the idempotency natural key), `totalRows`, `validRows`, `invalidRows`, `appliedRows`, `skippedRows`, `failureCode?`, `rows: ImportRowDto[]`, `createdAt`.

### `ImportRowDto` (per-row, PII-minimized)
`rowIndex` (0-based), `rowSha256` (hex canonical-row reference), `outcome` (`VALID | INVALID | APPLIED | SKIPPED`), `errorCode?` (PII-free), `createdRef?` (the created invitation/enrollment/guest-authorization id when APPLIED).

### `ImportJobListDto` (summary — no per-row report)
`{ items: ImportJobSummaryDto[] }` where `ImportJobSummaryDto` = `id`, `kind`, `status`, `dryRun`, `totalRows`, `validRows`, `invalidRows`, `appliedRows`, `skippedRows`, `createdAt`.

### Import behavior notes
- **Idempotency:** `POST` pre-flights `findFirst` on `(organizationId, sourceSha256, dryRun)`; an existing job is returned unchanged (zero new rows). The persist tx also catches Prisma `P2002` and re-reads the winner (concurrent-import convergence). A dry-run and an apply of the same CSV are DISTINCT jobs.
- **Dry-run:** persists the job + its `InteropImportRow`s with `VALID`/`INVALID` verdicts only — NO member/guest/enrollment write.
- **Apply (via the existing identity flows):** CLIENT_ROSTER → `InvitationsService.create` (PARTICIPANT role); STUDENT_ROSTER → `CoursesAdminService.enroll`; GUEST_LIST → `GuestsService.createAuthorization` (7-day expiry). An already-present subject → `SKIPPED`; a domain-restricted email → `INVALID` `errorCode:"DOMAIN_RESTRICTED"`; a full cohort → `INVALID` `errorCode:"COHORT_FULL"`; never a raw account insert (FR-009).
- **Audit:** `interop.import_dry_run` / `interop.import_applied` (or `interop.import_failed`) in the same tx as the job write — counts only, never an email/name.

---

## Cross-cutting conventions

- **Tenant isolation (Article VII):** both controllers are `@OrgScoped` over `TenantPrismaService`; a foreign `:orgId` or a job outside the org → **404 `INTEROP_NOT_FOUND`** (indistinguishable from nonexistent). There is NO `@Public` plane.
- **Default-deny (Article VII / FR-011):** a non-permitted actor → **403** (the RBAC guard's `access.denied`). A service-layer cross-tenant / state denial → `interop.access_denied`. Auditor is read-only (`interop:read` is never in `MUTATING_PERMISSIONS`).
- **MFA (privileged):** `interop:manage` is MFA-gated — an MFA-less Owner/Admin on a manage route → **403 `MFA_ENROLLMENT_REQUIRED`**.
- **Validation:** the global `ValidationPipe` rejects a malformed body → **400/422**. Kind-required selectors and a malformed CSV → **422 `INTEROP_VALIDATION_FAILED`**.
- **Idempotency (Article XII):** import via the `(org, sourceSha256, dryRun)` natural key (re-applying an identical CSV converges, SC-001).
- **Audit (Article XIV):** every interop action emits through the 009 `AuditRecorder` **in the same transaction** as the state change, PII-free.
- **PII-minimization (Article XIV):** artifact bytes live encrypted-at-rest in the object store (`interop/<org>/export/<id>`), never in Postgres; the import row ledger stores a row sha256 + PII-free outcome/error, never the raw email/name.

## Permissions used / added

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `interop:read` (NEW) | Owner, Admin, Auditor | No (Auditor read-only invariant — never in `MUTATING_PERMISSIONS`) | No |
| `interop:manage` (NEW) | Owner, Admin | Yes | Yes (MFA-gated, the privileged-rows precedent) |

A machine credential mapped to Owner/Admin inherits `interop:*` — no new public-API path.

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `INTEROP_VALIDATION_FAILED` | 422 (boundary) / 409 (download not COMPLETED) | A kind-required selector is missing, the CSV could not be parsed (`EMPTY_CSV` / `MISSING_HEADER_COLUMN` / `TOO_MANY_ROWS`), or a download was requested on a non-COMPLETED job |
| `INTEROP_NOT_FOUND` | 404 | No such export/import job in this org, or the export artifact is no longer available (tenant isolation = indistinguishable from nonexistent) |

Reused (cross-cutting): `PERMISSION_DENIED` / `access.denied` (403), `MFA_ENROLLMENT_REQUIRED` (403), `NOT_FOUND` (404), `VALIDATION_FAILED` (400). Per-row PII-free `errorCode` values (NOT HTTP errors — they ride `ImportRowDto`): `INVALID_EMAIL`, `MISSING_REQUIRED_FIELD`, `INVALID_FIELD`, `EMPTY_ROW`, `DOMAIN_RESTRICTED`, `COHORT_FULL`.
