# Tasks: Learning Paths & Programs

**Feature ID:** `051-learning-paths-programs` · plan: `specs/051-learning-paths-programs/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/programs` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `programs.tokens.ts` (DI tokens `PROGRAM_REPOSITORY`,
  `PROGRAM_ENROLLMENT_REPOSITORY`, `PROGRAM_CREDENTIAL_REPOSITORY`, `COURSE_LOOKUP`,
  `COURSE_COMPLETION`, `ENROLLMENT_GRANT`). [PATHS]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `Program`, `ProgramMember`, `ProgramPrerequisite`,
  `ProgramCompetency`, `ProgramCompetencyCourse`, `ProgramEnrollment`, `ProgramCredential` to
  `packages/database/prisma/schema.prisma` exactly per data-model.md (uuid(7) PKs, `@map` snake_case,
  `program_member @@unique(tenant_id, program_id, course_id)` + `@@unique(tenant_id, program_id,
  position)` + `@@index(tenant_id, course_id)`, `program_enrollment @@unique(tenant_id, program_id,
  learner_id)`, `program_credential serial @unique` + `@@unique(tenant_id, program_id, learner_id)`,
  `deletedAt` soft-delete on `Program` only); create the migration; add all seven tables to the
  test-harness TRUNCATE list. [PATHS]
- [ ] T011 [test] Schema/invariant test `program.invariant.test.ts`: the credential `(tenant_id,
  program_id, learner_id)` unique blocks a second active credential, the enrollment `(tenant_id,
  program_id, learner_id)` unique blocks a duplicate enrollment, `program_member (tenant_id,
  program_id, position)` rejects a duplicate position, and a cross-tenant read of every table returns
  0 rows. [PATHS]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `Program` aggregate + `ProgramMember`/`ProgramPrerequisite`/`ProgramCompetency`
  value types in `apps/api/src/modules/programs/domain/program.ts`: draft→published transition with the
  required-content rule (title + ≥1 member), gap-free/duplicate-free `position` assignment, `required`
  default true. [PATHS]
- [ ] T021 [test] Unit `apps/api/src/modules/programs/domain/program.spec.ts`: publish refused without
  title or members; member positions assigned gap-free; duplicate course rejected. [PATHS]
- [ ] T022 [domain] [P] Value objects in `apps/api/src/modules/programs/domain/value-objects.ts`:
  `programPercentage(doneRequired, totalRequired)` (`totalRequired<=0?0:min(100,round(done/total*100))`),
  `isUnlocked(memberPrereqs, completedCourseIds)`, `isProgramComplete(requiredCourseIds,
  completedCourseIds)`, `assertNoCycle(edges)` (DFS back-edge → `PrerequisiteCycleError`; non-member
  endpoint → `NonMemberPrerequisiteError`). [PATHS]
- [ ] T023 [test] [P] Unit `apps/api/src/modules/programs/domain/value-objects.spec.ts`: percentage
  clamp/round/zero-total (never > 100 after a required course is removed); `isUnlocked` true for a
  no-prereq member; `isProgramComplete` over the required set; `assertNoCycle` throws on a back-edge and
  on a non-member endpoint. [PATHS]
- [ ] T024 [domain] [P] Ports + typed errors in `apps/api/src/modules/programs/domain/ports.ts` and
  `errors.ts`: `ProgramRepositoryPort`, `ProgramEnrollmentRepositoryPort`,
  `ProgramCredentialRepositoryPort`, `CourseLookupPort` (`isPublished`/`sameTenant`),
  `CourseCompletionPort` (`completedCourseIds`), `EnrollmentGrantPort` (`grant`); errors
  `ProgramNotFoundError` (404), `ProgramForbiddenError`/`ForbiddenError` (403), `MemberNotEligibleError`
  (409), `ProgramNotDraftError` (409), `ProgramNotPublishableError` (409), `ProgramNotEnrollableError`
  (403), `ProgramNotCompletedError` (403), `PrerequisiteCycleError` (409),
  `NonMemberPrerequisiteError` (422). [PATHS]
- [ ] T025 [test] [P] Unit `apps/api/src/modules/programs/domain/errors.spec.ts`: each error carries its
  machine-readable code and HTTP status. [PATHS]
- [ ] T026 [domain] [P] `ProgramProgress` read model + `nextCourseId` resolver (lowest-`position`
  unlocked-but-incomplete member) and `earnedCompetencyIds` derivation in
  `apps/api/src/modules/programs/domain/program-progress.ts`. [PATHS]
- [ ] T027 [test] [P] Unit `apps/api/src/modules/programs/domain/program-progress.spec.ts`:
  `nextCourseId` picks the lowest-position unlocked incomplete member; earned competencies derive from
  completed mapped courses; optional members excluded from the required count. [PATHS]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `ProgramsService` authoring use cases in
  `apps/api/src/modules/programs/application/programs.service.ts`: `create`, `update`, `setMembers`
  (author policy → `CourseLookupPort.isPublished`+`sameTenant` per member → `MemberNotEligibleError`;
  draft-only → `ProgramNotDraftError`), `setPrerequisites` (`assertNoCycle` + membership check),
  `setCompetencies` (mapped course must be a member); `Clock`+`IdGenerator` injected; no HTTP/SQL. [PATHS]
- [ ] T031 [test] Unit `apps/api/src/modules/programs/application/programs.authoring.spec.ts` with
  in-memory ports: foreign/unpublished member refused; editing a published program's membership refused;
  cycle and non-member prerequisite refused; competency map rejects a non-member course. [PATHS]
- [ ] T032 [app] `ProgramsService.publish`/`unpublish` in the same service: publish enforces the
  required-content rule (`ProgramNotPublishableError` naming unmet requirements), writes the
  `program.published` audit record and appends `ProgramPublished` to the outbox in one unit of work,
  idempotent re-publish is a no-op with no second event; unpublish returns to draft, idempotent. [PATHS]
- [ ] T033 [test] Unit `apps/api/src/modules/programs/application/programs.publish.spec.ts`: publish
  refused on empty/un-titled program; first publish emits exactly one `ProgramPublished` + one audit
  record; second publish emits nothing. [PATHS]
- [ ] T034 [app] `ProgramsService.enroll` + `getProgress` + `getMyCredentials`: idempotent program
  enrollment (read-before-create, catch-and-return-winner on the unique), then **lazy** grant of every
  currently-unlocked member via `EnrollmentGrantPort` (`isUnlocked` over the 034 latch set — a gated
  member is never granted); `getProgress` composes `ProgramProgress` from `CourseCompletionPort` over the
  current required member set (own-only → `ProgramForbiddenError`). [PATHS]
- [ ] T035 [test] Unit `apps/api/src/modules/programs/application/programs.enroll.spec.ts`: re-enroll
  yields one active enrollment; only no-prereq members granted at enroll; a still-gated member is never
  passed to the grant port; progress never exceeds 100 and tracks the current required set; non-enrolled
  progress read refused. [PATHS]
- [ ] T036 [app] `ProgramsService.evaluateCompletion(tenantId, learnerId, courseId)` (driven by the
  `CourseCompleted` consumer): recompute the learner's standing, grant newly-unlocked members via
  `EnrollmentGrantPort`, and once `isProgramComplete` over the required set issue exactly one
  `ProgramCredential` (read-before-create + catch-and-return-winner) with a 24-hex `serial`
  (`randomBytes(12)`), write the `program-credential.issued` audit record, and append `ProgramCompleted`
  to the outbox in one unit of work; no-op if a credential already exists (latch, INV-6). [PATHS]
- [ ] T037 [test] Unit `apps/api/src/modules/programs/application/programs.complete.spec.ts`: no
  credential while a required member is incomplete (`ProgramNotCompletedError` path); completing the last
  required member issues exactly one credential + one `ProgramCompleted`; re-evaluation returns the same
  credential and emits nothing; an existing credential makes evaluate a no-op even after member-set
  changes. [PATHS]
- [ ] T038 [app] [P] `VerifyCredentialService.verifyBySerial(serial)` returning `{ valid:false }` for an
  unknown serial and `{ valid:true, programId, issuedAt }` for a known one (non-enumerable), in
  `apps/api/src/modules/programs/application/verify-credential.service.ts`. [PATHS]
- [ ] T039 [test] [P] Unit `apps/api/src/modules/programs/application/verify-credential.spec.ts`: unknown
  serial → `{ valid:false }` only; known serial → minimal non-PII payload. [PATHS]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaProgramRepository` in
  `apps/api/src/modules/programs/infrastructure/prisma-program.repository.ts`: tenant-scoped CRUD for the
  program + members + prerequisites + competencies; the publish write wraps the lifecycle update +
  `appendToOutbox('ProgramPublished')` in one `$transaction`; all reads carry `tenantId`. [PATHS]
- [ ] T041 [test] Integration `apps/api/src/modules/programs/infrastructure/prisma-program.integration.test.ts`
  against local Postgres: member set persisted gap-free; publish persists state + appends exactly one
  `ProgramPublished`; cross-tenant read returns nothing. [PATHS]
- [ ] T042 [infra] [P] `PrismaProgramEnrollmentRepository` (`findByLearnerProgram`, `create` swallowing
  P2002 → return winner) and `PrismaProgramCredentialRepository` (`findByLearnerProgram`, `findBySerial`
  unscoped, `create` in a `$transaction` with `appendToOutbox('ProgramCompleted')`, swallow P2002 →
  return winner) in `apps/api/src/modules/programs/infrastructure/`. [PATHS]
- [ ] T043 [test] [P] Integration
  `apps/api/src/modules/programs/infrastructure/prisma-enrollment-credential.integration.test.ts`:
  idempotent enrollment create under contention yields one row; credential insert emits one
  `ProgramCompleted` on first insert only; `findBySerial` resolves across the public path. [PATHS]
- [ ] T044 [infra] [P] `CourseLookupAdapter` (`isPublished`/`sameTenant` over 011 courses),
  `CourseCompletionAdapter` (`completedCourseIds(tenantId, learnerId)` over 034's `CourseCompletion`
  latch), and `EnrollmentGrantAdapter` (wraps `EnrollmentsService.enroll` so every grant flows through
  015) in `apps/api/src/modules/programs/infrastructure/`. [PATHS]
- [ ] T045 [test] [P] Integration
  `apps/api/src/modules/programs/infrastructure/adapters.integration.test.ts`: a draft/foreign course is
  reported ineligible; the completion adapter returns the real latch set; the grant adapter routes a
  member grant through 015 (and never grants a still-gated course). [PATHS]
- [ ] T046 [infra] `CourseCompletedProgramConsumer` in `apps/worker/src/consumers/`: subscribes to the
  034 `CourseCompleted` event, finds each program whose member set contains the completed course via the
  `program_member (tenant_id, course_id)` index, and calls `ProgramsService.evaluateCompletion` per
  affected `(program, learner)`; effectively-once via `runOnce`; single owner (does not replace the
  certificate/gamification fan-out). [PATHS]
- [ ] T047 [test] Integration `apps/worker/src/consumers/course-completed-program.integration.test.ts`:
  a `CourseCompleted` unlocks + grants a dependent member and, when it completes the required set, issues
  exactly one credential; redelivery is a no-op (`runOnce`); a program not containing the course is
  untouched. [PATHS]

## Phase 6 — Presentation
- [ ] T050 [api] `ProgramsController` (authoring + learner) under `JwtAuthGuard` in
  `apps/api/src/modules/programs/presentation/programs.controller.ts`: `POST /v1/programs`,
  `PATCH /v1/programs/:id`, `PUT /v1/programs/:id/members`, `PUT /v1/programs/:id/prerequisites`,
  `PUT /v1/programs/:id/competencies`, `POST /v1/programs/:id/publish`, `POST /v1/programs/:id/unpublish`,
  `POST /v1/programs/:id/enroll`, `GET /v1/programs/:id/progress`, `GET /v1/me/program-credentials`;
  validated DTOs (`whitelist`, `forbidNonWhitelisted`); authoring routes consult
  `PolicyService.canManageResource`; `Idempotency-Key` on the non-idempotent POSTs; OpenAPI tag
  `programs`. [PATHS]
- [ ] T051 [test] Integration/contract `apps/api/src/modules/programs/presentation/programs.e2e.test.ts`:
  full authoring→publish→enroll→progress→credentials flow drives the service; unauthorized authoring →
  403; not-enrolled progress → 403; validation → 422; routes appear in the shared OpenAPI emit. [PATHS]
- [ ] T052 [api] [P] Public `ProgramCredentialVerifyController` (no guard, `@RateLimit(30, 60)`) in
  `apps/api/src/modules/programs/presentation/program-credential-verify.controller.ts`:
  `GET /v1/program-credentials/verify?serial=` returning the minimal non-enumerable payload; OpenAPI
  tag `programs`. [PATHS]
- [ ] T053 [test] [P] Integration
  `apps/api/src/modules/programs/presentation/credential-verify.e2e.test.ts`: known serial →
  `{ valid:true, programId, issuedAt }`; unknown serial → `{ valid:false }` only; over-limit → 429. [PATHS]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `ProgramsModule` in `apps/api/src/modules/programs/programs.module.ts`: imports
  `AuthModule`, `CoursesModule`, `EnrollmentsModule`, the 034 completion module, and the jobs/outbox
  module; provides `ProgramsService` + `VerifyCredentialService`; binds `PROGRAM_REPOSITORY`,
  `PROGRAM_ENROLLMENT_REPOSITORY`, `PROGRAM_CREDENTIAL_REPOSITORY`, `COURSE_LOOKUP`, `COURSE_COMPLETION`,
  `ENROLLMENT_GRANT` to their adapters; registers both controllers; exports `ProgramsService` for the
  worker consumer. Register the module in the app root and wire the worker consumer (T046) into the
  worker bootstrap. [PATHS]

## Phase 8 — Frontend
- [ ] _None in this slice._ `GET /v1/programs/:id/progress` and `GET /v1/me/program-credentials` are
  consumed by the learner program-track surface and the author program-builder added in a later slice,
  over `@repo/api-client` (regenerate the client from the updated OpenAPI emit as part of T050/T052).

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 NO-CREDENTIAL-BEFORE-COMPLETION: issuance throws `ProgramNotCompletedError` unless every
  required member is in the learner's 034 latch set (`isProgramComplete`) — `program.invariant.test.ts`
  (SC-006).
- [ ] INV-2 SINGLE-ACTIVE-CREDENTIAL: at most one `ProgramCredential` per `(tenant, program, learner)`
  via the DB unique + read-before-create/catch-and-return-winner; re-evaluation returns the same
  credential (SC-006).
- [ ] INV-3 GATED-COURSE-NEVER-UNLOCKED-EARLY: a member with unmet prerequisites is never granted
  per-course access; enroll/recompute grant only `isUnlocked` members, always via 015 (FR-007, SC-002).
- [ ] INV-4 ACYCLIC-MEMBER-ONLY-PREREQS: a prerequisite set with a cycle or a non-member endpoint cannot
  be saved (`assertNoCycle` / membership check) (FR-004, SC-008).
- [ ] INV-5 SINGLE-ACTIVE-ENROLLMENT: at most one active `ProgramEnrollment` per `(tenant, program,
  learner)` via the DB unique + idempotent enroll (SC-005).
- [ ] INV-6 CREDENTIAL-LATCHES: once issued a `ProgramCredential` is never invalidated, revoked, or
  re-evaluated by later member-set/publication changes; `evaluateCompletion` is a no-op once a credential
  exists (FR-018).
- [ ] INV-7 IN-FLIGHT-PROGRESS-TRACKS-CURRENT-SET: for learners without a credential, `ProgramProgress`
  is computed against the current required member set and never exceeds 100 (FR-010/018).
- [ ] INV-8 PUBLISHED-SAME-TENANT-MEMBERS-ONLY: a course is accepted as a member only if it exists, is
  published, and is same-tenant; a draft program stays gap-free/duplicate-free in `position`
  (FR-001/002).
- [ ] INV-9 TENANT-ISOLATION: every program/member/prereq/competency/enrollment/credential query except
  the public `findBySerial` carries `tenantId`; no cross-tenant read/write path (Art. IV, SC-007).
