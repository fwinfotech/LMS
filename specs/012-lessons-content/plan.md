# Implementation Plan: Lessons & Content

**Feature ID:** `012-lessons-content`
**Inputs:** `speckit-prompts/012-lessons-content/plan.md` · spec: `specs/012-lessons-content/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 for the course-builder lesson
  editor UI (web instructor surface).
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), @nestjs/swagger; `@repo/shared-kernel`
  (AggregateRoot, value-object guards, typed `NotFoundError`/`ForbiddenError`/`InvalidStateTransitionError`/
  `ValidationFailedError`, Clock, IdGenerator); `CoursesService` (011) for owner authorization and section
  membership; a `MediaAvailabilityPort` consumed from feature 013 and a `CompletionPort` from 016.
  Frontend: TanStack Query v5, React Router v7, `@repo/api-client`, `@repo/ui-web`, `@repo/design-tokens`.
- **Storage:** PostgreSQL — models `Lesson` and `ContentBlock` (tenant-scoped; FK to `CurriculumSection`
  from 011 with `onDelete: Cascade`). Lesson carries an integer `position` per section, `published`,
  `releaseAt` (UTC instant), and `prerequisiteIds` (JSON list). Content blocks ordered by `position` and
  fully replaced per lesson. Lesson is soft-deletable (`deletedAt`). Reorder persists contiguous positions
  in one transaction (`setPositions`). No queue/outbox tables added by this feature.
- **Testing:** Vitest — unit (Duration VO, content-block validation by kind, Lesson publish/restructure
  rules), integration (Prisma repo, ordered create + reorder, learner-curriculum gating, section cascade,
  cross-course/cross-owner rejection against local Postgres), invariant (no-publish-without-content,
  no-publish-with-unavailable-asset, cross-org/non-owner invisibility — in `test:invariants:gate`).
- **Target Platform:** api (NestJS `modules/lessons`) + web SPA (course-builder lesson editor).
- **Project Type:** SpecKit "Web application" — backend `apps/api` module + frontend `apps/web`; within
  the 4-app monorepo. This feature touches apps/api (and the web instructor surface); no mobile work.
- **Performance Goals:** curriculum read for a 30-module/300-lesson course p95 < 400ms; reorder write
  acknowledged p95 < 300ms; UI reflects reorder < 2s (SC-002).
- **Constraints:** tenant isolation (IV) on every lesson/block query; resource-scoped instructor-own-course
  authz delegated to `CoursesService` (V); domain-enforced invariants — gap-free ordering,
  no-publish-without-content, no-publish-with-unavailable-asset, draft-only restructure, acyclic
  prerequisites (II); timezone-explicit release as a UTC instant (XV); media bytes never traverse this
  flow — only references (§16); typed errors 403 (not owner) / 409 (invalid publish/restructure) / 422
  (validation); `/v1` (X). No personal data captured here, so no consent gate in scope.
- **Scale/Scope:** courses up to ~30 modules / ~300 lessons; lessons up to ~50 content blocks; authoring
  is low-concurrency per course (single instructor); learner reads are high-volume and cacheable.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Curriculum/ordering/publish invariants live in the `Lesson`
  domain aggregate (II); use cases stay pure — no HTTP/SQL/cache (III); every lesson/block carries
  `tenantId` and is tenant-filtered (IV); owner/admin authz delegated to `CoursesService` in the
  application layer (V); Prisma for CRUD + transactional reorder, soft-delete on Lesson (IX); typed errors
  403/409/422 and `/v1` (X); clean/hexagonal `modules/lessons` with ports for media + completion (XII);
  timezone-explicit UTC release (XV); strict TS (XVII); ValidationPipe at the boundary (XVIII).
- [x] Gate 2 (post-design): re-checked — no deviations. Two prompt `[NEEDS CLARIFICATION]` markers
  resolved (see research.md): prerequisite-satisfied = formal completion via 016; module deletion =
  cascade to lessons with dangling-prereq tolerance.

## Design notes

- **data-model.md:** entities `Lesson`, `ContentBlock`; value objects Duration (non-negative integer
  minutes) and the release instant (UTC, timezone-explicit); invariants — contiguous unique positions
  per section, ≥1 block to publish, no publish while any referenced asset is unavailable, draft-only block
  restructure, acyclic + same-course prerequisites; no domain events emitted by this child aggregate
  (course-published/curriculum signals stay owned by 011's outbox). Prisma models with
  `@@index([tenantId, courseId])`, `@@index([sectionId, position])`, and `@@index([lessonId, position])`;
  migration adds tables only.
- **contracts/:** REST routes under `/v1/courses/...` — create / update / delete / reorder lessons under a
  course+section; set the ordered content blocks of a lesson; set release; set prerequisites; publish /
  unpublish; an instructor curriculum read (everything) and a learner curriculum read
  (published+released+unlocked only). OpenAPI 3.1; typed errors 403 not-owner / 409 publish-precondition
  + draft-only-restructure / 422 validation + cycle; regenerate `@repo/api-client`.
- **application:** `LessonsService` use cases — createLesson, updateLesson, removeLesson, reorderLessons,
  setBlocks, setRelease, setPrerequisites, publishLesson, unpublishLesson, getCurriculum (instructor),
  getLearnerCurriculum (release/sequence-filtered). publishLesson resolves asset availability via the
  `MediaAvailabilityPort`, then the aggregate enforces content-present + asset-availability; reorder
  validates section membership + uniqueness and wraps position updates in one transaction; cycle check is
  a pure DFS over the course's lesson graph; use cases free of HTTP/SQL/cache.
- **infrastructure:** `PrismaLessonsRepository` implementing `LessonRepository` (tenant-filtered reads,
  soft-delete, transactional `setPositions`, block replace); default adapters for `MediaAvailabilityPort`
  (all available until 013) and `CompletionPort` (none until 016); a `CourseReader` for the learner-side
  course/section read; a `lesson-content-check` registered into 011's `CourseContentRegistry` so course
  publish requires a published lesson per section.
- **presentation:** thin `LessonsController` behind `JwtAuthGuard`; DTOs validated by the global
  ValidationPipe (whitelist + forbidNonWhitelisted); ownership enforced by `CoursesService.get` inside
  the service. Mutations are whole-set replaces (PUT, naturally idempotent) or idempotent publish/unpublish.
- **frontend:** apps/web instructor course-builder lesson editor — module/lesson tree with drag-reorder,
  per-lesson content-block composer (text/video/file/embed), publish/unpublish + scheduled-release
  controls, empty-lesson and unavailable-asset publish errors surfaced from typed 409s; built on
  `@repo/ui-web` + `@repo/design-tokens`; server state via TanStack Query over `@repo/api-client`;
  `prefers-reduced-motion` on reorder; timezone-correct release pickers (XV); WCAG 2.1 AA.
- **observability:** spans on curriculum read, reorder, and publish paths; structured logs with
  correlation IDs and course/lesson identifiers (no PII); publish-refusal counter (empty / unavailable
  asset) to surface authoring friction.
- **quickstart.md:** scaffold a draft course (011), add a lesson, set a text block + a video block
  referencing a stored asset, attempt publish with the asset unavailable (expect 409), make it available,
  publish, then fetch the learner curriculum and confirm ordering, release-gating, and prerequisite locking.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Content blocks replaced as a whole ordered set (no per-block CRUD endpoints) | Guarantees contiguous, gap-free positions in one operation and matches the editor's "save the lesson" UX | Per-block add/move/remove endpoints multiply round-trips and risk transient gap/duplicate states |
| `prerequisiteIds` stored as a JSON list on Lesson (no join table) | Small, bounded per lesson; cycle/membership validated in the application layer | A join table adds migrations + queries for no gain at this scale |
