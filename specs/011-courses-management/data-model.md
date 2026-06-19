# Data Model: Courses Management

**Feature ID:** `011-courses-management`

## Aggregate & domain

### Course (aggregate root)
The course shell and the owner of the draft→published lifecycle and the publish required-content
invariant (Art. II). Source: `apps/api/src/modules/courses/domain/course.ts`.

Snapshot fields: `id`, `tenantId`, `ownerId`, `slug`, `title`, `description`, `metadata`
(`Record<string, unknown>`), `lifecycleState` (`'draft' | 'published'`), `publishedAt`,
`version` (optimistic concurrency), `sections` (ordered `SectionData[]`).

Behavior:
- `create()` — starts in `draft`, validates title (1–200) and description (≤ 5000), emits `CourseCreated`.
- `editMetadata()` — patch title/description/metadata (allowed in any state).
- `changeSlug()` — **draft only**, else `CannotEditPublishedStructureError`.
- `setSections()` — **draft only**; replaces the ordered structure, reassigning `position` by array index.
- `publish(now)` — idempotent (no-op if already published); evaluates `unmetPublishRequirements`, throws
  `CourseNotPublishableError(unmet)` if any; on success sets `published`, stamps `publishedAt`, emits
  `CoursePublished`.
- `unpublish(now)` — idempotent; returns to `draft`, clears `publishedAt`, emits `CourseUnpublished`.

### CurriculumSection (entity)
Ordered part of a course's structure; `{ id, title, position }`. Belongs to exactly one course. Lessons
and content blocks inside a section are owned by feature 012 (cascade-deleted with the section).

## Value objects
- **CourseSlug** (`domain/slug.ts`) — normalized lowercase hyphenated address (`^[a-z0-9]+(?:-[a-z0-9]+)*$`,
  ≤ 80 chars; empty → `'course'`). `create(raw)` validates an owner-chosen slug; `fromTitle(title)`
  derives one. Tenant-uniqueness is the repository's job (unique index + collision suffix / retry).

## Invariants
1. **No publish without content (Art. II):** `publish()` succeeds only when title and description are
   non-empty and there is ≥ 1 curriculum section (plus any content-feature extra rules from the
   registry). Enforced in both the domain (`unmetPublishRequirements`) and the use case.
2. **Draft-only structure & address:** `setSections()` and `changeSlug()` are refused while published.
3. **Tenant-unique address:** `(tenant_id, slug)` is unique; cross-tenant slugs may coincide.
4. **One owner, one organization:** each course has exactly one `ownerId` and one `tenantId`; no
   cross-tenant access path.
5. **Exactly-one announcement:** a single publication emits exactly one `CoursePublished`, enforced by
   aggregate-state idempotency + the optimistic-concurrency `version` guard under concurrent requests.

## Domain events (outbox → Art. XIV)
- `CourseCreated` — payload `{ courseId, slug }`.
- `CoursePublished` — payload `{ courseId, slug, ownerId }` (consumed by catalog/search 014).
- `CourseUnpublished` — payload `{ courseId, slug }`.

All carry `tenantId`, `occurredAt`, and are written via `appendToOutbox` in the **same transaction** as
the state change (`aggregateType: 'Course'`).

## Prisma models
Source: `packages/database/prisma/schema.prisma`.

### `course` (`model Course`)
`id uuid`, `tenant_id uuid`, `owner_id uuid`, `slug`, `title`, `description` (default `""`),
`metadata json` (default `{}`), `lifecycle_state` (default `"draft"`), `published_at?`,
`version int` (default 0), `created_at`, `updated_at`, `deleted_at?` (soft-delete).
Relation: `sections CurriculumSection[]`.
- `@@unique([tenantId, slug])`
- `@@index([tenantId, ownerId])`
- `@@index([tenantId, lifecycleState])`

### `curriculum_section` (`model CurriculumSection`)
`id uuid`, `tenant_id uuid`, `course_id uuid`, `position int`, `title`, `created_at`, `updated_at`.
Relations: `course` (onDelete: Cascade), `lessons Lesson[]` (owned by 012; cascade-delete with section).
- `@@index([courseId])`

## Indexes & migration notes
- Slug uniqueness is enforced by the index; the adapter resolves collisions with a numeric suffix
  (`-2`, `-3`, …) plus a bounded create-retry on a lost race (P2002 → `SlugTakenError`).
- Section reconcile is course-scoped: delete sections not in the request, then update-or-create each by
  id (a foreign/colliding id matches 0 rows and is created fresh, never hijacking another course's row).
- `version` was added (post adversarial review) for optimistic-concurrency compare-and-set on `save`.
