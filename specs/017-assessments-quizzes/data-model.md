# Data Model: Assessments & Quizzes

**Feature ID:** `017-assessments-quizzes`

## Aggregates & entities

### Assessment (aggregate root)
The authoring unit. Holds attempt rules and the timezone-aware deadline inline, plus its ordered
questions.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | aggregate id |
| `tenantId` | UUID | tenant scope (Art. IV) |
| `courseId` | UUID | the owning course (1 assessment → 1 course) |
| `title` | string | 1–200 chars (trimmed) |
| `dueAt` | instant \| null | UTC instant; rendered in the learner's IANA zone (feature 007) |
| `timeLimitMinutes` | int \| null | non-negative integer; null = untimed |
| `maxAttempts` | int | ≥ 1; default 1 |
| `shuffle` | boolean | default false |
| `published` | boolean | default false (draft) |
| `questions` | Question[] | ordered; positions assigned from order |

### Question (child entity)
| Field | Type | Notes |
|---|---|---|
| `id` | UUID | stable across edits when retained |
| `position` | int | 0-based, assigned from list order |
| `type` | enum | `mcq_single` \| `mcq_multi` \| `true_false` \| `short_text` |
| `prompt` | string | 1–2000 chars (trimmed) |
| `options` | string[] | choice kinds only; ≥2 for mcq; empty for true_false/short_text |
| `correctAnswers` | (int \| string)[] | author-only; option indices for choice/true_false, accepted strings for short_text |
| `points` | int | 0..1000; default 1 |

## Value objects
- **Deadline (DueDate):** an absolute UTC instant (`dueAt`). The store-absolute / show-local policy is
  realized by storing UTC and rendering per the viewer's zone (feature 007). *(Modeled as a nullable
  `Date` column rather than a dedicated VO class in this slice — inferred.)*
- **Attempt rules:** the `{ timeLimitMinutes?, maxAttempts, shuffle }` triple, embedded on the
  assessment (no separate aggregate).

## Invariants
- **INV-1 (answers withheld):** the learner take view never includes `correctAnswers` for any question.
- **INV-2 (tenant isolation):** every read/write is scoped by `tenantId`; cross-tenant access is
  not-found.
- **INV-3 (publish gate):** publishing requires ≥1 question (`AssessmentNotPublishableError`).
- **INV-4 (draft-only edits):** `setQuestions` throws once the assessment is published
  (`CannotEditPublishedAssessmentError`).
- **INV-5 (choice needs correct option):** `validateQuestion` rejects a choice question without a valid
  correct option — mcq_single exactly one; mcq_multi ≥1; true_false 0/1; short_text ≥1 non-empty answer.
- **INV-6 (bounds):** title 1–200; prompt 1–2000; points 0..1000; maxAttempts ≥1; timeLimitMinutes ≥0;
  ≤200 questions per assessment (boundary).

## Domain events
- `AssessmentCreated` — payload `{ assessmentId, courseId }`.
- `AssessmentPublished` — payload `{ assessmentId, courseId }`; also writes an audit record
  (`assessment.published`).

> Source-plan events `AttemptStarted` / `AttemptClosed` are deferred to 018-submissions (no attempt
> aggregate in this module). *(inferred)*

## Prisma models

```prisma
model Assessment {
  id               String    @id @default(uuid(7)) @db.Uuid
  tenantId         String    @map("tenant_id") @db.Uuid
  courseId         String    @map("course_id") @db.Uuid
  title            String
  dueAt            DateTime? @map("due_at")              // UTC instant; rendered in learner tz (007)
  timeLimitMinutes Int?      @map("time_limit_minutes")
  maxAttempts      Int       @default(1) @map("max_attempts")
  shuffle          Boolean   @default(false)
  published        Boolean   @default(false)
  createdAt        DateTime  @default(now()) @map("created_at")
  updatedAt        DateTime  @updatedAt @map("updated_at")
  deletedAt        DateTime? @map("deleted_at")
  questions        Question[]
  @@index([tenantId, courseId])
  @@map("assessment")
}

model Question {
  id             String   @id @default(uuid(7)) @db.Uuid
  tenantId       String   @map("tenant_id") @db.Uuid
  assessmentId   String   @map("assessment_id") @db.Uuid
  position       Int
  type           String                                  // mcq_single | mcq_multi | true_false | short_text
  prompt         String
  options        Json     @default("[]")
  correctAnswers Json     @default("[]") @map("correct_answers")
  points         Int      @default(1)
  assessment     Assessment @relation(fields: [assessmentId], references: [id], onDelete: Cascade)
  @@index([assessmentId, position])
  @@map("question")
}
```

## Indexes
- `assessment(tenant_id, course_id)` — list assessments for a course within a tenant.
- `question(assessment_id, position)` — ordered question fetch.

## Soft delete
- `Assessment.deletedAt` supports soft removal (`repo.remove` sets `deletedAt`); `Question` rows cascade
  with their assessment.
