# REST Contracts: Courses Management

**Feature ID:** `011-courses-management`
**Base:** `/v1` · OpenAPI 3.1 (generated from decorated controller/DTOs) · `@repo/api-client` regenerated.
All routes require an authenticated session (`JwtAuthGuard`) and act in the caller's tenant; authoring
and lifecycle actions are resource-scoped to the owning instructor (org-admin / super-admin override).

Source: `apps/api/src/modules/courses/presentation/courses.controller.ts`.

## Routes

### `POST /v1/courses` — create a draft course
- Body: `{ title (1–200, required), description? (≤ 5000), metadata? (object) }`.
- 201 → `CourseView`. Owner = caller; slug derived from title (unique within tenant, collision-suffixed).
- Errors: **403** caller cannot author (not an instructor/admin); **422** validation.

### `GET /v1/courses` — list my courses
- Query: `page?` (≥ 1), `limit?` (1–100), `state?` (`draft` | `published`).
- 200 → `{ items: CourseListView[], total, page, limit }` (owner-scoped, newest first).

### `GET /v1/courses/:id` — get one course
- 200 → `CourseView` (includes ordered sections).
- Errors: **403** non-owner/non-admin (`NotCourseOwnerError`); **404** not found / different tenant.

### `PATCH /v1/courses/:id` — edit metadata (and address while draft)
- Body: `{ title?, description?, metadata?, slug? }`.
- 200 → `CourseView`. `slug` change is **draft only** and re-checked for tenant-uniqueness.
- Errors: **403** non-owner; **404** not found; **409** slug taken (`SlugTakenError`) or slug change on a
  published course (`CannotEditPublishedStructureError`); **422** validation / invalid slug.

### `PUT /v1/courses/:id/sections` — replace ordered curriculum structure
- Body: `{ sections: [{ id?, title (1–200) }] }` (max 50). Position = array order; ids of existing
  sections are reused, others get fresh ids.
- 200 → `CourseView`.
- Errors: **403** non-owner; **404** not found; **409** structure edit on a published course; **422**
  validation (e.g. > 50 sections).

### `POST /v1/courses/:id/publish` — publish (required-content gate)
- 200 → `CourseView` (`lifecycleState: 'published'`). Idempotent: re-publishing returns without
  re-emitting. Emits exactly one `CoursePublished` per publication.
- Errors: **403** non-owner; **404** not found; **409** required content missing
  (`CourseNotPublishableError`, body names unmet reasons e.g. `title`, `description`,
  `at_least_one_section`, plus content-feature reasons) or concurrent modification
  (`CourseConcurrencyError`).

### `POST /v1/courses/:id/unpublish` — return to draft
- 200 → `CourseView` (`lifecycleState: 'draft'`). Idempotent.
- Errors: **403** non-owner; **404** not found.

## Typed error summary
| Status | Code | When |
|---|---|---|
| 403 | forbidden / not-course-owner | caller lacks the instructor/admin role, or is not the owner |
| 404 | not-found | course missing or belongs to another tenant |
| 409 | conflict | slug taken, structure/slug edit while published, concurrent modify |
| 409 | invalid-state-transition | publish refused — required content missing (unmet reasons listed) |
| 422 | validation-failed | DTO / domain validation (title length, slug shape, > 50 sections) |

## Notes
- `Idempotency-Key` is **not** required on `POST /publish`: idempotency is provided by aggregate state +
  the optimistic-concurrency `version` guard (a lost race is refused, so one announcement is emitted).
- `CourseView` = `{ id, slug, title, description, metadata, lifecycleState, publishedAt, ownerId,
  sections: [{ id, title, position }] }`. `CourseListView` = `{ id, slug, title, lifecycleState,
  publishedAt, sectionCount, createdAt }`.
