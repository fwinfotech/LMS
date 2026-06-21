# Tasks — 039-interop-and-import (dependency-ordered)

## Phase 1 — shared + schema (no app code yet)
- T001 audit.ts: add INTEROP_ACTIONS const (7) + doc-block + InteropAction type + union member; index.ts re-export.
- T002 audit-recorder.service.ts: import + spread ...INTEROP_ACTIONS into KNOWN_ACTIONS.
- T003 rbac.ts: add interop:read + interop:manage (PERMISSIONS, OWNER/ADMIN sets, AUDITOR read, MUTATING+PRIVILEGED for manage).
- T004 rbac.test.ts: EXPECTED_MATRIX rows (interop:read OWNER/ADMIN/AUDITOR; interop:manage OWNER/ADMIN) — mirror integration:*.
- T005 env.ts: INTEROP_FHIR/LMS/DMS_PROVIDER enums + INTEROP_IMPORT_MAX_ROWS + ApiEnv accessors + loadApiEnv mapping.
- T006 schema.prisma: InteropExportJob, InteropImportJob (@@unique org+sha+mode), InteropImportRow (@@map interop_import_row) + Organization back-relations; tenant.ts catalog + test.
- T007 migration: --create-only 039_interop_and_import; hand-add interop_import_row append-only trigger to migration.sql + append_only.sql; migrate dev.

## Phase 2 — pure + ports (unit-testable, no controllers)
- T008 interop-csv.ts + interop-csv.spec.ts: pure parse/validate/sha256 + per-kind column schemas.
- T009 audit/interop-events.ts: typed PII-free constructors (integration-events.ts shape).
- T010 fhir-export.port.ts + MockFhirExportAdapter (deterministic minimal R4 bundle).
- T011 legal-dms-export.port.ts + MockLegalDmsExportAdapter (File bytes via FILE_OBJECT_STORAGE_PORT + manifest).
- T012 lms-grade-export.port.ts + MockLmsGradeExportAdapter (AGS line-item/score from AttendanceRecord+Certificate).

## Phase 3 — services + controllers
- T013 export.service.ts (request-scoped, tenant-scoped, encrypt+store artifact, audit, persist job).
- T014 import.service.ts (dry-run verdicts no-write; apply via InvitationsService/GuestsService idempotent; P2002 catch; audit).
- T015 dto/export.dto.ts + dto/import.dto.ts (explicit @ApiProperty types).
- T016 export.controller.ts + import.controller.ts (@OrgScoped + @RequirePermission).
- T017 interop.module.ts (port bindings via useExisting; imports) + register in app.module.ts.
- T018 openapi:emit + api-client generate.

## Phase 4 — integration tests + gate
- T019 test/interop.export.e2e.spec.ts (tenant scope, audit, PII-minimized, 404/403, MFA-gate).
- T020 test/interop.import.e2e.spec.ts (dry-run no-write, apply creates, re-apply idempotent, P2002, default-deny). Unique randomUUID slugs/emails.
- T021 Gate: typecheck && lint && build && sharded test green.