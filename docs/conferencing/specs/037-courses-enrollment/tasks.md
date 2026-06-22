T001 schema.prisma: add Course, Cohort, CohortSession, Enrollment, CohortCompletion + enums (CourseStatus, CohortStatus, EnrollmentStatus, CompletionOutcome) + Organization back-relations + @@map/@@unique/@@index; cohort_completion is @@map snake_case append-only. [P]
T002 migrate dev --create-only --name 037_courses_enrollment; add cohort_completion no_update/no_delete trigger to migration.sql + migrations-extra/append_only.sql (to_regclass DO block reusing audit_append_only); migrate dev.
T003 packages/database/src/tenant.ts: add Course/Cohort/CohortSession/Enrollment/CohortCompletion to TENANT_OWNED_MODELS + update the catalog test.
T004 packages/shared/src/audit.ts: COURSE_ACTIONS const (13 actions) + CourseAction type + add to AuditEventInput.action union.
T005 packages/shared/src/index.ts: re-export COURSE_ACTIONS + CourseAction.
T006 audit-recorder.service.ts: import + spread ...COURSE_ACTIONS into KNOWN_ACTIONS.
T007 packages/shared/src/rbac.ts: add course:read (OWNER/ADMIN/HOST/AUDITOR) + course:manage (OWNER/ADMIN/HOST own-scope) to PERMISSIONS + ROLE_PERMISSIONS + MUTATING_PERMISSIONS(manage).
T008 packages/shared/src/rbac.test.ts: EXPECTED_MATRIX rows + MUTATING/read-only assertions mirroring attendance:read/manage.
T009 config/env.ts: COURSE_COMPLETION_SWEEP_ENABLED (schema + ApiEnv + mapping, default off).
T010 attendance.module.ts: ADDITIVE export of CertificateService (+ confirm AttendanceService exported).
T011 courses-events.ts: typed PII-free event constructors (booking-events mirror). [P]
T012 dto/courses.dto.ts: class-validator + @ApiProperty(type:) DTOs. [P]
T013 cohort-completion-rule.evaluator.ts + its unit test (pure; same-inputs-same-outcome). [P]
T014 cohort-completion-rule.reader.ts: precedence COHORT_TEMPLATE->COURSE_RULE->SAFE_DEFAULT_ALL_SESSIONS (Zod-parsed snapshot).
T015 cohort-session-minter.ts: singleton JoinLinksService meeting+occurrence+joinlinks mint in tx (booking-meeting-minter verbatim adaptation).
T016 courses-admin.service.ts: REQUEST-scoped TenantPrismaService + RequestActor; course/cohort CRUD; idempotent capacity-bounded enroll; withdraw + FIFO waitlist promotion; own-scope HOST; audits.
T017 cohort-completion.service.ts: derive completion from AttendanceService.deriveSession/AttendanceRecords across cohort sessions; upsert append-only CohortCompletion; set enrollment + cohort.completionFinalizedAt; audit.
T018 cohort-completion-certificate.service.ts: issue completion certificates ONLY for PASSED + no prior cert (NO-CERTIFICATE-BEFORE-COMPLETION); reuse 013 CertificateService minting; carry credit/grade/expiry; set CohortCompletion.certificateId; idempotent; audit.
T019 courses-admin.controller.ts: @OrgScoped + @RequirePermission surfaces (course CRUD, cohort/session, roster, completion:finalize, certificates:issue).
T020 courses.module.ts: wire providers/controllers/imports ([RbacModule,AuthModule,AuditModule,MeetingsModule,AttendanceModule]); register in app.module.ts.
T021 cohort-completion.sweeper.ts (OPTIONAL): @Cron gated on COURSE_COMPLETION_SWEEP_ENABLED, directly invokable. [flagged follow-up]
T022 test/courses.e2e.spec.ts: idempotent/capacity/waitlist/tenant/default-deny/attendance-derived completion/NO-CERTIFICATE-BEFORE-COMPLETION/append-only/audit invariants (randomUUID per test).
T023 openapi:emit + api-client generate; run full sharded gate.