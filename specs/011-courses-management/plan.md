# Implementation Plan: Courses Management

**Feature ID:** `011-courses-management`
**Inputs:** `speckit-prompts/011-courses-management/plan.md` · spec: `specs/011-courses-management/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

A `courses` capability module (NestJS 11, clean/hexagonal per Art. XII) owning the course shell and its
draft→published lifecycle. Headline safety invariant (Art. II, `test:invariants:gate`): **a course
cannot be published while required content is missing** — this is the first Art-II invariant owner in
the codebase. Publishing emits `CoursePublished` through the transactional outbox (Art. XIV); the
course feature never calls catalog/search or notifications directly. All course data is tenant-scoped
(Art. IV); authoring/lifecycle actions are resource-scoped to the owning instructor with org-admin
override (Art. V).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 for the course-builder/owner
  UI in `apps/web`.
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), Redis/BullMQ (outbox dispatch),
  `@nestjs/swagger`, `@repo/shared-kernel` (AggregateRoot, typed errors, Clock/IdGenerator ports),
  `@repo/jobs` (`appendToOutbox`); frontend TanStack Query v5, React Router v7, `@repo/api-client`,
  `@repo/ui-web`, `@repo/design-tokens`, `@repo/i18n`.
- **Storage:** PostgreSQL — Prisma models `Course` (tenant_id, owner_id, slug, title, description,
  metadata jsonb, lifecycle_state, published_at, **version** for optimistic concurrency, soft-delete)
  and `CurriculumSection` (tenant_id, course_id, position, title). Slug unique per tenant
  (`@@unique([tenantId, slug])`). The `CoursePublished` outbox row is written in the **same
  transaction** as the publish state change.
- **Testing:** Vitest — unit (Course aggregate invariants, CourseSlug VO, publishability rule),
  integration (Prisma repo, slug uniqueness under contention, optimistic-concurrency double-publish,
  section reconcile, cross-tenant/non-owner), and the no-publish-without-content invariant in
  `test:invariants:gate`. Shipped: 8 unit + 7 integration + 3 invariant.
- **Target Platform:** api (course module + outbox producer) and web SPA (course builder + owner
  views); the worker consumes the outbox generically (no course-specific worker logic here).
- **Project Type:** SpecKit "Web application" — backend `apps/api` + frontend `apps/web`; part of the
  4-app monorepo (api, web, admin, mobile) but this feature touches only api + web (no mobile).
- **Performance Goals:** p95 < 300 ms for course create/edit/get; p95 < 500 ms for publish (incl.
  outbox write); slug generation amortized O(1) with bounded create-retry under collision (≤ 4 retries).
- **Constraints:** tenant isolation (IV) — every query filtered by `tenant_id`, tenant context from the
  application layer; resource-ownership authz in the application layer via `PolicyService.canManageResource`
  with org-admin override (V); machine-readable typed errors — 403 non-owner/missing role, 409 invalid
  lifecycle transition / publish-while-incomplete (named unmet requirements) / concurrency, 422
  validation (X); pagination + filter-by-state + `/v1` on the course collection (X); `CoursePublished`
  emitted only via outbox (XIV); append-only audit on create/publish/unpublish (II/IX).
- **Scale/Scope:** thousands of instructors per org, tens of thousands of courses per org; a course has
  up to ~50 curriculum sections (enforced by DTO `ArrayMaxSize(50)`).

## Constitution Check

- [x] Gate 1 (pre-research): no violations — domain-owned invariant (II), use-case purity (III),
  tenant isolation (IV), resource-scoped authz with admin override (V), outbox-only event emission with
  a single downstream subscriber owner (XIV), OpenAPI-first (XI), strict TS (XVII), audit on sensitive
  actions (II/IX).
- [x] Gate 2 (post-design): re-checked. Invariant lives in the `Course` aggregate (`publish()` re-checks
  the base rule and refuses) and in the publishability policy; every repository query is tenant-filtered;
  authz is in the application layer; `CoursePublished` flows only through the outbox written in the
  publish transaction; the OpenAPI doc is generated from decorated DTOs and the client regenerated;
  strict TS clean; audit append-only on lifecycle actions. One adversarial-review fix recorded below.

## Design notes

- **data-model.md:** `Course` aggregate root with the invariant `publish() requires the required-content
  rule satisfied` (raises a domain error otherwise) and a state machine (draft↔published, both
  idempotent). `CourseSlug` VO (normalized, validated, tenant-unique via the index). `CurriculumSection`
  entity with positional ordering. Domain events `CourseCreated`, `CoursePublished`, `CourseUnpublished`.
  Prisma models with tenant-aware composite indexes (`(tenant_id, slug)` unique, `(tenant_id, owner_id)`,
  `(tenant_id, lifecycle_state)`); soft-delete; a `version` column for optimistic concurrency; migration
  plus the outbox-insert in the publish transaction.
- **contracts/:** REST routes — `POST /v1/courses`, `GET /v1/courses` (paginate + filter by state),
  `GET /v1/courses/:id`, `PATCH /v1/courses/:id`, `PUT /v1/courses/:id/sections` (replace ordered
  structure), `POST /v1/courses/:id/publish`, `POST /v1/courses/:id/unpublish`. Typed errors: 403
  non-owner/missing role, 409 invalid transition / publish-while-incomplete (named unmet requirements) /
  concurrency, 422 validation. Regenerate `@repo/api-client`.
- **application:** `CoursesService` use cases `create`, `update`, `setSections`, `publish`, `unpublish`,
  and queries `get`, `listMine`. `publish` validates preconditions (base rule + registry-contributed
  extra rules), mutates the aggregate, then `repo.save` writes state + outbox event in one transactional
  boundary; no HTTP/SQL/Redis in the service (Art. III). The required-content rule is evaluated in the
  domain via `unmetPublishRequirements`; a `CourseContentRegistry` lets 012 extend it via inversion.
- **infrastructure:** `PrismaCourseRepository` implements the domain `CourseRepository` port; slug
  uniqueness enforced by the unique index with a generate-and-retry adapter (P2002 → `SlugTakenError`,
  bounded retry); `appendToOutbox` writes the event inside the create/save transaction; section
  reconcile is course-scoped (delete-missing then update-or-create per id). Audit written via the 001
  `AuditRecordPort`. No direct calls to catalog/search/notifications.
- **presentation:** thin `courses.controller.ts` under `JwtAuthGuard`; DTOs (class-validator,
  ValidationPipe whitelist + forbidNonWhitelisted); tenant + ownership enforced in the service via the
  policy. (`Idempotency-Key` is not used on publish; idempotency is the aggregate state + version — see
  Complexity Tracking.)
- **frontend:** `apps/web` `features/course.tsx` course-builder/owner view via TanStack Query over
  `@repo/api-client`, `@repo/ui-web` + `@repo/design-tokens`, i18n (English + Hindi), light/dark,
  prefers-reduced-motion, WCAG 2.1 AA; surfaces 403/409/422 (publish-blocked panel lists unmet content
  requirements).
- **observability:** spans on create/publish/unpublish and outbox enqueue; structured logs with
  correlation IDs and course_id/tenant_id (no PII); metric for publish attempts vs.
  publish-blocked-by-content; outbox-dispatch success/lag signal.
- **quickstart.md:** seed a demo tenant + instructor, create a draft course, attempt publish while
  incomplete (expect blocked with named reasons), add a section, publish, and observe exactly one
  `CoursePublished` outbox event.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Optimistic-concurrency `version` column on `Course` | Adversarial review (5 dims × 2 skeptics) found a CRITICAL: in-memory-only idempotency let two concurrent publishes both emit `CoursePublished`. The version guard makes the loser get `CourseConcurrencyError`, so exactly one announcement is emitted (SC-004, FR-013). | In-memory/aggregate-only idempotency rejected — it does not hold under concurrent requests; an advisory lock was heavier and less portable than a version compare-and-set. |
| Publish has no `Idempotency-Key` header (Art. X note) | Publish is naturally idempotent: an already-published course returns without re-emitting, and the version guard serializes concurrent first-publishes. | A request-keyed idempotency store adds infra for no extra safety here; the aggregate + version already guarantee one announcement. |
| Curriculum-section content rule supplied by a registry (`CourseContentRegistry`) | 011 must not depend on 012; 012 registers an extra publish check at module init (each section needs a published lesson). | Hard-coding the lesson rule in 011 would invert the dependency direction and couple the course shell to lessons. |
