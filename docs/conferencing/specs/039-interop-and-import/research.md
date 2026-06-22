# Phase 0 — Research & Design Decisions: Interop & Import (039)

This documents the design decisions actually taken in the shipped `apps/api/src/interop` module, each with its rationale and the alternative that was rejected. It is grounded in [plan.md](./plan.md), the merged code, and the two e2e suites ([`interop.export.e2e.spec.ts`](../../apps/api/test/interop.export.e2e.spec.ts), [`interop.import.e2e.spec.ts`](../../apps/api/test/interop.import.e2e.spec.ts)) + the pure-unit [`interop-csv.spec.ts`](../../apps/api/src/interop/interop-csv.spec.ts).

---

## D1 — A NEW owned module, not an extension of an existing one

**Decision.** `InteropModule` is a NEW NestJS module ([`interop.module.ts`](../../apps/api/src/interop/interop.module.ts)), a sibling of the clinical/courses/matters modules, owning two control planes: the vertical **export** plane (`InteropExportController` + `InteropExportService`) and the data **import** plane (`InteropImportController` + `InteropImportService`).

**Rationale.** Interop is a cross-vertical concern (it reads three different source domains) but has its own owned tables, audit catalog, RBAC domain (`interop:*`), and ports. Folding it into any one vertical (clinical / courses / matters) would couple that vertical to the other two. A dedicated module keeps the import graph one-way: `interop → { database, audit, auth, rbac, invitations, guests, courses }` — and none of those imports `interop` back (no cycle).

**Alternative rejected.** Hanging export off each vertical module (a `clinical/export`, a `courses/export`) — rejected: it scatters the PII-minimization discipline, the at-rest-encryption seam, and the export-job audit across three modules and forces each to know the others' source models.

---

## D2 — All external effects behind ports with deterministic mock adapters

**Decision.** Each export kind is produced behind a port — `FhirExportPort` / `LegalDmsExportPort` / `LmsGradeExportPort` (Symbol tokens) — bound to a deterministic, **network-free** mock adapter via `{ provide: TOKEN, useExisting: MockAdapter }` (the IntegrationsModule line-57 precedent). The mock adapters read the real org source data and assemble a PII-minimized artifact; there is NO live FHIR/ABDM, LTI 1.3/AGS, or court-DMS call.

**Rationale.** The entire control plane (export jobs + encrypted artifacts, import jobs + per-row ledger, member/guest/enrollment creation) is buildable and gate-green tonight with no network. The LIVE bindings become an operational swap behind the SAME port interface — no caller change (the 019 `ConnectorPort` V2 precedent). Determinism (sorted source reads + stable JSON key order) means the SAME source state yields a byte-identical artifact and a reproducible `resultSha256` — directly testable (`second.body['resultSha256']` equals `first`).

**Alternative rejected.** Stubbing live SDKs directly in the service — rejected: it leaks transport concerns into the control plane and makes the live swap a service rewrite rather than a provider rebind.

> The env carries `INTEROP_FHIR_PROVIDER` / `INTEROP_DMS_PROVIDER` / `INTEROP_LMS_PROVIDER` (`'mock' | 'live'`, default `mock`) so a live adapter can be selected per provider without an interface change.

---

## D3 — Reuse the existing identity flows on import; never a raw insert (FR-009)

**Decision.** The apply path creates subjects ONLY through the existing request-scoped domain services: members via `InvitationsService.create` (CLIENT_ROSTER), enrollments via `CoursesAdminService.enroll` (STUDENT_ROSTER), and guest authorizations via `GuestsService.createAuthorization` (GUEST_LIST). `InteropModule` imports `InvitationsModule`, `CoursesModule`, `GuestsModule` to do so.

**Rationale.** Import must NOT become a back-door around identity rules. By routing through `InvitationsService`, the import honors domain restriction (`ORG_DOMAIN_RESTRICTED`), supersede, and already-in-org skip exactly as a hand-typed invite would. A `mapApplyError` translation turns those domain exceptions into PII-free per-row codes: `ALREADY_IN_ORGANIZATION` / `COURSE_CONFLICT` → `SKIPPED` (idempotency convergence), `ORG_DOMAIN_RESTRICTED` → `DOMAIN_RESTRICTED` (INVALID), `COHORT_FULL` → `COHORT_FULL` — and **re-throws anything else** so a programming/infra error is never silently swallowed.

**Alternative rejected.** A raw `account` / `membership` / `enrollment` insert from the import service — rejected: it would bypass domain restriction + supersede + audit and create an unaudited identity path (a direct FR-009 violation).

---

## D4 — Request-scope discipline (admin-only, no participant plane)

**Decision.** Both `InteropExportService` and `InteropImportService` are `@Injectable({ scope: Scope.REQUEST })` and read/write owned rows through `TenantPrismaService` (org bound from the verified actor). The import service calls the REQUEST-scoped `InvitationsService` / `CoursesAdminService` / `GuestsService` within the SAME request. There is NO `@Public` participant route.

**Rationale.** Interop is admin-only (`interop:read` / `interop:manage`). The request-scoped tenant client makes a foreign `:orgId` (or a job outside the org) `NOT_FOUND` by construction — no manual org filter to forget. Because there is no participant/token-scoped plane, no raw-PRISMA token-scoped path is needed (the booking admin-path precedent).

**Alternative rejected.** A singleton service with a manual `organizationId` filter on every query — rejected for the admin paths (forgettable, error-prone). The EXPORT **adapters**, however, ARE singletons that read source models with an explicit `organizationId` WHERE (see D8) — that is deliberate and isolated to the read-only source projection.

---

## D5 — Idempotency via a natural key + a P2002 race catch (SC-001)

**Decision.** The import job carries `@@unique([organizationId, sourceSha256, dryRun])`, where `sourceSha256` is the sha256 of the parsed CSV. `createImport` pre-flights a `findFirst` on that key and, if a job exists, returns it unchanged. The `persistJob` transaction additionally catches Prisma `P2002` and re-reads the winning row, so a concurrent identical import still converges.

**Rationale.** Re-applying the IDENTICAL CSV must create ZERO additional rows (SC-001) — proven in the apply test: `reapply.body['id']` equals the first apply's id and the invitation count is unchanged. The sha256 of the canonical CSV is a stable, content-addressed key; the dual guard (pre-flight + P2002 catch) makes convergence hold both serially and under contention. A dry-run and an apply of the same CSV are DISTINCT runs (the `dryRun` discriminator).

**Alternative rejected.** Per-row dedup only (no job-level key) — rejected: it leaves a window where two concurrent applies each create a full job + row set. The natural key + P2002 catch is the booking/billing idempotency precedent.

---

## D6 — Two-tier idempotency: job key + per-row already-present skip

**Decision.** Beyond the job-level natural key (D5), the apply pre-checks the subject's presence per row: CLIENT_ROSTER looks up an ACTIVE membership by email; STUDENT_ROSTER looks up an existing enrollment by `(cohortId, resolvedIdentityKey)` (mirroring `CoursesAdminService`'s guest identity-key slugification EXACTLY). A present subject → `SKIPPED` with no created ref. GUEST_LIST idempotency is at the JOB level only (a re-apply returns the existing APPLIED job).

**Rationale.** A partially-overlapping roster (some members already present) must converge cleanly — proven by the "already-present member is SKIPPED" test (the Owner's own address → SKIPPED; a fresh address → APPLIED). The per-row pre-check produces a clean `SKIPPED` even before `InvitationsService` would throw `ALREADY_IN_ORGANIZATION` (which `mapApplyError` also catches as a belt-and-braces SKIPPED).

**Alternative rejected.** Relying only on the domain service throwing — rejected: it works but produces noisier control flow; the explicit pre-check is clearer and matches the courses enrollment dedup.

---

## D7 — Encryption-at-rest for the export artifact; PII-free everything else (FR-005)

**Decision.** The produced artifact bytes are stored encrypted-at-rest via `OBJECT_STORAGE_PORT` (AES-256-GCM, `RECORDING_ENC_KEY`) under a DISTINCT `interop/<org>/export/<id>` key namespace. `InteropModule` binds a PRIVATE `FilesystemObjectStorageAdapter` for this (`{ provide: OBJECT_STORAGE_PORT, useClass: FilesystemObjectStorageAdapter }`) — reusing the 008 adapter class + the same env key under a new namespace (the 033/035 precedent), NOT RecordingModule's export. The job row carries only the object-store `resultRef` + `resultSha256` + `resultBytes` + `recordCount`. Download decrypts on the fly and returns base64 with the sha256.

**Rationale.** A clinical/legal/education export package is sensitive; it must never sit in Postgres in plaintext nor leak into audit. Storing only the key + integrity hash keeps the control plane PII-free and makes integrity verifiable (the download re-asserts the sha256). The artifact bodies for the FHIR bundle carry only ids / pseudonymous `subjectKey` / `recordType` / counts / `contentHash` / `structuredScore` / ICD-10 codes — never a name/DOB/clinical text.

**Alternative rejected.** Storing the artifact bytes (or even a JSON blob) on the job row — rejected: it puts sensitive content in Postgres and audit reach, defeating FR-003/FR-005.

---

## D8 — Source reads via the RAW PrismaClient with an explicit org filter (the adapter seam)

**Decision.** The three mock export adapters are singletons that read their SOURCE models (`clinicalRecord` + `clinicalNoteVersion`, files/matter, `cohort` + `cohortCompletion`) via the injected raw `PrismaClient`, scoping by `organizationId` EXPLICITLY in every WHERE clause. The LMS adapter first verifies the cohort belongs to the org before reading its completions (never leak a cross-tenant cohort).

**Rationale.** A singleton adapter has no request scope, so it cannot use `TenantPrismaService`; the explicit org filter is the tenant guard (the 013 attendance-derivation / sweeper precedent). The subject-key selector test proves cross-subject scoping (`subjectA` present, `subjectB` absent); the foreign-org test proves cross-tenant isolation (404 before any read).

**Alternative rejected.** Making the adapters request-scoped — rejected: it complicates DI for a pure read projection and is unnecessary because the org is already a known, server-derived value passed in the port input.

---

## D9 — PII-minimization is structural in the audit constructors (FR-003/FR-010/FR-014)

**Decision.** The typed audit constructors in [`audit/interop-events.ts`](../../apps/api/src/interop/audit/interop-events.ts) take ONLY derived, PII-free facts (kind / status / counts / `resultRef` / sha256 / a reason code). Every event flows through the unchanged `AuditRecorder.record(event, tx)` in the SAME transaction as the job/state write (no unaudited path, no parallel store). Seven actions: `interop.export_requested|completed|failed`, `interop.import_dry_run|applied|failed`, `interop.access_denied`.

**Rationale.** The `FORBIDDEN_KEY` scrub catches a forbidden key but not a name passed as a value; so the builders are designed to never receive a name/email in the first place — PII is OMITTED STRUCTURALLY. The e2e suites assert the artifact and the audit blob contain no seeded display name and no raw email (`expect(blob).not.toMatch(/Patient .../)`, `expect(JSON.stringify(events)).not.toContain(goodA)`).

**Alternative rejected.** Recording the full request body / row payload and relying on a scrub — rejected: a scrub is a denylist; structural omission is a safe allowlist.

---

## D10 — A pure CSV helper isolates parse/validate/hash from the DB

**Decision.** `parseImportCsv` ([`interop-csv.ts`](../../apps/api/src/interop/interop-csv.ts)) is a pure, network-free, DB-free function: it turns a raw CSV string into a structured, per-row-validated, PII-minimized parse result and computes the row + whole-CSV sha256. Per-kind column schemas use Zod (`email` for CLIENT_ROSTER; `display_name` + optional uuid `account_id` for STUDENT_ROSTER; `display_name` for GUEST_LIST). Whole-CSV failures (`EMPTY_CSV` / `MISSING_HEADER_COLUMN` / `TOO_MANY_ROWS`) throw `InteropCsvError`; individual bad rows are returned `valid: false` with a PII-free code.

**Rationale.** Keeping structural validity + hashing pure makes it unit-testable without a DB (`interop-csv.spec.ts` proves the per-kind schemas, the PII-free codes, RFC-4180-lite quoting, determinism, and the failure modes). The DB-dependent verdict (already-present, domain-restricted) is decided downstream in the service. The row bound is `INTEROP_IMPORT_MAX_ROWS` (env, default 5000).

**Alternative rejected.** A streaming CSV library + in-service validation — rejected: heavier, harder to make deterministic for the sha256, and couples parsing to the request.

---

## D11 — Default-deny + MFA-gated manage; Auditor is read-only

**Decision.** Read routes require `interop:read` (Owner/Admin/Auditor); mutating routes (export request, import dry-run + apply) require `interop:manage` (Owner/Admin only), which is MFA-gated (the privileged-rows precedent). `interop:read` is intentionally NOT in `MUTATING_PERMISSIONS` (the Auditor read-only invariant). HOST/ASSISTANT/PARTICIPANT hold neither.

**Rationale.** Default-deny everywhere (FR-011): a non-permitted caller → 403; an MFA-less Admin on a manage route → 403 `MFA_ENROLLMENT_REQUIRED`. Proven by the export suite (AUDITOR reads exports but a request → 403; a HOST read → 403; an MFA-less Admin → `MFA_ENROLLMENT_REQUIRED`) and the import suite (AUDITOR reads but an apply → 403; a PARTICIPANT read → 403).

**Alternative rejected.** A single `interop:manage` covering reads too — rejected: it would deny the Auditor the read-only visibility the spec grants and violate the Auditor read-only invariant.

---

## D12 — Mutable job tables, append-only row ledger

**Decision.** `InteropExportJob` and `InteropImportJob` are intentionally MUTABLE (their `PENDING → COMPLETED|FAILED` / `PENDING → DRY_RUN|APPLIED|FAILED` lifecycle is a per-job state machine) and get NO append-only trigger. `InteropImportRow` IS append-only — `UPDATE`/`DELETE` refused by triggers reusing `audit_append_only()`.

**Rationale.** The per-row outcome ledger is tamper-evident evidence (FR-012) and must never be edited after the fact; the jobs are working state that must transition. The `@@unique` natural key + app-level get-or-create guard the jobs against duplication; the trigger guards the rows against tampering.

**Alternative rejected.** Append-only on the jobs too (writing a new row per transition) — rejected: it complicates the simple terminal-status lifecycle for no evidentiary gain, since each transition is already audited in the same tx.
