# Data Model: Course Ratings & Reviews

**Feature ID:** `048-course-ratings-reviews`

This slice persists three tenant-scoped models — `CourseReview`, `ReviewReport`, `ReviewResponse` — and
derives the per-course **rating aggregate on read** (no aggregate table). The author attribution on a
review is honored by the inherited DPDP crypto-shred erasure path (Art. VI).

## Entities

### CourseReview
One learner's evaluation of one course, scoped to one organization. At most one per
`(tenant, course, learner)`.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `courseId` | UUID | the reviewed course (same tenant) |
| `learnerId` | UUID | the author; crypto-shredded on DPDP erasure, never row-deleted |
| `stars` | int | 1–5 (value object `Stars`) |
| `comment` | text \| null | optional written review; length-capped at the boundary |
| `state` | string | `visible` \| `hidden` (moderation) |
| `editedAt` | timestamp (UTC) \| null | set when the author updates an existing review (FR-010) |
| `createdAt` | timestamp (UTC) | first-submission moment |
| `updatedAt` | timestamp (UTC) | last write |
| `deletedAt` | timestamp (UTC) \| null | soft-delete on author deletion (Art. IX) |

A review **counts** toward the aggregate iff `state = 'visible'` AND `deletedAt IS NULL`.

### ReviewReport
A member's flag that a review is objectionable, surfaced to moderators.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `reviewId` | UUID | the reported review (same tenant) |
| `reporterId` | UUID | who reported |
| `reason` | text | length-capped reason |
| `createdAt` | timestamp (UTC) | report moment |

### ReviewResponse
A single moderator reply attached to a review (one per review).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `reviewId` | UUID | the answered review (unique — one per review) |
| `responderId` | UUID | owning instructor or org-admin |
| `body` | text | length-capped response |
| `createdAt` | timestamp (UTC) | response moment |
| `updatedAt` | timestamp (UTC) | last edit |

## Value objects

- **Stars** — an integer in `1..5`; rejected otherwise at the boundary and re-asserted in the domain.
- **ReviewState** — `visible | hidden`; only a moderator transitions `visible → hidden` (and back).
- **CourseRatingAggregate** *(read model — not persisted)* —
  `{ average: number | null, count: number, distribution: Record<1..5, number> }`. `average` is the
  mean of counting stars rounded to one decimal, **or `null` when `count < minForAverage`** (FR-017).
- **ReviewListItem / ReviewPage** *(read model)* — a page of visible reviews ordered most-recent-first,
  each `{ id, stars, comment, authorDisplay, createdAt, editedAt, response? }`, plus `{ total, page,
  limit }`.

## Read models

- **CourseRatingAggregate** — computed on read by a tenant-scoped raw-SQL `GROUP BY stars` over counting
  reviews; `average` suppressed below the org minimum. Consumed by 014 (display) and 047 (signal).
- **ReviewPage** — paged, visible-only (for learners), most-recent-first; moderators may additionally see
  hidden reviews via an explicit flag.

## Invariants

- **INV-1 One review per `(tenant, course, learner)`** — DB unique index; `submitReview` upserts, so a
  repeat submission updates rather than duplicates (FR-002, SC-001).
- **INV-2 Stars bounded 1–5** — enforced at the boundary (DTO) and re-asserted in the domain (II).
- **INV-3 One response per review** — DB unique on `reviewId`; a second raises 409 (FR-011, D7).
- **INV-4 Hidden / soft-deleted reviews never count and are never shown to ordinary learners** — the
  counting predicate is `state='visible' AND deletedAt IS NULL` everywhere the aggregate and learner
  listing are computed (FR-007/FR-009, SC-005).
- **INV-5 Public average suppressed below the org minimum** — `average=null` when `count < minForAverage`
  (default 5); the search signal is neutral, not zero, below it (FR-006/FR-017, SC-006).
- **INV-6 Reviews retained when access ends** — no review is removed or un-counted on
  unenrollment/refund; only authored DPDP erasure crypto-shreds the author attribution (FR-016, D9).
- **INV-7 Tenant isolation** — every review/report/response/aggregate read/write filters by `tenantId`;
  a read under another organization sees nothing and counts nothing (FR-013, SC-003).
- **INV-8 Moderation actions are audited** — every hide/restore and author/moderator removal writes an
  append-only `AuditRecord` naming the actor and time (FR-014, SC-008, II/IX).

## Domain events

- **CourseReviewed** — appended to the 003 transactional outbox in the same tx as the **first** review
  create (not on update). Payload: `{ reviewId, courseId, learnerId, stars }` (no comment body — PII).
  Single owner (this feature); consumed later by notifications (021/033) to inform the instructor
  (FR-015). *(No review-edited / review-hidden / review-deleted events in this release — those state
  changes are captured by audit (INV-8); add an event when a subscriber needs it. D8.)*

## Prisma models

```prisma
model CourseReview {
  id        String    @id @default(uuid(7)) @db.Uuid
  tenantId  String    @map("tenant_id") @db.Uuid
  courseId  String    @map("course_id") @db.Uuid
  learnerId String    @map("learner_id") @db.Uuid
  stars     Int
  comment   String?
  state     String    @default("visible") // visible | hidden
  editedAt  DateTime? @map("edited_at")
  createdAt DateTime  @default(now()) @map("created_at")
  updatedAt DateTime  @updatedAt @map("updated_at")
  deletedAt DateTime? @map("deleted_at")

  @@unique([tenantId, courseId, learnerId])
  @@index([tenantId, courseId, state, deletedAt]) // counting aggregate + visible listing
  @@map("course_review")
}

model ReviewReport {
  id         String   @id @default(uuid(7)) @db.Uuid
  tenantId   String   @map("tenant_id") @db.Uuid
  reviewId   String   @map("review_id") @db.Uuid
  reporterId String   @map("reporter_id") @db.Uuid
  reason     String
  createdAt  DateTime @default(now()) @map("created_at")

  @@index([tenantId, reviewId])
  @@map("review_report")
}

model ReviewResponse {
  id          String   @id @default(uuid(7)) @db.Uuid
  tenantId    String   @map("tenant_id") @db.Uuid
  reviewId    String   @map("review_id") @db.Uuid
  responderId String   @map("responder_id") @db.Uuid
  body        String
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  @@unique([reviewId]) // one response per review (INV-3)
  @@map("review_response")
}
```

Per-org toggles reuse the existing `OrganizationPolicySetting` model (key/value, `@@unique([tenantId,
key])`): `reviews.require_completion` (`"true"`/absent) and `reviews.min_for_average` (default `"5"`).

## Indexes

- `CourseReview @@unique([tenantId, courseId, learnerId])` — enforces INV-1 and powers the upsert.
- `CourseReview @@index([tenantId, courseId, state, deletedAt])` — powers the counting aggregate
  `GROUP BY` and the visible, most-recent-first listing.
- `ReviewReport @@index([tenantId, reviewId])` — moderator fetch of a review's reports.
- `ReviewResponse @@unique([reviewId])` — INV-3, and the one-shot response fetch when rendering a review.

## Migration notes

- One Prisma migration adds `course_review`, `review_report`, `review_response`. None are append-only,
  so no `migrations-extra/append_only.sql` triggers are added by this feature; moderation audit is
  written to 025's append-only `AuditLog` via `AuditRecordPort`. The 003 outbox table is reused for
  `CourseReviewed`. The test-harness TRUNCATE list gains the three new tables.
- DPDP erasure crypto-shreds `learnerId` attribution per the inherited Definition of Done (the review row
  and its counting contribution are retained — INV-6); no schema change is needed beyond the platform's
  existing pseudonymization path.
