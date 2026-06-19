# Tasks: Courses Management

**Feature ID:** `011-courses-management` · plan: `specs/011-courses-management/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Build in layer
> order. Capability: CRS. Reflects what was actually shipped (merged `383e988`).

## Phase 1 — Setup
- [x] T001 [setup] Add the `courses` capability module skeleton under `apps/api/src/modules/courses`
  (domain / application / infrastructure / presentation), DI token `COURSE_REPOSITORY`, wire into the
  API module graph.

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma `Course` model (tenant_id, owner_id, slug, title, description, metadata
  jsonb, lifecycle_state, published_at, **version**, soft-delete) + `CurriculumSection` (tenant_id,
  course_id, position, title); indexes `@@unique([tenantId, slug])`, `(tenantId, ownerId)`,
  `(tenantId, lifecycleState)`, `(courseId)`; migration; update the test-harness TRUNCATE/reset list.
- [x] T011 [test] Schema/invariant: tenant-unique slug holds and cross-tenant rows are isolated
  (covered in integration + invariant suites).

## Phase 3 — Domain (pure)
- [x] T020 [domain] `Course` aggregate (`create`/`rehydrate`/`editMetadata`/`changeSlug`/`setSections`/
  `publish`/`unpublish`/`snapshot`) with draft↔published state machine, draft-only structure+slug, and
  the publish required-content invariant; `CourseSlug` VO (slugify + collision-safe normalize);
  `unmetPublishRequirements` policy; typed errors (`CourseNotFoundError`, `NotCourseOwnerError`,
  `SlugTakenError`, `CourseConcurrencyError`, `CourseNotPublishableError`,
  `CannotEditPublishedStructureError`); `CourseRepository` port.
- [x] T021 [test] Domain unit tests (`courses.domain.test.ts`, 8 cases): slugify + fallback; every
  unmet requirement named; created-as-draft emits `CourseCreated`; publish refused while incomplete;
  publish succeeds once + announces exactly once (FR-013); unpublish idempotent; structure/slug
  draft-only; sections reorder by array position.

## Phase 4 — Application (use cases)
- [x] T030 [app] `CoursesService` — `create` (slug-from-title + bounded retry + audit), `update`
  (metadata + draft-only slug change with uniqueness check), `setSections` (course-scoped id reuse),
  `publish` (base rule + `CourseContentRegistry` extra rules, audit, idempotent), `unpublish` (audit,
  idempotent), `get`, `listMine`; `CourseContentRegistry` for 012 inversion; authz via
  `PolicyService.canManageResource` (owner + org-admin override).
- [x] T031 [test] Use-case behavior is exercised through the integration suite with injected Clock +
  IdGenerator (deterministic); registry default = no extra rules.

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaCourseRepository` implementing `CourseRepository`: `create`/`save` write the
  course row + reconcile sections + `appendToOutbox` in one transaction; optimistic-concurrency guard
  (`updateMany where version` → `CourseConcurrencyError` on 0 rows); P2002 → `SlugTakenError`;
  `findById` (tenant + soft-delete filtered, sections included), `existsBySlug`, `listByOwner`
  (paginated, state filter, section count).
- [x] T041 [test] Integration tests (`courses.integration.test.ts`, 7 cases) against local Postgres:
  create with tenant-unique derived slug; publish gated then succeeds with one announcement; edit
  metadata+slug & reorder while draft; list filtered by state; two racing publishes → exactly one
  announcement (FR-013); duplicate section ids never collapse; cross-tenant + non-owner refused.

## Phase 6 — Presentation
- [x] T050 [api] `CoursesController` (`@Controller({ path: 'courses', version: '1' })` under
  `JwtAuthGuard`): `POST /v1/courses`, `GET /v1/courses`, `GET /v1/courses/:id`, `PATCH /v1/courses/:id`,
  `PUT /v1/courses/:id/sections`, `POST /v1/courses/:id/publish`, `POST /v1/courses/:id/unpublish`;
  validated DTOs (`CreateCourseDto`, `UpdateCourseDto`, `SetSectionsDto` with `ArrayMaxSize(50)`,
  `ListCoursesQueryDto`); Swagger annotations; regenerate `@repo/api-client`.
- [x] T051 [test] Contract/e2e boot-verification: publish gate returns 409 with named unmet reqs,
  one-announcement idempotency, learner-create returns 403.

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `CoursesModule` (imports `AuthModule`; exports `CoursesService` +
  `CourseContentRegistry` so 012 can register the per-section-lesson publish rule).
- [x] T070 [frontend] `apps/web` `features/course.tsx` course-builder/owner view over `@repo/api-client`
  (TanStack Query), design tokens, i18n, a11y; surfaces 403/409/422 (publish-blocked lists unmet reqs).

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **No publish without content:** an incomplete course (missing title/description/section)
  stays `draft`, `published_at` stays null, and **no** `CoursePublished` outbox event is emitted
  (`course-publish.invariant.test.ts`).
- [x] INV-2 **Tenant isolation (Art. IV):** a course is invisible across organizations — fetching it
  from another tenant returns not-found.
- [x] INV-3 **Resource-scoped authz (Art. V):** a non-owning instructor in the same org cannot update
  or publish a course (`NotCourseOwnerError`).
- [x] INV-4 **Exactly-one announcement (FR-013/SC-004):** two racing publishes yield exactly one
  `CoursePublished` (loser gets `CourseConcurrencyError`) — optimistic-concurrency version guard.
