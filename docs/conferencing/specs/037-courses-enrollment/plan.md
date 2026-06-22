# Feature 037 — Plan

## Tech / context
NestJS 11 ESM (apps/api), Prisma 7 (packages/database), strict TS (no any, no console.*), Logger/pino. New owned module apps/api/src/courses (a 034 BookingModule sibling). DB Postgres 17 @ localhost:5434. Reuse: 013 AttendanceService.deriveSession + evaluateVerdict + CertificateService; 002 singleton JoinLinksService for cohort-session minting; 011 EDUCATION MeetingTemplate snapshot; RBAC request-scoped TenantPrismaService + @OrgScoped + @RequirePermission; AuditRecorder.

## Architecture decisions
- REUSE-vs-NEW: NEW owned CoursesModule (course/cohort/enrollment/completion are genuinely new EDUCATION constructs). REUSE 013 attendance derivation + certificate minting + 002 meeting minting + 011 template config. Do NOT extend AttendanceModule in place — import it (additive export of CertificateService/AttendanceService).
- Control plane (buildable now): course/cohort CRUD, roster, attendance-derived completion, append-only completion record, completion certificate, public verify. External-effect / live-media: none required (attendance comes from mock media). Sweeper + notifications + EDUCATION seed = flagged follow-ups.
- New domain RBAC: course:read/course:manage mirror attendance:read/manage (HOST own-scope, AUDITOR read-only, NOT privileged) — requires rbac.test.ts update.
- Request-scope trap: CohortSessionMinter (singleton) does the minting via JoinLinksService.issue in a tx; the request-scoped CoursesAdminService never injects MeetingsService.
- Idempotency: enroll @@unique([cohortId,resolvedIdentityKey]) (P2002->reuse); completion @@unique([cohortId,resolvedIdentityKey]) + append-only trigger; certificate gate via CohortCompletion.certificateId.
- Append-only: cohort_completion @@map + no_update/no_delete trigger reusing audit_append_only (DO/to_regclass block in append_only.sql + migration.sql tail).

## Project structure
apps/api/src/courses/{courses.module.ts, courses-admin.controller.ts, courses-admin.service.ts, cohort-completion.service.ts, cohort-completion-rule.evaluator.ts, cohort-completion-rule.reader.ts, cohort-completion-certificate.service.ts, cohort-session-minter.ts, courses-events.ts, dto/courses.dto.ts}; apps/api/test/courses.e2e.spec.ts. Schema + tenant.ts + append_only.sql + shared audit/rbac + env + app.module edits.

## Migration
prisma migrate dev --create-only --name 037_courses_enrollment; add cohort_completion append-only trigger to migration.sql + migrations-extra/append_only.sql (to_regclass DO block reusing audit_append_only); prisma migrate dev. Register the 5 new models in packages/database/src/tenant.ts + its catalog test.

## Gate
pnpm -r typecheck && lint && build; emit openapi + api-client generate (controllers/DTOs changed); api suite sharded (vitest --shard=N/4 --no-file-parallelism).