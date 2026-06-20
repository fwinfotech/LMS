# Tasks — 035-clinical-documentation (dependency-ordered)

T001 [shared] Add CLINICAL_ACTIONS + ClinicalAction to packages/shared/src/audit.ts (after BOOKING_ACTIONS) and `| ClinicalAction` to AuditEventInput.action. Re-export in packages/shared/src/index.ts. [P with T002]
T002 [shared] Add packages/shared/src/clinical-instruments.ts (PHQ-9 + GAD-7 item defs, Likert options, scoreInstrument(), severity bands, Zod answer schema) and clinical-icd10.ts (frozen catalog + validateIcd10); re-export from index.ts.
T003 [api/audit] Spread ...CLINICAL_ACTIONS into KNOWN_ACTIONS in apps/api/src/audit/audit-recorder.service.ts (sorted import). Depends T001.
T004 [api/audit] Add apps/api/src/audit/clinical-events.ts typed builders (PII-free; targetType 'ClinicalRecord'). Depends T001.
T005 [db] Add enums + ClinicalRecord / ClinicalNoteVersion / ClinicalAccessEvent + back-relations (Organization, Meeting onDelete:SetNull) to schema.prisma. @@map snake_case on the two append-only models.
T006 [db] `prisma migrate dev --create-only --name 035_clinical_documentation`; paste the no_update/no_delete triggers + @@unique([recordId,versionSequence]) into the generated migration.sql tail; mirror the block into migrations-extra/append_only.sql; then `prisma migrate dev`. Depends T005.
T007 [db] Register the 3 models in packages/database/src/tenant.ts TENANT_OWNED_MODELS + update the tenant-catalog test. Depends T005.
T008 [api/config] Add CLINICAL_RETENTION_SWEEP_ENABLED + CLINICAL_RETENTION_DEFAULT_DAYS to env.ts (schema + ApiEnv accessor + loadApiEnv). [P]
T009 [api] ClinicalScoringService (validate via shared Zod, compute structuredScore). Depends T002.
T010 [api] ClinicalService: create (screening/note/plan, encrypt body via OBJECT_STORAGE_PORT, v1, audit), amendRecord (append version, supersedes, bump currentVersionId, transactional seq, audit), attachDiagnosis (validate ICD-10), readRecordIndex (no body), readVersionBody (default-deny author||consent:manage, decrypt, audit/deny). Depends T004,T006,T009.
T011 [api] dto/clinical.dto.ts (class-validator + explicit @ApiProperty type:). [P with T010]
T012 [api] ClinicalAdminController @Controller('orgs/:orgId/clinical-records') @OrgScoped + consent:read/manage. Depends T010,T011.
T013 [api] ClinicalRetentionSweeper (mirror transcription-retention.sweeper.ts), @Cron gated. Depends T006,T008.
T014 [api] ClinicalModule (imports Auth/Rbac/Audit; PRIVATE OBJECT_STORAGE_PORT; providers + exports) + register in app.module.ts. Depends T010,T012,T013.
T015 [contract] `pnpm --filter @repo/api-client generate` (openapi:emit first). Depends T012.
T016 [test] apps/api/test/clinical-documentation.e2e-spec.ts covering INV-1..INV-5 + SC-1..SC-6 (unique slugs/emails per test). Depends T014.
T017 [test] Extend the audit-coverage taxonomy test to assert clinical.* are KNOWN + emitted; update tenant-catalog test. Depends T003,T007.
T018 [gate] pnpm -r typecheck && lint && build; sharded api test. Depends all.

Follow-ups (separate, flagged): F1 voice-to-note via SUMMARIZATION_PORT; F2 live ICD-10 lookup; F3 INTAKE required-step auto-satisfaction; F4 020 erasure + 021 rights-export for clinical records (keyed by subjectKey); F5 live S3 binding.