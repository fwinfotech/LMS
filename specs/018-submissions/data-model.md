# Data Model: Submissions

**Feature ID:** `018-submissions`

## Aggregate

### Submission (aggregate root)
The durable record of one learner's handed-in attempt at one assessment within one organization.

- **Identity:** `id` (uuid v7).
- **Lifecycle / status:** `submitted` → `grading` → `graded`.
  - Created in `submitted` by `Submission.submit()`.
  - Moves to `graded` only via `recordGrade()`, called by 019 grading after loading an existing
    submission (the no-grade-before-exists guard).
- **Attributes:** `tenantId`, `assessmentId`, `courseId`, `learnerId`, `attemptNumber`, `answers`,
  `fileAssetIds`, `status`, `score`, `maxScore`, `feedback`, `gradedAt`, `gradedBy`, `submittedAt`.

## Entities / value objects

- **CapturedAnswer** (`AnswerEntry`): `{ questionId, response: (number | string)[] }` — a uniform shape
  carrying selected option indices (choice questions) or text values (text questions). Stored as a JSON
  array on the submission; immutable after submit.
- **FileAnswer**: a reference to a 013 media asset, carried as an entry in `fileAssetIds: string[]`;
  accepted only when the media availability port reports the asset available (AV-cleared).
- **SubmissionStatus** (VO): `submitted | grading | graded`.
- **AttemptNumber** (VO): 1-based; computed as `countAttempts + 1` at submit.

## Invariants

1. **Never graded before it exists** (Art. II): a grade can only be applied to a submission already
   persisted — `applyGrade` loads then grades, raising `NotFoundError` if absent.
2. **Single capture per attempt**: the DB `@@unique(tenant, assessment, learner, attemptNumber)`
   guarantees at most one submission per attempt; a lost insert race deterministically maps to
   `MaxAttemptsReachedError`.
3. **Attempts ≤ assessment limit**: `attempts >= take.maxAttempts` → `MaxAttemptsReachedError`.
4. **Answers immutable after submit**: the snapshot is deep-copied on read; no use case mutates answers
   after submit (only grade fields change, owned by 019).
5. **One organization per submission** (Art. IV): every row carries `tenantId`; all reads tenant-filtered.
6. **On-time only (default)**: a past-due/closed assessment → `AssessmentClosedError`.
7. **AV-cleared files only**: any referenced file not reported available → `FilesNotReadyError`.

## Domain events (via the transactional outbox)

- **SubmissionReceived** — emitted by `submit()` (payload: `submissionId`, `assessmentId`, `learnerId`);
  owned downstream by 019 grading and 021 notifications.
- **GradeCalculated** — emitted by `recordGrade()` (payload adds `score`, `maxScore`); raised when 019
  applies a grade.

## Prisma model

```prisma
model Submission {
  id            String    @id @default(uuid(7)) @db.Uuid
  tenantId      String    @map("tenant_id") @db.Uuid
  assessmentId  String    @map("assessment_id") @db.Uuid
  courseId      String    @map("course_id") @db.Uuid
  learnerId     String    @map("learner_id") @db.Uuid
  attemptNumber Int       @map("attempt_number")
  answers       Json      @default("[]")
  fileAssetIds  Json      @default("[]") @map("file_asset_ids")
  status        String    @default("submitted") // submitted | grading | graded
  score         Int?
  maxScore      Int?      @map("max_score")
  feedback      String?
  gradedAt      DateTime? @map("graded_at")
  gradedBy      String?   @map("graded_by") @db.Uuid
  submittedAt   DateTime  @default(now()) @map("submitted_at")

  @@unique([tenantId, assessmentId, learnerId, attemptNumber])
  @@index([tenantId, assessmentId])
  @@index([tenantId, learnerId])
  @@map("submission")
}
```

## Indexes & constraints

- `@@unique(tenantId, assessmentId, learnerId, attemptNumber)` — single capture per attempt (source of
  truth for idempotency).
- `@@index(tenantId, assessmentId)` — grader list by assessment.
- `@@index(tenantId, learnerId)` — learner's own submissions.

## Notes (inferred deviations from plan)

- Plan named separate `captured_answer` / `file_answer` tables and an `attempt_index` model; the actual
  build keeps answers and file references as JSON columns on `submission`, with attempt uniqueness on the
  composite unique key.
- No soft-delete columns on `submission` (it is append-only history: prior attempts are retained as rows).
