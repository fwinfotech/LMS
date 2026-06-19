# Tasks: Instructor Gradebook & Cohort Dashboard

**Feature ID:** `046-instructor-gradebook` · plan: `specs/046-instructor-gradebook/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This slice is a **read-side composition**:
> no new Prisma models — every figure is composed from existing tables on the read replica, and the only
> write is the append-only export `AuditRecord`.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/gradebook` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `gradebook.tokens.ts` (`GRADEBOOK_READ_PORT`,
  reuse `AUDIT_RECORD`/`CLOCK` from `common/tokens`); add `GRADEBOOK_STALLED_DAYS` (default `14`,
  clamped `[1,365]`) to the api config/env schema. [GRADEBOOK]

## Phase 2 — Schema & data model
- [ ] T010 [schema] No new Prisma model or migration (read-only composition; the `audit_record` table +
  append-only trigger already exist). Document in `gradebook.tokens.ts`/module README the existing tables
  read (`course`, `enrollment`, `accounts`, `user_profile`, `lesson`, `lesson_completion`, `assessment`,
  `question`, `submission`); confirm no change to the test-harness TRUNCATE list (audit table already
  listed). [GRADEBOOK]
- [ ] T011 [test] Invariant test scaffold `apps/api/src/modules/gradebook/gradebook.invariant.test.ts`
  asserting reads are tenant-scoped (cross-tenant course id yields no rows) and the export writes exactly
  one append-only `gradebook.exported` `AuditRecord` (never deleted). [GRADEBOOK]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] `apps/api/src/modules/gradebook/domain/overall.ts` — pure
  `overall(gradedPairs: {score,max}[], provisional: boolean) -> OverallGrade` value object
  (`earned`=SUM(score), `outOf`=SUM(max_score), `percentage`=`outOf===0?0:round(earned/outOf*100)`,
  `provisional` passed through). [GRADEBOOK]
- [ ] T021 [test] `apps/api/src/modules/gradebook/domain/overall.test.ts` — unit: empty → 0/0/0,
  graded-only sums, `outOf===0` guard, rounding, provisional pass-through. [GRADEBOOK]
- [ ] T022 [domain] [P] `apps/api/src/modules/gradebook/domain/progress.ts` — pure
  `percentage(completed, total)` (`total<=0?0:min(100,round(completed/total*100))`, byte-for-byte
  identical to 016's `progress/domain/progress.ts`) + `bucketOf(percentage)` (`0`/`1-25`/`26-50`/`51-75`/
  `76-99`/`100`) used by the cohort distribution. [GRADEBOOK]
- [ ] T023 [test] [P] `apps/api/src/modules/gradebook/domain/progress.test.ts` — unit: clamp/round/
  zero-total of `percentage`; every boundary of `bucketOf` (0, 1, 25, 26, 75, 76, 99, 100). [GRADEBOOK]
- [ ] T024 [domain] [P] `apps/api/src/modules/gradebook/domain/read-models.ts` — typed read-model shapes
  (`RosterEntry`, `GradebookCell`, `GradebookGrid`/`GradebookRow`, `CohortSummary`, `LearnerDrilldown`,
  `GradebookExport` column spec); `GradebookReadPort` interface (`roster`/`grid`/`cohort`/
  `learnerDrilldown` + course-resolution `resolveCourse`); typed errors `GradebookForbiddenError` (403)
  and `LearnerNotInCourseError` (404). [GRADEBOOK]
- [ ] T025 [test] [P] `apps/api/src/modules/gradebook/domain/read-models.test.ts` — unit: typed-error
  shapes (status code + machine-readable code) and read-model type guards. [GRADEBOOK]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `apps/api/src/modules/gradebook/application/gradebook.service.ts` — `GradebookService`
  with `roster(actor,courseId,opts)`, `grid(...)`, `cohort(...)`, `learnerDrilldown(...,learnerId)`,
  `exportCsv(...)`. Each FIRST asserts role (`atLeast(role,'instructor')` → else `GradebookForbiddenError`
  403) and resolves the course + asserts ownership (instructor `owner_id===accountId`; org-admin+ skips;
  non-owned/foreign/soft-deleted → 403) via the `GradebookReadPort` before any data read (Art. V, D3);
  `learnerDrilldown` additionally maps learner-not-enrolled → `LearnerNotInCourseError` (404). [GRADEBOOK]
- [ ] T031 [test] `apps/api/src/modules/gradebook/application/gradebook.service.test.ts` — unit with a
  faked `GradebookReadPort`/`AuditRecordPort`/`CLOCK`: learner refused (403), non-owner instructor refused
  (403), org-admin allowed, learner-not-in-course → 404, `includeWithdrawn` flag threaded, deterministic
  clock. [GRADEBOOK]
- [ ] T032 [app] `exportCsv` composes the same in-scope grid query, serializes via the reused pure
  `toCsv` (`analytics/domain/csv.ts`) with columns `learnerId,name,email,status,progressPercentage,
  <per published assessment title>,overallEarned,overallOutOf,overallPercentage,provisional`, then writes
  the append-only `gradebook.exported` `AuditRecord` (`{courseId,rowCount,includeWithdrawn}`) via
  `AuditRecordPort` using `CLOCK`; name+email only (Art. VI, D10). [GRADEBOOK]
- [ ] T033 [test] `apps/api/src/modules/gradebook/application/gradebook-export.service.test.ts` — unit:
  CSV header + row count match the grid rows, withdrawn excluded by default, audit record written once
  with exporter/course/time and no PII beyond name+email. [GRADEBOOK]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `apps/api/src/modules/gradebook/infrastructure/gradebook-read.repository.ts` —
  `PrismaGradebookReadRepository implements GradebookReadPort` over `getClient('replica')`
  (`@repo/database`, falls back to primary). `resolveCourse` (tenant+id+`deleted_at IS NULL`, returns
  `owner_id`); `roster` (active-by-default `enrollment` × identity × per-learner progress + completion
  signal); `grid` (published `assessment`×`question` columns `maxPoints=SUM(points)`, learner × latest-
  attempt submission cells via `MAX(attempt_number)`, overall). All scope inputs (tenant/owner/course/
  learner/window) are **bound parameters** with `$queryRawUnsafe`, never interpolated (FR-012); `bigint`
  counts cast to `Number`. [GRADEBOOK]
- [ ] T041 [test] `apps/api/src/modules/gradebook/gradebook.integration.test.ts` (part 1, against local
  Postgres) — roster rows/status/progress correct; grid one-row-per-learner one-col-per-published-
  assessment; cells not_attempted/submitted/graded incl. latest-attempt selection; cross-tenant returns
  no rows. [GRADEBOOK]
- [ ] T042 [infra] [P] `cohort` and `learnerDrilldown` reads in the same repository — `cohort`
  (enrolled/completed/averageProgress/distribution buckets, `notStarted`=zero-progress active,
  `stalled`=active not-completed with `MAX(lesson_completion.completed_at)` older than the bound
  `($n || ' days')::interval` window); `learnerDrilldown` (progress %, completed-vs-total published
  lessons, `completedLessonIds`, per-assessment cells, overall) — active-only cohort signals (D8/D9). [GRADEBOOK]
- [ ] T043 [test] [P] `gradebook.integration.test.ts` (part 2) — cohort distribution + average +
  not-started + stalled (with `GRADEBOOK_STALLED_DAYS`); drill-down lessons/completed/assessments;
  completed count matches the platform completion signal (SC-007). [GRADEBOOK]
- [ ] T044 [infra] [P] `apps/api/src/modules/gradebook/infrastructure/gradebook-export.adapter.ts` —
  glue producing the export rows from the grid read-model (no second SQL shape) so CSV rows match the grid
  for the same course/scope/withdrawn-filter (SC-006). [GRADEBOOK]
- [ ] T045 [test] [P] `gradebook.integration.test.ts` (part 3) — export CSV rows byte-match the grid for
  the same course/scope; withdrawn excluded by default; audited `gradebook.exported` record present. [GRADEBOOK]

## Phase 6 — Presentation
- [ ] T050 [api] `apps/api/src/modules/gradebook/presentation/gradebook.controller.ts` — thin
  `GradebookController` under `@UseGuards(JwtAuthGuard)`, `@ApiTags('gradebook')`, `@CurrentUser()
  user: Principal`. Routes: `GET /v1/gradebook/courses/:courseId/roster`, `/grid`,
  `/learners/:learnerId`, `/cohort`, `/export.csv`; `includeWithdrawn` boolean query (default false)
  parsed/validated at the boundary; `export.csv` sets `Content-Type: text/csv; charset=utf-8`. Delegates
  to `GradebookService` (authz in the service). OpenAPI 3.1; regenerate `@repo/api-client`. [GRADEBOOK]
- [ ] T051 [test] `apps/api/src/modules/gradebook/gradebook.contract.test.ts` — contract/e2e: 200 shapes
  per `contracts/routes.md`, `403` learner/non-owner/cross-tenant, `404` learner-not-in-course,
  `Content-Type` on export, OpenAPI emit + generated-client compatibility. [GRADEBOOK]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `apps/api/src/modules/gradebook/gradebook.module.ts` — `GradebookModule` imports
  `AuthModule` (Policy/role), `AnalyticsModule`/csv helper, `DatabaseModule`, `CommonModule` (`AUDIT_RECORD`,
  `CLOCK`), `ProgressModule` (completion signal `ProgressService.computeFor` per D6); provides
  `GradebookService` + binds `GRADEBOOK_READ_PORT` → `PrismaGradebookReadRepository`; register in the api
  root module. [GRADEBOOK]

## Phase 8 — Frontend (apps/web instructor cockpit)
- [ ] T070 [ui] `apps/web/src/lib/api-hooks.ts` — TanStack Query hooks
  (`useGradebookRoster`, `useGradebookGrid`, `useCohortSummary`, `useLearnerDrilldown`, export trigger)
  over the generated `@repo/api-client`; query keys include `courseId` + `includeWithdrawn`. [GRADEBOOK]
- [ ] T071 [test] `apps/web/src/lib/api-hooks.test.ts` — hooks call the right client methods, thread
  `includeWithdrawn`, and surface 403/404 errors. [GRADEBOOK]
- [ ] T072 [ui] [P] `apps/web/src/features/gradebook.tsx` — instructor cockpit at
  `/teach/courses/:courseId` (roster table, gradebook grid with color-coded cell statuses + provisional-
  marked overall column, cohort cards completed/average/not-started/stalled, learner drill-down panel,
  Export CSV button) using `@repo/ui-web` + `@repo/design-tokens`; WCAG 2.1 AA (semantic table headers,
  keyboard grid nav), light/dark, `prefers-reduced-motion`, localized + INR/locale number formatting
  (Art. XV/XVI/XIX); composes alongside `features/teach.tsx` (041). [GRADEBOOK]
- [ ] T073 [test] [P] `apps/web/src/features/gradebook.test.tsx` — renders roster/grid/cohort/drill-down
  from mocked hooks; withdrawn toggle; export button triggers download; a11y (headers, keyboard nav). [GRADEBOOK]
- [ ] T074 [ui] Register the `/teach/courses/:courseId` route in the `apps/web` React Router v7 route
  tree and link it from the existing teach surface. [GRADEBOOK]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 TENANT-ISOLATION (Art. IV): every query filters `tenant_id = $1`; a cross-tenant course id
  yields `403` and 0 rows — no roster row, cell, figure, or export crosses organizations (FR-007, SC-004).
- [ ] INV-2 OWNER-SCOPING (Art. V): course-targeted reads resolve the course and assert
  `course.owner_id = actor.accountId` for instructors (admins+ skip); a non-owned/foreign/soft-deleted
  course yields `403` `GradebookForbiddenError`, not data (FR-006, SC-003/SC-005).
- [ ] INV-3 ROLE-GATING (Art. V): every view requires `atLeast(role,'instructor')`; a learner is refused
  with `403` (FR-006, SC-005).
- [ ] INV-4 INJECTION-SAFE (FR-012): tenant, owner, course, learner, and the inactivity window are always
  bound `$n` parameters — never interpolated — even with `$queryRawUnsafe`.
- [ ] INV-5 READ-ONLY/OFF-PATH (Art. IX/VII): all reads run on `getClient('replica')`; no write except the
  append-only export `AuditRecord`; the transactional path is never touched (FR-008, SC-008).
- [ ] INV-6 NO-RE-DERIVED-AUTHORITY (FR-003/FR-010): grades read from `submission` (never recomputed); the
  completed set reads the single completion signal (never re-derived) so the dashboard matches it (SC-007).
- [ ] INV-7 CURRENT-SHAPE (FR-011): columns are the course's currently published assessments and progress
  uses currently published lessons; a removed assessment/lesson drops out on the next read.
- [ ] INV-8 DEFAULT-ACTIVE (FR-013): roster/gradebook/export default to `status='active'`; withdrawn rows
  appear only on `includeWithdrawn=true` and carry `status='withdrawn'`; cohort signals consider only
  active enrollments.
- [ ] INV-9 MINIMIZED-PII (Art. VI/FR-015): only `display_name` + `email` leave the boundary; no
  phone/address/other profile field is read or exported; the export is audited, not consent-blocked.
