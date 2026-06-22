# Requirements Checklist: Interop & Import (039)

**Purpose**: Map each functional requirement (FR) and success criterion (SC) in [spec.md](../spec.md) to its shipped status + the safety-invariant test(s) that prove it.
**Feature**: [spec.md](../spec.md) · **Status**: SHIPPED + merged (reverse-documented).

This is a reverse-documentation checklist: every FR/SC is DONE in the merged code. Each row cites the real proving artifact — the controllers/services/DTOs/triggers in [`apps/api/src/interop`](../../../apps/api/src/interop) and the loudly-named invariants in the three suites:
- [`interop-csv.spec.ts`](../../../apps/api/src/interop/interop-csv.spec.ts) — pure CSV parse/validate/sha256 (no DB).
- [`interop.export.e2e.spec.ts`](../../../apps/api/test/interop.export.e2e.spec.ts) — export determinism, PII-minimization, tenant scope, default-deny, MFA gate.
- [`interop.import.e2e.spec.ts`](../../../apps/api/test/interop.import.e2e.spec.ts) — dry-run no-write, apply via the invitation flow, re-apply idempotency, default-deny.

## Content Quality

- [x] No implementation details leak into spec.md (behavior + named seams only)
- [x] Focused on user value (DPDP portability + roster onboarding)
- [x] All mandatory sections completed (Users/roles, FRs, Out of scope, Success criteria)

## Requirement Completeness

- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] All FRs map to a shipped artifact + a proving test
- [x] Scope is clearly bounded (Out of scope flags the live-binding follow-ups)

---

## Functional requirements → status + proving invariant

| FR | Requirement (abridged) | Status | Shipped artifact | Proving test / invariant |
| --- | --- | --- | --- | --- |
| FR-001 | Export is tenant-scoped; a cross-tenant target → 404 | DONE | `InteropExportService.requireJob` via `TenantPrismaService`; `@OrgScoped` controller | export e2e: *"a foreign org export request → 404 (tenant isolation)"*; *"a subjectKey selector exports only that subject's records (cross-subject scoping)"* |
| FR-002 | Three export kinds behind ports, each a deterministic MOCK adapter, no network | DONE | `FhirExportPort`/`LegalDmsExportPort`/`LmsGradeExportPort` + the three `Mock*Adapter`s; `useExisting` bindings in `interop.module.ts` | export e2e: *"produces a deterministic … bundle"* (FHIR sha256 repeats), *"LEGAL_DMS produces a deterministic manifest"*; csv-free determinism asserted |
| FR-003 | Exports PII-minimized — ids/pseudonyms/counts/sha256 only | DONE | `MockFhirExportAdapter` (subjectKey pseudonym, contentHash, no name/DOB); `toExportJobDto`; `interop-events.ts` | export e2e: *"PII-MINIMIZED: the artifact carries the pseudonymous subjectKey, never a name"* (`artifact.not.toMatch(/Patient .../)`); *"AUDITED PII-free"* (`blob.not.toMatch(/Patient .../)`) |
| FR-004 | Every export records requested + completed\|failed in the same tx as the job write | DONE | `createExport` / `markFailed` — `prisma.$transaction` wrapping the job write + `audit.record(…, tx)` | export e2e: *"export_requested + export_completed, no name in any payload"* (≥2 events found) |
| FR-005 | Artifact stored encrypted-at-rest (AES-256-GCM, `OBJECT_STORAGE_PORT`, `interop/` namespace); sha256 recorded; downloadable by `interop:read` | DONE | `createExport` (encrypt+`storage.put`, `resultSha256`); `downloadArtifact` (decrypt, verify sha); private `FilesystemObjectStorageAdapter` bound in module | export e2e: download asserts `dl.body['sha256'] === resultSha256` and decodes to a `Bundle` |
| FR-006 | Import accepts a CSV (CLIENT/STUDENT/GUEST), validated row-by-row (zod) | DONE | `parseImportCsv` (Zod per-kind schemas) + `createImport` boundary checks | csv unit: per-kind column validation; import e2e: dry-run `totalRows:3, validRows:2, invalidRows:1` |
| FR-007 | Dry-run produces per-row verdicts (VALID/INVALID) and writes NO member/guest/account row | DONE | `InteropImportService.runDryRun` (verdicts only; no apply path) | import e2e: *"dry-run validates per-row + writes NO member/invitation row"* (`countInvitations` unchanged) |
| FR-008 | Apply is idempotent: creates via existing flows, SKIPs present subjects, converges on re-apply of the same CSV | DONE | `runApply` + `applyValidRow` + the `@@unique([organizationId, sourceSha256, dryRun])` get-or-create + P2002 catch | import e2e: *"apply creates members via the invitation flow; re-apply is idempotent (zero new rows, SC-001)"* (`reapply.id === applyJobId`) |
| FR-009 | Import never bypasses identity rules — members via `InvitationsService`, never a raw account insert | DONE | `applyValidRow` calls `invitations.create` / `courses.enroll` / `guests.createAuthorization`; `mapApplyError` honors `ORG_DOMAIN_RESTRICTED` | import e2e: applied rows carry a `createdRef` = invitation id; *"already-present member is SKIPPED"* |
| FR-010 | Import rows PII-safe at rest — a row sha256 + PII-free outcome/errorCode, never raw email/name | DONE | `InteropImportRow` (rowSha256/outcome/errorCode/createdRef); `ImportRowDto` projection | import e2e: *"PII-MINIMIZED … the raw email is NOT present"* (`JSON.stringify(rows).not.toContain(goodA)`); csv unit: *"PII-free code, no raw value"* |
| FR-011 | Default-deny everywhere; non-permitted → 403; service-layer cross-tenant/state denial → `interop.access_denied` | DONE | `@RequirePermission` guard (`access.denied`); `interop:read` absent from AUDITOR's mutating set; `InteropEvents.accessDenied` | export e2e: *"an AUDITOR can READ … but cannot REQUEST"* (403), *"a HOST … → 403"*; import e2e: *"AUDITOR … cannot APPLY"* (403), *"a PARTICIPANT … → 403"* |
| FR-012 | Append-only evidence: `InteropImportRow` tamper-evident (no_update/no_delete triggers) | DONE | `interop_import_row_no_update` / `_no_delete` triggers reusing `audit_append_only()` in [`append_only.sql`](../../../packages/database/prisma/migrations-extra/append_only.sql); `@@map("interop_import_row")` | append-only trigger present + guarded by `to_regclass`; ledger written via `createMany`, never updated |

## Success criteria → status + proving invariant

| SC | Criterion | Status | Proving test / invariant |
| --- | --- | --- | --- |
| SC-001 | Re-applying an identical CSV creates zero additional rows | DONE | import e2e: *"re-apply is idempotent (zero new rows, SC-001)"* — same job id, `countInvitations` unchanged |
| SC-002 | A dry-run leaves the DB unchanged | DONE | import e2e: *"writes NO member/invitation row"* — `countInvitations(org)` equals the before-count |
| SC-003 | No export artifact or audit payload contains a name/email/DOB/clinical-or-file text | DONE | export e2e: artifact + audit blob both assert `not.toMatch(/Patient [0-9a-f]{8}/)`; import e2e audit `not.toContain` the email |
| SC-004 | Foreign-org export → 404; Auditor write → 403; MFA-less admin → MFA_ENROLLMENT_REQUIRED | DONE | export e2e: foreign request → 404/403; AUDITOR request → 403; *"an MFA-less ADMIN → 403 MFA_ENROLLMENT_REQUIRED"* |
| SC-005 | Gate green: typecheck, lint, build, sharded test, openapi+api-client | DONE | `pnpm gate` chain green on merge (the 039 merge commit) |

---

## Out-of-scope items (flagged follow-ups, NOT regressions)

- Live FHIR/ABDM submission, live LTI 1.3 + AGS passback, real DMS push — deferred behind the SAME `FhirExportPort` / `LegalDmsExportPort` / `LmsGradeExportPort` (an operational swap selected by `INTEROP_*_PROVIDER`, no interface change).
- Async large-bundle export generation + artifact-retention sweep — not built (exports are produced synchronously in-request).
- Full clinical fidelity — the FHIR bundle is a minimal Patient/Encounter/Observation reduction over the 035 clinical control plane.

## Notes (discrepancies / judgement calls observed during reverse-documentation)

- **Per-row outcome naming.** spec.md FR-007 describes dry-run verdicts as `WOULD_CREATE / WOULD_SKIP / ERROR`; the shipped enum/DTO uses `VALID / INVALID` for dry-run and `APPLIED / SKIPPED` for apply (`InteropRowOutcome`). The semantics are equivalent; the shipped names are the binding contract.
- **Apply persisted status.** spec.md implies a generic import job; the shipped `InteropImportJob.status` persists as `DRY_RUN` or `APPLIED` (the `PENDING`/`FAILED` enum members exist but the synchronous happy path goes straight to a terminal status in the same tx).
- **Import targets.** Per the plan's "REALITY correction", STUDENT_ROSTER enrolls via `CoursesAdminService` (037 courses) and the FHIR export reads the 035 clinical control plane — both shipped exactly as the adapters describe. The audit `interop.import_failed` and `interop.access_denied` constructors exist in `interop-events.ts` but are not exercised on the happy paths (they back the failure/denial branches).
- **No frontend surface.** 039 ships an API-only feature (no `apps/web`/`apps/admin` interop view), so there is no a11y/i18n participant surface to gate — consistent with its admin-only, no-`@Public` posture.
