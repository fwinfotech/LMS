# Contracts — EDUCATION Courses, Cohorts & Enrollment (037)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS in `apps/api/src/courses` with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` (`pnpm --filter @repo/api openapi:emit`) and the typed client regenerated into `packages/api-client/src/schema.ts` (`pnpm --filter @repo/api-client generate`). Frontends consume **`@repo/api-client` only** (Article XIX). This README is the human-readable per-feature excerpt; the emitted contract is the source of truth.

Every route lives under one controller — `CoursesAdminController` (`@Controller('orgs/:orgId/courses')`). There is NO `@Public` learner-self-service surface in this slice; the only public touchpoint is the UNCHANGED 013 `@Public` `GET /verify/certificates/:token`, which a completion certificate reuses.

## Surfaces

| File | Surface | Permission |
| --- | --- | --- |
| [courses.md](./courses.md) | Course create / list / get / publish / archive (US1) | `course:manage` (mutate) / `course:read` (read) |
| [cohorts.md](./cohorts.md) | Cohort create / list / get + cohort-session add / list (US2) | `course:manage` / `course:read` |
| [enrollments.md](./enrollments.md) | Roster: enroll (idempotent, capacity-bounded) / list / withdraw + FIFO promote (US3) | `course:manage` / `course:read` |
| [completions.md](./completions.md) | Finalize attendance-derived completion / list + issue a completion certificate (US4/US5) | `course:manage` / `course:read` |
| [errors.md](./errors.md) | Shared error envelope + the feature's error codes | — |

## Conventions

- **Base path:** all routes are org-scoped under `/orgs/{orgId}/courses/...` with `@OrgScoped()` + `@RequirePermission`. The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id → **404** (indistinguishable from nonexistent — Article VII). Tenant-owned reads/writes go through `TenantPrismaService`.
- **HOST own-scope (FR-008):** a HOST sees/manages ONLY cohorts where `instructorAccountId === actor.accountId` (applied at the service layer); a foreign cohort → **404 COURSE_NOT_FOUND**. OWNER/ADMIN/AUDITOR are org-wide. Courses are org-wide reads (the cohort is the own-scope unit).
- **Default-deny:** a non-permitted actor → **403 PERMISSION_DENIED**. AUDITOR holds `course:read` only (read-only invariant); a manage attempt → **403**.
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad/extra body or param → **400 VALIDATION_FAILED** (or a specific code in [errors.md](./errors.md)). The stored completion-rule Json snapshot is Zod-parsed at finalize time.
- **Idempotency (Article XII):** course/cohort create is idempotent-shaped on `(org, slug)`; enroll is idempotent on `(cohort, resolvedIdentityKey)`; completion is idempotent on `(cohort, identity)` + append-only; certificate re-issue mints nothing.
- **Server-authoritative completion (FR-004):** the `outcome` is DERIVED from real 013 attendance across the cohort's session meetings — there is NO request field that asserts it.
- **Append-only completion (FR-006):** `CohortCompletion` is DB-trigger-immutable (UPDATE of a fact column / DELETE refused; one forward `certificateId` set permitted).
- **Audit (Article XIV / FR-009):** every state change emits through the 009 `AuditRecorder` in the same transaction (where one exists) with NO learner PII beyond a display-name-free identity key and NEVER a raw verify token. The `COURSE_ACTIONS` catalog: `course.created|published|archived`, `cohort.created|session_added`, `enrollment.enrolled|waitlisted|withdrawn|promoted`, `completion.finalized|certificate_issued`.

## Permissions used / added

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `course:read` (NEW) | Owner, Admin, Auditor, Host (own-scope) | No (never in `MUTATING_PERMISSIONS` — Auditor read-only) | No |
| `course:manage` (NEW) | Owner, Admin, Host (own-scope) | Yes | No (the attendance:manage / booking:manage precedent) |

## Route summary

| Method | Path | Permission | Body DTO → Response DTO |
| --- | --- | --- | --- |
| POST | `/orgs/{orgId}/courses` | `course:manage` | `CreateCourseDto` → `CourseDto` (201) |
| GET | `/orgs/{orgId}/courses` | `course:read` | `ListCoursesQueryDto` → `CourseListDto` |
| GET | `/orgs/{orgId}/courses/{courseId}` | `course:read` | → `CourseDto` |
| POST | `/orgs/{orgId}/courses/{courseId}/publish` | `course:manage` | → `CourseDto` |
| POST | `/orgs/{orgId}/courses/{courseId}/archive` | `course:manage` | → `CourseDto` |
| POST | `/orgs/{orgId}/courses/{courseId}/cohorts` | `course:manage` | `CreateCohortDto` → `CohortDto` (201) |
| GET | `/orgs/{orgId}/courses/{courseId}/cohorts` | `course:read` | → `CohortListDto` |
| GET | `/orgs/{orgId}/courses/cohorts/{cohortId}` | `course:read` | → `CohortDto` |
| POST | `/orgs/{orgId}/courses/cohorts/{cohortId}/sessions` | `course:manage` | `AddCohortSessionDto` → `CohortSessionDto` (201) |
| GET | `/orgs/{orgId}/courses/cohorts/{cohortId}/sessions` | `course:read` | → `CohortSessionListDto` |
| POST | `/orgs/{orgId}/courses/cohorts/{cohortId}/enrollments` | `course:manage` | `EnrollLearnerDto` → `EnrollmentDto` (201) |
| GET | `/orgs/{orgId}/courses/cohorts/{cohortId}/enrollments` | `course:read` | → `EnrollmentListDto` |
| POST | `/orgs/{orgId}/courses/cohorts/{cohortId}/enrollments/{enrollmentId}/withdraw` | `course:manage` | → `EnrollmentDto` |
| POST | `/orgs/{orgId}/courses/cohorts/{cohortId}/completions/finalize` | `course:manage` | → `FinalizeCompletionsResultDto` |
| GET | `/orgs/{orgId}/courses/cohorts/{cohortId}/completions` | `course:read` | → `CohortCompletionListDto` |
| POST | `/orgs/{orgId}/courses/cohorts/{cohortId}/completions/{completionId}/certificate` | `course:manage` | → `IssueCompletionCertificateResultDto` (201) |
