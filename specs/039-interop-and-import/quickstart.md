# Quickstart: Interop & Import (039)

How to exercise feature 039 locally against its REAL endpoints. All external connectivity is **mock/no-live**: no live FHIR/ABDM submission, no live LTI 1.3 + AGS passback, no live court-DMS push — the three export adapters produce deterministic, network-free artifacts from the org's own source data. The whole surface is **admin-only** (`@OrgScoped` + `@RequirePermission('interop:read' | 'interop:manage')`); there is NO `@Public` route. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md).

## Prerequisites

- Postgres up on `localhost:5434` (`postgresql://videomeet:videomeet@localhost:5434/videomeet`).
- From repo root: `pnpm install` (regenerates the Prisma client via `postinstall`).
- Set the DB URL for DB-hitting commands: `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 039_interop_and_import
```

Adds `InteropExportJob`, `InteropImportJob`, `InteropImportRow` + the four enums + the `Organization` back-relations, plus the hand-added `interop_import_row` `no_update` / `no_delete` append-only triggers (reusing `audit_append_only()`) in the migration tail + [`migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql).

## 2. Configure env (mock/no-live defaults — all have safe defaults)

```
INTEROP_FHIR_PROVIDER=mock        # 'mock' | 'live' (default mock)
INTEROP_DMS_PROVIDER=mock         # 'mock' | 'live' (default mock)
INTEROP_LMS_PROVIDER=mock         # 'mock' | 'live' (default mock)
INTEROP_IMPORT_MAX_ROWS=5000      # the per-CSV row bound (default 5000)
RECORDING_ENC_KEY=<base64 32 bytes>   # AES-256-GCM for the at-rest export artifact (reused under interop/<org>/export/<id>)
```

## 3. Regenerate the API contract + client (after the controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```

The public API IS this contract (Article XI). Commit `packages/api-client/src/schema.ts`.

## 4. Request a vertical export (US1 — `interop:manage`, MFA-gated)

Auth: an Owner/Admin session token with MFA. Permission: `interop:manage`.

1. **FHIR_BUNDLE (therapy).** Seed at least one `ClinicalRecord` (+ a scored `ClinicalNoteVersion`) for the org, then:
   ```
   POST /orgs/{orgId}/interop/exports
   { "kind": "FHIR_BUNDLE" }                         # optional: "subjectKey": "acct:<id>"
   → 201 { id, kind:"FHIR_BUNDLE", status:"COMPLETED", resultRef, resultSha256, resultBytes, recordCount, createdAt, completedAt }
   ```
   `resultSha256` is a 64-hex integrity hash; `recordCount > 0`.
2. **Determinism.** Re-`POST` the SAME body → a new job whose `resultSha256` **equals** the first (byte-identical artifact from the same source).
3. **Download (decrypted, base64).** `interop:read`:
   ```
   GET /orgs/{orgId}/interop/exports/{jobId}/artifact
   → 200 { jobId, contentType:"application/fhir+json", sha256, contentBase64 }
   ```
   Decode `contentBase64` → a FHIR `Bundle`. It carries the pseudonymous `subjectKey`, **never** a patient name/DOB/clinical text. A `subjectKey` selector exports only that subject's records.
4. **LEGAL_DMS (law).** `POST … { "kind": "LEGAL_DMS" }` (optional `"matterId": "<uuid>"`) → a deterministic manifest (`application/json`).
5. **LMS_GRADE_PASSBACK (education).** `POST … { "kind": "LMS_GRADE_PASSBACK", "cohortId": "<uuid>" }` → an AGS-style grade file. **`cohortId` is required** — omitting it → **422 `INTEROP_VALIDATION_FAILED`**.
6. **List / get.** `GET /orgs/{orgId}/interop/exports` → `{ items: [...] }`; `GET …/{jobId}` → the job.

## 5. Import a roster — dry-run → apply → re-apply (US2 — `interop:manage`, MFA-gated)

Auth: an Owner/Admin session token with MFA.

1. **Dry-run (writes NOTHING).** A CLIENT_ROSTER CSV (header `email` + data rows):
   ```
   POST /orgs/{orgId}/interop/imports
   { "kind":"CLIENT_ROSTER", "dryRun": true, "csv": "email\nalice@org.test\nnot-an-email\nbob@org.test\n" }
   → 201 { id, status:"DRY_RUN", dryRun:true, totalRows:3, validRows:2, invalidRows:1,
           rows:[ {rowIndex,rowSha256,outcome:"VALID"}, {…outcome:"INVALID",errorCode:"INVALID_EMAIL"}, {…outcome:"VALID"} ], … }
   ```
   The DB is unchanged (no invitation rows). The per-row report is PII-minimized — a `rowSha256` + `outcome`/`errorCode`, **never** the raw email.
2. **Apply (idempotent, via the invitation flow).**
   ```
   POST /orgs/{orgId}/interop/imports
   { "kind":"CLIENT_ROSTER", "dryRun": false, "csv": "email\nalice@org.test\nbob@org.test\n" }
   → 201 { status:"APPLIED", appliedRows:2, skippedRows:0, rows:[ {outcome:"APPLIED", createdRef:"<invitationId>"}, … ] }
   ```
   Exactly 2 invitations are created through `InvitationsService` (domain restriction + supersede honored).
3. **Re-apply the IDENTICAL CSV → idempotent.** Re-`POST` the same body → the SAME job id (the `@@unique([organizationId, sourceSha256, dryRun])` natural key) and **zero** additional invitations.
4. **Already-present subject → SKIPPED.** Include an already-ACTIVE member's email → that row's `outcome` is `SKIPPED`, `appliedRows` counts only the new ones.
5. **STUDENT_ROSTER** (`display_name` + optional uuid `account_id`): requires a `cohortId` — omitting it → **422 `INTEROP_VALIDATION_FAILED`**. Apply enrolls via `CoursesAdminService`.
6. **GUEST_LIST** (`display_name`): requires a `meetingRef` — omitting it → **422 `INTEROP_VALIDATION_FAILED`**. Apply creates guest authorizations via `GuestsService` (7-day expiry).
7. **List / get (with the per-row report).** `GET /orgs/{orgId}/interop/imports` → `{ items: [...] }` (summary, no rows); `GET …/{jobId}` → the job + its `rows[]`.

## 6. Guard / negative cases

- **Tenant isolation (FR-001).** orgB's owner addressing `/orgs/{orgA}/interop/exports` → **403/404** (default-deny); reading orgA's import job under orgB's path → **404** (invisible).
- **Default-deny (FR-011).** An AUDITOR (`interop:read`) can **list/get** exports + imports (200) but a **request / apply** → **403**. A HOST/PARTICIPANT (no `interop:*`) → **403** even on the read surface.
- **MFA gate (SC-004).** An MFA-less ADMIN on a manage route (`POST .../exports` or `.../imports`) → **403 `MFA_ENROLLMENT_REQUIRED`**.
- **Boundary validation.** A malformed CSV (empty / missing header column / over `INTEROP_IMPORT_MAX_ROWS`) → **422 `INTEROP_VALIDATION_FAILED`**. A download on a non-COMPLETED job → **409 `INTEROP_VALIDATION_FAILED`**; a missing artifact → **404 `INTEROP_NOT_FOUND`**.

## 7. Run the gates (all green before report)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck && pnpm -r lint && pnpm -r build
pnpm -r --workspace-concurrency=1 test
```

Targeted spec files: [`apps/api/src/interop/interop-csv.spec.ts`](../../apps/api/src/interop/interop-csv.spec.ts) (pure parse/validate/sha256), [`apps/api/test/interop.export.e2e.spec.ts`](../../apps/api/test/interop.export.e2e.spec.ts) (determinism, PII-minimization, tenant scope, default-deny, MFA gate), [`apps/api/test/interop.import.e2e.spec.ts`](../../apps/api/test/interop.import.e2e.spec.ts) (dry-run no-write, apply via the invitation flow, re-apply idempotency, default-deny).
