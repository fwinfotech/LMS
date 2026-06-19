# Tasks: Lessons & Content

**Feature ID:** `012-lessons-content` · plan: `specs/012-lessons-content/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Capability: **LSN**.
> Reflects what was actually built (`apps/api/src/modules/lessons`, merged `d25732a`).

## Phase 1 — Setup
- [x] T001 [setup] Scaffold `modules/lessons` clean-layer folders (domain / application / infrastructure
  / presentation) + `lessons.tokens.ts` (LESSON_REPOSITORY, MEDIA_AVAILABILITY, COMPLETION_PORT).

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma `Lesson` (tenant/course/section FK, position, durationMinutes, published,
  releaseAt, prerequisiteIds JSON, soft-delete) + `ContentBlock` (kind/text/assetKey/url/position, FK to
  Lesson `onDelete: Cascade`); `Lesson.section` FK `onDelete: Cascade`; indexes
  `[tenantId,courseId]`, `[sectionId,position]`, `[lessonId,position]`; migration; TRUNCATE list updated.
- [x] T011 [test] Integration: lessons created in contiguous order; section cascade-deletes its lessons (FR-016).

## Phase 3 — Domain (pure)
- [x] T020 [domain] `Duration` VO (`assertDuration`, non-negative integer minutes) + content-block
  validation by kind (text/embed inline; video/file reference only — bytes never enter the flow, FR-004/006).
- [x] T021 [test] Unit: Duration accepts null/non-negative integers, rejects junk; block validation per kind.
- [x] T022 [domain] `Lesson` aggregate (Art. II): create/editMeta/setBlocks (draft-only)/setRelease/
  setPrerequisites (self-reference rejected, deduped)/publish (≥1 block + no unavailable asset, idempotent)/
  unpublish/referencedAssets; typed errors (LessonNotPublishable 409, CannotEditPublishedLesson 409,
  PrerequisiteCycle 422, NotCourseOwner 403, LessonNotFound 404).
- [x] T023 [test] Unit: refuses publish with no content; refuses + names unavailable asset; publishes with
  content+available assets and is idempotent; restructure only while draft; rejects self-prerequisite.
- [x] T024 [domain] Ports: `LessonRepository`, `MediaAvailabilityPort`, `CompletionPort`.

## Phase 4 — Application (use cases)
- [x] T030 [app] `LessonsService`: createLesson, updateLesson, removeLesson, reorderLessons
  (section-membership + uniqueness + exact-set validation, no cross-course reorder), setBlocks (id reuse),
  setRelease, setPrerequisites (same-course membership + pure-DFS cycle check), publishLesson (resolves
  asset availability via port), unpublishLesson, getCurriculum, getLearnerCurriculum
  (published+released+unlocked; content withheld + reason otherwise; dangling prereqs ignored). Clock + IdGenerator injected.
- [x] T031 [test] Integration: reorder rejects a foreign section + duplicate ids; setPrerequisites rejects
  a non-course lesson id; learner curriculum hides unpublished/not-released/locked content; prereq locks
  until completion; dangling prereq does not lock; cross-owner reorder refused.

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `PrismaLessonsRepository` (tenant-filtered, soft-delete, transactional `setPositions`,
  block replace); default `MediaAvailabilityPort` (all available) + `CompletionPort` (none); `CourseReader`
  for the learner-side course/section read.
- [x] T041 [test] Integration: repo ordered create + reorder + tenant-scope filtering against local Postgres.
- [x] T042 [infra] `lesson-content-check` registered into 011's `CourseContentRegistry` so course publish
  requires a published lesson per section.
- [x] T043 [test] Integration: course publish rule extended — every section needs a published lesson.

## Phase 6 — Presentation
- [x] T050 [api] `LessonsController` (`/v1/courses/...`) behind `JwtAuthGuard`; validated DTOs
  (CreateLesson, UpdateLesson, ReorderLessons, SetBlocks, SetRelease, SetPrerequisites); OpenAPI tag
  `lessons`; release accepted as ISO and stored as UTC instant.
- [x] T051 [test] Integration/contract: routes enforce 403/409/422 and learner-vs-instructor curriculum shape.

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `LessonsModule` registration; bind MEDIA_AVAILABILITY/COMPLETION_PORT to defaults
  (later rewired to 013's `MediaAvailabilityAdapter` and 016's `CompletionAdapter`); register into the app.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 NO PUBLISH WITHOUT CONTENT: an empty lesson cannot be published and stays unpublished.
- [x] INV-2 NO PUBLISH WITH UNAVAILABLE ASSET: a lesson referencing an undeliverable asset cannot publish.
- [x] INV-3 ISOLATION: lessons are invisible/uneditable across organizations and to non-owner instructors (Art. IV/V).

## Run-3 note (2026-06-19)
- [x] Learner curriculum (GET /courses/:id/learn) consumed by the web course player outline (specs/030):
  per-lesson availability (available/not_released/locked) + mark-complete. Backend was already complete.
