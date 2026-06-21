# Feature Specification — 039-interop-and-import

## Summary
Vertical INTEROP (export) + data IMPORT. Org admins (1) export a tenant-scoped, PII-minimized data package in a vertical-appropriate shape — a FHIR R4 clinical bundle (therapy), a legal DMS document package (law), an LMS/LTI grade-passback file (education) — and (2) bulk-import clients/students/guests from a CSV with a dry-run preview followed by an idempotent apply. All external effects are behind ports with deterministic, network-free mock adapters (the 019 integrations precedent). No live SFU/media is involved.

## Why
DPDP-first portability + onboarding: practitioners must move their own data OUT to sector systems (clinical registries, court DMS, school LMS) and bring rosters IN without manual one-by-one entry — auditably, tenant-scoped, and PII-minimized.

## Users & roles
- OWNER/ADMIN (interop:manage, MFA-gated): request an export; run an import dry-run; apply an import.
- AUDITOR (interop:read): list/get export+import jobs, view the per-row dry-run report, download a produced artifact. Read-only.
- HOST/ASSISTANT/PARTICIPANT: no access (default-deny).
- A machine credential mapped to OWNER/ADMIN inherits interop:* (no new public-API path).

## Functional requirements
- FR-001 Export is tenant-scoped: only resources in the actor's org are exportable; a cross-tenant target → 404.
- FR-002 Three export kinds behind ports: FHIR_BUNDLE (therapy), LEGAL_DMS (law), LMS_GRADE_PASSBACK (education). Each has a deterministic MOCK adapter; NO live network.
- FR-003 Exports are PII-minimized: artifacts + audit carry ids/pseudonyms/verdicts/counts/sha256 only — never names, emails, DOB, clinical text, or raw file bytes in audit.
- FR-004 Every export records interop.export_requested + export_completed|export_failed in the same tx as the job write; produces an InteropExportJob audit-of-export row.
- FR-005 The export artifact is stored encrypted-at-rest (AES-256-GCM via FILE_OBJECT_STORAGE_PORT under the interop/ namespace, RECORDING_ENC_KEY) and downloadable by interop:read; its sha256 is recorded for integrity.
- FR-006 Import accepts a CSV (one of CLIENT_ROSTER / STUDENT_ROSTER / GUEST_LIST), validated row-by-row at the boundary (zod).
- FR-007 Dry-run produces a per-row verdict report (WOULD_CREATE / WOULD_SKIP / ERROR) and writes NO member/guest/account rows.
- FR-008 Apply is idempotent: it creates members via the existing invitation flow and guests via the existing guest-authorization flow, SKIPS already-present subjects, and converges on re-apply of the same CSV (same sourceSha256) — no duplicates, no error.
- FR-009 Import never bypasses identity rules: members are created through InvitationsService (domain restriction + supersede + already-in-org skip honored), never via a raw account insert.
- FR-010 Import rows are PII-safe at rest: InteropImportRow stores a row sha256 ref + a PII-free outcome/errorCode, never the raw email/name.
- FR-011 Default-deny everywhere; non-permitted attempts → 403 (the guard's access.denied); a service-layer cross-tenant/state denial → interop.access_denied.
- FR-012 Append-only evidence: InteropImportRow is tamper-evident (no_update/no_delete triggers).

## Out of scope (flagged follow-ups, NOT dropped)
- Live FHIR/ABDM submission, live LTI 1.3 + AGS passback, real DMS push (behind the same ports — operational swap, no interface change).
- Async large-bundle export generation + artifact-retention sweep.
- Full clinical fidelity: the FHIR bundle is a minimal Patient/Encounter/Observation reduction (no 037/036 source models exist).

## Success criteria
- SC-001 Re-applying an identical CSV creates zero additional rows (idempotency).
- SC-002 A dry-run leaves the DB unchanged.
- SC-003 No export artifact or audit payload contains a name/email/DOB/clinical-or-file text.
- SC-004 Foreign-org export → 404; Auditor write → 403; MFA-less admin → MFA_ENROLLMENT_REQUIRED.
- SC-005 Gate green: typecheck, lint, build, sharded test, openapi+api-client.