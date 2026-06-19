# Data Model: Progress Tracking

**Feature ID:** `016-progress-tracking`

## Entities

### LessonCompletion
A single record that a learner completed a lesson, scoped to one organization and one course.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `learnerId` | UUID | the account that completed the lesson |
| `courseId` | UUID | the course the lesson belongs to (denormalized for the read index) |
| `lessonId` | UUID | the completed lesson |
| `completedAt` | timestamp (UTC) | immutable first-completion moment; defaults to now |

No `updatedAt` / `deletedAt` — a completion is recorded once and never mutated.

## Value objects

- **PercentageScore** — realized as the pure helper `percentage(completed, total)`:
  `total <= 0 ? 0 : min(100, round(completed / total * 100))`. Always within `[0, 100]`; 0 for a
  course with no countable lessons; never exceeds 100 even if completions outnumber the current
  countable set (FR-008/009).

## Read models

- **CourseProgress** — computed on read, not persisted:
  `{ completed: number, total: number, percentage: number, completedLessonIds: string[] }`, where
  `completed` is the count of the learner's completions in the course, `total` is the published,
  non-deleted lesson count, and `percentage` is the value object above.

## Invariants

- **At-most-one completion per (tenant, learner, lesson)** — enforced by the DB unique index; a
  duplicate insert raises P2002 which the repository swallows as an idempotent no-op (no duplicate row,
  no duplicate event).
- **Immutable first-completion moment** — completions are never updated, so `completedAt` is fixed at
  first record.
- **Bounded percentage** — `percentage` is always within `[0, 100]` regardless of the countable set
  changing (FR-008).
- **Completions persist across lesson-set changes** — recorded completions are never reduced when
  lessons are added/removed; only the computed `total` (and thus the percentage) tracks the current
  countable set (FR-009).
- **Tenant isolation** — every read/write filters by `tenantId`; a read under a different tenant sees 0.

## Domain events

- **LessonCompleted** — appended to the 003 transactional outbox in the same tx as the completion
  insert, on first record only. Payload: `{ learnerId, courseId, lessonId }` (no PII). Single owner
  (this feature); consumed downstream by gamification (024) and others. *(No `CourseCompleted` event in
  this release — downstream certificate issuance (020) reads the computed `percentage == 100` via
  `computeFor`. (inferred))*

## Prisma model

```prisma
model LessonCompletion {
  id          String   @id @default(uuid(7)) @db.Uuid
  tenantId    String   @map("tenant_id") @db.Uuid
  learnerId   String   @map("learner_id") @db.Uuid
  courseId    String   @map("course_id") @db.Uuid
  lessonId    String   @map("lesson_id") @db.Uuid
  completedAt DateTime @default(now()) @map("completed_at")

  @@unique([tenantId, learnerId, lessonId])
  @@index([tenantId, learnerId, courseId])
  @@map("lesson_completion")
}
```

## Indexes

- `@@unique([tenantId, learnerId, lessonId])` — enforces at-most-once and powers the idempotent upsert.
- `@@index([tenantId, learnerId, courseId])` — powers the per-course completed-lessons read used by
  `completedLessonIds` and the `CompletionAdapter`.

## Migration

- Adds the `lesson_completion` table only. No append-only triggers added by this feature; the outbox
  table is reused from 003.
