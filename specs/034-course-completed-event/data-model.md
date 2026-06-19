# Data Model: Course Completion Event (Single Source of Truth)

**Feature ID:** `034-course-completed-event`

This slice adds one durable table — the completion **latch** — and one domain event. The 016
`LessonCompletion` model and on-read progress are unchanged; the 003 `OutboxEvent` and `ProcessedMessage`
tables are reused.

## Entities

### CourseCompletion (new — the one-time latch)
A durable record that a learner first completed a course at a specific moment, scoped to one organization.
Exists **at most once** per `(tenant, learner, course)` and is never mutated or deleted.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `learnerId` | UUID | the account that completed the course |
| `courseId` | UUID | the completed course |
| `completedAt` | timestamp (UTC) | immutable first-completion moment; set when the latch is established |

No `updatedAt` / `deletedAt` — the latch is recorded once and never changed (Art. IX soft-delete default is
intentionally waived here because the fact must be permanent; see Migration notes).

## Value objects

- **CompletionLatchDecision** — the pure rule the application applies after recomputing progress:
  `shouldLatch(percentage: number, alreadyLatched: boolean): boolean = percentage === 100 && !alreadyLatched`.
  Decides whether to attempt the latch; the DB unique index is the final arbiter under concurrency
  (a lost race is a swallowed P2002, not a second latch).

## Read models

- **CourseCompletionFact** — `{ completed: boolean, completedAt: string | null }` (ISO-8601 UTC), returned
  by the new read route and exposed in-process via `CourseCompletionPort`. `completed` reflects the
  presence of the latch row, **not** the live percentage — so it stays `true` even if the on-read
  percentage later drops below 100 (FR-005, P3).
- **CourseProgress** (unchanged, 016) — `{ completed, total, percentage, completedLessonIds }`, still
  computed on read; remains the "how much of the current countable set is done" display value.

## Invariants

- **At-most-one latch per (tenant, learner, course)** — enforced by the DB unique index; a duplicate
  insert raises P2002 which the repository swallows as an idempotent no-op (no second row, **no second
  `CourseCompleted` event**). Covered by `test:invariants:gate`. (SC-001)
- **Exactly one `CourseCompleted` event ever** — the event is appended only inside the same tx as a
  *successful* first latch insert; the swallowed P2002 path appends nothing. (FR-001, FR-004)
- **Immutable first-completion moment** — `completedAt` is fixed at first latch and never updated, so a
  learner's recorded moment is identical across repeated reads. (SC-004, P3)
- **Latch persists across countable-set changes** — the row is never deleted or recomputed when lessons
  are added/removed; only 016's computed `total`/`percentage` track the current set. (FR-005, SC-003)
- **Tenant isolation** — every latch read/write filters by `tenantId`; the event envelope carries
  `tenantId`; a read or subscriber under a different tenant sees 0 facts and issues nothing. (FR-007,
  SC-005)
- **Certificate-before-completion still refused** — 020's GATE invariant is preserved: issuance is driven
  by the event but still verifies the durable completion fact. (Art. II)

## Domain events

- **CourseCompleted** — appended to the 003 transactional outbox in the same tx as the `CourseCompletion`
  insert, on first latch only. Envelope: `aggregateType: 'CourseCompletion'`, `aggregateId:
  <completion id>`, `tenantId`, payload `{ learnerId, courseId, completedAt }` (ISO-8601 UTC, no PII).
  **Single subscriber owner** (the worker's `course-completed` handler, Art. XIV), which fans out to
  certificate issuance (020), gamification (024), and notifications (021/033), effectively-once via
  `runOnce`. Replaces the per-feature re-derivation of completion (FR-006).

## Prisma model

```prisma
/// A learner's first completion of a course (034) — the one-time latch. Set when 016 progress first
/// reaches 100%; never deleted or re-fired when the countable set later changes (one-time-latch policy).
/// Establishing this row emits exactly one CourseCompleted event via the 003 outbox.
model CourseCompletion {
  id          String   @id @default(uuid(7)) @db.Uuid
  tenantId    String   @map("tenant_id") @db.Uuid
  learnerId   String   @map("learner_id") @db.Uuid
  courseId    String   @map("course_id") @db.Uuid
  completedAt DateTime @default(now()) @map("completed_at")

  @@unique([tenantId, learnerId, courseId])
  @@index([tenantId, learnerId])
  @@map("course_completion")
}
```

## Indexes

- `@@unique([tenantId, learnerId, courseId])` — enforces the one-time latch and powers the idempotent
  insert (P2002 → no-op) and the per-learner-per-course fact lookup used by the read route and
  `CourseCompletionAdapter`.
- `@@index([tenantId, learnerId])` — powers a future "my completed courses" listing (deferred) and the
  per-learner subscriber-side lookups without a full table scan.

## Migration

- Adds the `course_completion` table only. No new append-only trigger: the latch is immutable **by
  construction** (the application never issues an UPDATE/DELETE against it, and there is no soft-delete
  column to flip), so it does not need `prisma/migrations-extra/append_only.sql`. The 003 `OutboxEvent`
  and `ProcessedMessage` tables are reused as-is; no schema change to 016's `LessonCompletion`.
