# Tasks: Enrollments & Access

**Feature ID:** `015-enrollments-access` · plan: `specs/015-enrollments-access/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Scaffold `apps/api/src/modules/enrollments` with `domain/`, `application/`,
  `infrastructure/`, `presentation/`; add `enrollments.module.ts` (imports `AuthModule` for
  `ENTITLEMENT` + `PolicyService` + `JwtAuthGuard`) and `enrollments.tokens.ts`
  (`ENROLLMENT_REPOSITORY`, `COURSE_LOOKUP`).

## Phase 2 — Schema & data model
- [x] T010 [schema] [ENR] Prisma model `Enrollment` (`tenantId`, `courseId`, `learnerId`,
  `status` default `active`, `enrolledAt`, `withdrawnAt?`) with `@@unique([tenantId, courseId, learnerId])`,
  `@@index([tenantId, learnerId])`, `@@index([tenantId, courseId])`, `@@map("enrollment")`; update the
  test-harness TRUNCATE list.
- [x] T011 [test] Integration coverage that the unique `(tenant, course, learner)` constraint yields
  exactly one row under repeated enroll (`enrollments.integration.test.ts`,
  `enrollment.invariant.test.ts`).

## Phase 3 — Domain (pure)
- [x] T020 [domain] [ENR] `Enrollment` aggregate (`enroll` factory emits `LearnerEnrolled`; `reactivate`
  re-activates a withdrawn enrollment and re-emits `LearnerEnrolled`, no-op if already active; `withdraw`
  emits `LearnerWithdrawn`, no-op if already withdrawn; `snapshot`/`rehydrate`); `ports.ts`
  (`EnrollmentRepository`, `CourseLookupPort`); error taxonomy `CourseNotEnrollableError` (404),
  `EntitlementDeniedError` (403), `EnrollmentNotFoundError` (404), `EnrollForbiddenError` (403).
- [x] T021 [test] Domain transitions covered via the integration + invariant suites (enroll→active,
  idempotent re-enroll, withdraw→inactive, reactivate-same-id).

## Phase 4 — Application (use cases)
- [x] T030 [app] [ENR] `EnrollmentsService` (Clock + IdGenerator + AuditRecordPort injected):
  `enroll` (assert self-or-canManageMembers → assert course published-in-tenant → consult
  `EntitlementPort.isAllowed` default-allow → reactivate existing or create new, race-safe create-conflict
  catch returns the winner → audit `enrollment.enrolled`); `withdraw` (assert authority → find → withdraw
  → audit `enrollment.withdrawn`); `listMine` (active-only); `isEnrolled` (the access decision content
  features call). No HTTP/SQL/Redis inside (Art. III).
- [x] T031 [test] Use-case behavior verified in `enrollments.integration.test.ts`: idempotent self-enroll,
  refuse unpublished/unknown course, entitlement-denial path, admin-enroll vs learner-forbidden,
  withdraw→re-enroll reactivates the same id (clock/ids injected as test doubles).

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] [ENR] `prisma-enrollment.repository.ts`: `PrismaEnrollmentRepository`
  (create/save run in `$transaction` and drain `enrollment.pullEvents()` into the outbox via
  `appendToOutbox` with `aggregateType: 'Enrollment'`; `findByLearnerCourse`/`listByLearner`/`isActive`
  all tenant-scoped); `PrismaCourseLookup.isPublished` (course exists + `lifecycleState: 'published'` +
  `deletedAt: null` in tenant).
- [x] T041 [test] Integration against local Postgres (`enrollments.integration.test.ts`): enroll writes
  one row + outbox event; isActive flips false after withdraw; tenant-scoped reads.

## Phase 6 — Presentation
- [x] T050 [api] [ENR] `EnrollmentsController` (`@Controller({ version: '1' })`, `@UseGuards(JwtAuthGuard)`,
  tag `enrollments`): `POST /v1/courses/:courseId/enroll` (`@RateLimit(30,60)`, 200, optional
  `learnerId`), `POST /v1/courses/:courseId/withdraw` (204), `GET /v1/me/enrollments`; `EnrollDto`
  (optional `learnerId`, class-validator); OpenAPI doc → regenerate `@repo/api-client`.
- [x] T051 [test] Route behavior + typed errors exercised via the application/integration suites (403
  forbidden, 403 entitlement-denied, 404 course-not-enrollable / enrollment-not-found).

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Register `EnrollmentsModule`; bind `ENROLLMENT_REPOSITORY` + `COURSE_LOOKUP`; wire
  `ENTITLEMENT` (008 `DefaultEntitlementAdapter`, later filled by 029 via `onModuleInit`); export
  `EnrollmentsService` so content/progress features (012/016) gate access via `isEnrolled(...)`.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 ONE TENANT: an enrollment is scoped to exactly one organization and is invisible elsewhere —
  an enrollment created under tenant A returns `isEnrolled(A, learner, course) === true` and
  `isEnrolled(B, learner, course) === false` (`enrollment.invariant.test.ts`).
- [x] INV-2 IDEMPOTENT: repeated enrollment of the same learner-course produces exactly one row
  (enroll x3 → `count === 1`), backed by the `@@unique([tenantId, courseId, learnerId])` constraint
  (`enrollment.invariant.test.ts`).
