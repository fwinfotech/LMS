# Phase 1 — Data Model: Interop & Import (039)

All changes are **additive** to `packages/database/prisma/schema.prisma`. **No existing model is altered** except `Organization`, which gains additive back-relations only (`interopExportJobs`, `interopImportJobs`, `interopImportRows`). One versioned migration (`20260620195257_039_interop_and_import`) plus the hand-added `interop_import_row` append-only trigger in [`prisma/migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql) (the source of truth, pasted into the migration's tail so `prisma migrate deploy` reproduces it everywhere — Article XVI). Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`), `@@index([organizationId, …])`, `createdAt`/`correlationId` on every row.

**Tenant scoping rule (Article VII):** every owned model carries `organizationId` and is read/written only through the request-scoped `TenantPrismaService` for the admin export/import routes. The three EXPORT adapters read their **source** models (clinical / files+matters / cohort-completion) via the RAW `PrismaClient` scoping by `organizationId` **explicitly** (a singleton adapter has no request scope — the 013 attendance-derivation / sweeper precedent). The three owned tables are listed in the tenant catalog ([`packages/database/src/tenant.ts`](../../packages/database/src/tenant.ts)): `InteropExportJob`, `InteropImportJob`, `InteropImportRow`.

**PII-minimization rule (Article XIV / FR-003 / FR-010):** the artifact **bytes** live encrypted-at-rest in the object store under `interop/<org>/export/<id>`, **never in Postgres** — only the object-store key (`resultRef`), the integrity hash (`resultSha256`), and a count ride the job row. The per-row import ledger stores a **row sha256 ref** + a PII-free `outcome`/`errorCode` + a `createdRef` id — **never the raw email/name** from the CSV. No interop column holds a name, email, DOB, clinical text, or raw file/CSV bytes.

---

## 1. Enums (additive)

```prisma
/// The vertical export kind (US1, FR-002). FHIR_BUNDLE = a tele-therapy clinical R4
/// bundle (035 source); LEGAL_DMS = a tele-law document package (010 files / 036
/// matter docs); LMS_GRADE_PASSBACK = an education AGS-style grade file (037
/// enrollment grades + 013 attendance/certificates).
enum InteropExportKind {
  FHIR_BUNDLE
  LEGAL_DMS
  LMS_GRADE_PASSBACK
}

/// The export-job lifecycle (US1). PENDING (requested, not yet produced) → COMPLETED
/// (the deterministic mock adapter produced + stored an encrypted artifact) | FAILED
/// (the adapter reported a failure). Server-authoritative; no client write.
enum InteropExportStatus {
  PENDING
  COMPLETED
  FAILED
}

/// The data-import kind (US2). CLIENT_ROSTER (therapy clients → org members via the
/// invitation flow); STUDENT_ROSTER (learners → cohort enrollments via the courses
/// flow); GUEST_LIST (one-off guests → guest join authorizations via the guest flow).
enum InteropImportKind {
  CLIENT_ROSTER
  STUDENT_ROSTER
  GUEST_LIST
}

/// The import-job lifecycle (US2). PENDING (created) → DRY_RUN (validated row-by-row,
/// NO writes) | APPLIED (idempotent apply created members/guests/enrollments) | FAILED
/// (aborted at the boundary). A dry-run and an apply are SEPARATE jobs (distinct
/// dryRun flags), each terminal.
enum InteropImportStatus {
  PENDING
  DRY_RUN
  APPLIED
  FAILED
}

/// The per-row import outcome (US2, FR-007/FR-008). VALID / INVALID are the DRY-RUN
/// verdicts; APPLIED / SKIPPED are the APPLY outcomes (created / already-present-skip —
/// the idempotency convergence). Stored PII-minimized (a row sha256 + a PII-free
/// outcome/errorCode, NEVER the raw email/name — FR-010).
enum InteropRowOutcome {
  VALID
  INVALID
  APPLIED
  SKIPPED
}
```

> **Note on the API enum vs the DB enum.** The DTO status enum `INTEROP_IMPORT_STATUSES` carries `PENDING | DRY_RUN | APPLIED | FAILED` and the DTO row enum `INTEROP_ROW_OUTCOMES` carries `VALID | INVALID | APPLIED | SKIPPED` — both align 1:1 with the Prisma enums above. The service's internal `RowOutcome` type is the same four `InteropRowOutcome` members.

---

## 2. `InteropExportJob` — a vertical-export request + its result (US1, FR-001…FR-005)

```prisma
model InteropExportJob {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-001)

  kind   InteropExportKind
  status InteropExportStatus @default(PENDING)
  params Json // PII-free request facts (selector ids only)

  resultRef    String? // object-store key of the encrypted artifact; null until COMPLETED
  resultSha256 String? // sha256 hex of the produced artifact (integrity, FR-005)
  resultBytes  Int? // produced artifact size in bytes
  recordCount  Int? // count of exported resources (PII-free)
  failureCode  String? // PII-free reason code when FAILED

  requestedByAccountId String
  completedAt          DateTime?
  createdAt            DateTime  @default(now())
  updatedAt            DateTime  @updatedAt
  correlationId        String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, kind, createdAt(sort: Desc)])
  @@index([organizationId, status])
  @@map("interop_export_job")
}
```

| Field | Type | Optional | Notes |
| --- | --- | --- | --- |
| `id` | String (uuid) | — | PK |
| `organizationId` | String | — | **Tenant boundary** (FR-001). Cascade-deleted with the org. |
| `kind` | `InteropExportKind` | — | The requested vertical (drives the adapter selection). |
| `status` | `InteropExportStatus` | — | `@default(PENDING)`. Mutable lifecycle (see below). |
| `params` | Json | — | **PII-free** request facts only: `{ subjectKey \| matterId \| cohortId }` — a selector id, never a name. |
| `resultRef` | String? | yes | The object-store key (`interop/<org>/export/<id>`) of the encrypted artifact; `null` until `COMPLETED`. **Never the bytes.** |
| `resultSha256` | String? | yes | sha256 hex of the produced artifact — the integrity hash (FR-005). |
| `resultBytes` | Int? | yes | Stored artifact size in bytes (from `OBJECT_STORAGE_PORT.put`). |
| `recordCount` | Int? | yes | Count of exported resources/entries (PII-free). |
| `failureCode` | String? | yes | A PII-free reason code when `FAILED` (`EXPORT_PRODUCE_FAILED` / `EXPORT_STORE_FAILED`). |
| `requestedByAccountId` | String | — | The Owner/Admin who requested it. |
| `completedAt` | DateTime? | yes | Set when the job reaches `COMPLETED` or `FAILED`. |
| `createdAt` / `updatedAt` | DateTime | — | Standard. |
| `correlationId` | String | — | The request correlation id (rides the audit event). |

- **Role:** the audit-of-export control-plane row. One row per export request.
- **Lifecycle (state machine):** `PENDING` (created with the `interop.export_requested` audit, in one tx) → the adapter produces the artifact → it is encrypted + stored → `COMPLETED` (`resultRef`/`resultSha256`/`resultBytes`/`recordCount` set, `interop.export_completed`, in one tx). A produce/store failure → `FAILED` (`failureCode`, `interop.export_failed`, in one tx). **Intentionally MUTABLE** — this per-job state machine gets NO append-only trigger.
- **Key invariants:** PII-free `params` + result projection (FR-003); the artifact bytes are NEVER in Postgres (only `resultRef` + the hash); a foreign `:orgId` / a job outside the org is `NOT_FOUND` by construction (the `TenantPrismaService` WHERE clause; FR-001).

---

## 3. `InteropImportJob` — a CSV import + its summary counts (US2, FR-006…FR-009)

```prisma
model InteropImportJob {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-006)

  kind   InteropImportKind
  status InteropImportStatus @default(PENDING)
  dryRun Boolean // true = validate-only (NO writes, FR-007); false = idempotent apply (FR-008)

  sourceSha256 String // sha256 hex of the parsed CSV (the idempotency natural key)
  totalRows    Int     @default(0)
  validRows    Int     @default(0)
  invalidRows  Int     @default(0)
  appliedRows  Int     @default(0)
  skippedRows  Int     @default(0)
  failureCode  String? // PII-free reason code when FAILED

  requestedByAccountId String
  completedAt          DateTime?
  createdAt            DateTime  @default(now())
  updatedAt            DateTime  @updatedAt
  correlationId        String

  organization Organization      @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  rows         InteropImportRow[]

  @@unique([organizationId, sourceSha256, dryRun])
  @@index([organizationId, kind, createdAt(sort: Desc)])
  @@index([organizationId, status])
  @@map("interop_import_job")
}
```

| Field | Type | Optional | Notes |
| --- | --- | --- | --- |
| `id` | String (uuid) | — | PK |
| `organizationId` | String | — | **Tenant boundary** (FR-006). |
| `kind` | `InteropImportKind` | — | CLIENT_ROSTER / STUDENT_ROSTER / GUEST_LIST. |
| `status` | `InteropImportStatus` | — | `@default(PENDING)`; persisted as `DRY_RUN` or `APPLIED` (or `FAILED`). |
| `dryRun` | Boolean | — | The validate-only vs apply discriminator + part of the idempotency key. |
| `sourceSha256` | String | — | sha256 hex of the parsed CSV — **the idempotency natural key**. |
| `totalRows` / `validRows` / `invalidRows` / `appliedRows` / `skippedRows` | Int | — | `@default(0)`. PII-free aggregate counts. |
| `failureCode` | String? | yes | A PII-free reason code when `FAILED`. |
| `requestedByAccountId` | String | — | The Owner/Admin who ran it. |
| `completedAt` | DateTime? | yes | — |
| `createdAt` / `updatedAt` / `correlationId` | — | — | Standard. |

- **Role:** the import control-plane row (one logical run = one row). The per-row detail lives in `InteropImportRow`.
- **`@@unique([organizationId, sourceSha256, dryRun])`** — the idempotency natural key (FR-008 / SC-001). Re-running the SAME CSV in the SAME mode returns the **EXISTING** job (zero new rows). A dry-run and an apply of the same CSV are DISTINCT rows (the `dryRun` discriminator). The service does a pre-flight `findFirst` on this key AND catches the `P2002` race (a concurrent identical import re-reads the winning row), so convergence holds under contention.
- **Lifecycle:** `PENDING` (default) → `DRY_RUN` (validated, no writes) | `APPLIED` (idempotent apply) | `FAILED`. **Intentionally MUTABLE** — no append-only trigger; the `@@unique` natural key + the app-level get-or-create are the guards.
- **Key invariants:** a dry-run writes only the job + its rows (no member/guest/enrollment); the count fields are derived from the per-row results (`tallyRows`).

---

## 4. `InteropImportRow` — the APPEND-ONLY per-row outcome ledger (US2, FR-010/FR-012)

```prisma
model InteropImportRow {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-010)
  jobId          String

  rowIndex   Int // 0-based row position in the parsed CSV
  rowSha256  String // sha256 hex of the canonical row (PII-minimized reference)
  outcome    InteropRowOutcome
  errorCode  String? // PII-free validation/apply error code (e.g. INVALID_EMAIL, DOMAIN_RESTRICTED)
  createdRef String? // the created member/guest/enrollment id when APPLIED (never PII)

  createdAt     DateTime @default(now())
  correlationId String

  organization Organization     @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  job          InteropImportJob @relation(fields: [jobId], references: [id], onDelete: Cascade)

  @@unique([jobId, rowIndex])
  @@index([organizationId, jobId, rowIndex])
  @@map("interop_import_row")
}
```

| Field | Type | Optional | Notes |
| --- | --- | --- | --- |
| `id` | String (uuid) | — | PK |
| `organizationId` | String | — | **Tenant boundary** (FR-010). |
| `jobId` | String | — | FK → `InteropImportJob` (`onDelete: Cascade`). |
| `rowIndex` | Int | — | 0-based row position in the parsed CSV. |
| `rowSha256` | String | — | sha256 hex of the **canonical** row (`sha256(kind + rowIndex + trimmed-cells)`) — the **PII-minimized reference**, never the raw value. |
| `outcome` | `InteropRowOutcome` | — | VALID/INVALID (dry-run) or APPLIED/SKIPPED (apply). |
| `errorCode` | String? | yes | A PII-free code (`INVALID_EMAIL`, `MISSING_REQUIRED_FIELD`, `INVALID_FIELD`, `EMPTY_ROW`, `DOMAIN_RESTRICTED`, `COHORT_FULL`). |
| `createdRef` | String? | yes | The created invitation/enrollment/guest-authorization id when APPLIED — **never PII**. |
| `createdAt` / `correlationId` | — | — | Standard. |

- **Role:** the tamper-evident, PII-minimized per-row evidence ledger. One row per `(job, rowIndex)`.
- **APPEND-ONLY (FR-012):** `UPDATE` and `DELETE` are refused at the DB level by two `BEFORE` triggers (`interop_import_row_no_update`, `interop_import_row_no_delete`) that reuse the shared `audit_append_only()` function — the `audit_event` / `poll_vote` / `qa_upvote` template. Source: [`append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql) (guarded by `to_regclass('public.interop_import_row')`; pasted into the migration tail). **The `@@map("interop_import_row")` identifier MUST match the trigger's unquoted table name.**
- **`@@unique([jobId, rowIndex])`** — one outcome row per CSV row; an idempotent re-apply does NOT overwrite (the trigger forbids it — the new job is a separate row set).
- **Key invariants:** the ledger never carries the raw email/name (FR-010); it is immutable once written (FR-012).

---

## 5. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  interopExportJobs InteropExportJob[]
  interopImportJobs InteropImportJob[]
  interopImportRows InteropImportRow[]
}
```

No other existing model is altered. The export **source** models (`ClinicalRecord` + `ClinicalNoteVersion`, `File`/matter, `Cohort` + `CohortCompletion`) are read by the adapters with an explicit `organizationId` WHERE filter; they are NOT changed by this feature.

---

## 6. Migration & constraints

- Migration `packages/database/prisma/migrations/20260620195257_039_interop_and_import/` adds the three models + the four enums + the `Organization` back-relations.
- Non-declarative constraint (Article XVI): the `interop_import_row` `no_update` / `no_delete` triggers reusing `audit_append_only()`, hand-added to the migration's tail and to `migrations-extra/append_only.sql` (the 009/013/027/038 precedent — append-only file, never edit a shipped statement). `interop_export_job` and `interop_import_job` are **intentionally NOT** triggered — their lifecycle is a mutable per-job state machine; the `@@unique([organizationId, sourceSha256, dryRun])` natural key is their idempotency guard.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 039_interop_and_import`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
