# Data Model: Lessons & Content

**Feature ID:** `012-lessons-content`

## Entities

### Lesson (aggregate root)
A unit of study within a module (section) of a course. Owns its content blocks, release schedule,
prerequisites, and publish rule. A child aggregate of Course (011).

| Field | Type | Notes |
|---|---|---|
| id | uuid (v7) | identity |
| tenantId | uuid | organization scope (Art. IV) |
| courseId | uuid | owning course (011) |
| sectionId | uuid | owning module/`CurriculumSection` (011); FK `onDelete: Cascade` |
| position | int | contiguous order within the section |
| title | string | 1–200 chars (trimmed) |
| durationMinutes | int? | estimated length; non-negative integer or null |
| published | bool | publication state (default false) |
| releaseAt | datetime? | UTC instant; null = available once published (Art. XV) |
| prerequisiteIds | json (string[]) | lesson ids that gate access (completion enforced via 016) |
| createdAt / updatedAt | datetime | timestamps |
| deletedAt | datetime? | soft-delete |

### ContentBlock
An ordered piece of a lesson's material. `text`/`embed` carry inline content; `video`/`file` carry only a
reference to a stored asset (bytes never traverse this flow).

| Field | Type | Notes |
|---|---|---|
| id | uuid (v7) | identity |
| tenantId | uuid | organization scope |
| lessonId | uuid | owning lesson; FK `onDelete: Cascade` |
| position | int | contiguous order within the lesson |
| kind | string | `text` \| `video` \| `file` \| `embed` |
| text | string? | inline body for text / caption |
| assetKey | string? | video/file asset reference (resolved by 013) |
| url | string? | embed external http(s) URL |
| createdAt / updatedAt | datetime | timestamps |

## Value objects

- **Duration** — `assertDuration(minutes)`: null, or a non-negative integer ≤ 100,000 minutes; rejects
  non-integers/negatives.
- **BlockKind** — closed set `['text','video','file','embed']`.
- **ReleaseSchedule** — a timezone-explicit UTC instant (`releaseAt`); null = immediately available once published.

## Invariants

- **Contiguous order:** lesson positions within a section are gap-free and duplicate-free; reorder replaces
  the full ordered set and is validated to be exactly the section's lessons.
- **No publish without content (Art. II):** a lesson with zero content blocks cannot be published.
- **No publish with unavailable asset (Art. II):** a lesson cannot be published while any referenced asset
  is not deliverable; the refusal names the asset(s) (`asset_unavailable:<key>`).
- **Draft-only restructure:** content blocks can only be set/reordered/removed while the lesson is a draft.
- **Acyclic, same-course prerequisites:** prerequisites must be lessons of the same course, cannot
  self-reference, and cannot form a cycle (pure DFS check).
- **Idempotent publish/unpublish:** repeated publish/unpublish are no-ops at the current state.
- **Tenant + owner isolation (Art. IV/V):** every read/write is tenant-filtered; management requires
  course ownership (or admin).
- **Cascade integrity (FR-016):** deleting a section cascade-deletes its lessons (and their blocks);
  a prerequisite pointing at a since-deleted lesson is ignored so it cannot permanently lock a learner.

## Domain events

None emitted by this feature. Lesson is a child of the Course aggregate; course-published and
curriculum-change signals (consumed by search/014) are owned by 011's outbox. (inferred from plan +
implementation: no event publisher in `modules/lessons`.)

## Prisma models (PostgreSQL)

```prisma
model Lesson {
  id              String    @id @default(uuid(7)) @db.Uuid
  tenantId        String    @map("tenant_id") @db.Uuid
  courseId        String    @map("course_id") @db.Uuid
  sectionId       String    @map("section_id") @db.Uuid
  position        Int
  title           String
  durationMinutes Int?      @map("duration_minutes")
  published       Boolean   @default(false)
  releaseAt       DateTime? @map("release_at")        // UTC instant; null = available once published
  prerequisiteIds Json      @default("[]") @map("prerequisite_ids")
  createdAt       DateTime  @default(now()) @map("created_at")
  updatedAt       DateTime  @updatedAt @map("updated_at")
  deletedAt       DateTime? @map("deleted_at")

  blocks  ContentBlock[]
  section CurriculumSection @relation(fields: [sectionId], references: [id], onDelete: Cascade)

  @@index([tenantId, courseId])
  @@index([sectionId, position])
  @@map("lesson")
}

model ContentBlock {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  lessonId  String   @map("lesson_id") @db.Uuid
  position  Int
  kind      String   // text | video | file | embed
  text      String?
  assetKey  String?  @map("asset_key")
  url       String?
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  lesson Lesson @relation(fields: [lessonId], references: [id], onDelete: Cascade)

  @@index([lessonId, position])
  @@map("content_block")
}
```

## Indexes

- `lesson(tenant_id, course_id)` — tenant-scoped course-wide curriculum reads.
- `lesson(section_id, position)` — ordered per-section lesson listing + reorder.
- `content_block(lesson_id, position)` — ordered block fetch per lesson.
