# Data Model: Question Banks & Rubric Grading

**Feature ID:** `044-question-bank-rubrics`

This slice adds an org-scoped **question bank** (versioned), **pools**, and **rubrics**, extends the
existing `Question`/`Assessment` (017) for new kinds and scoring flags, and binds a pool draw to a
submission attempt. Rubric grades land on the existing `Submission` (018/019) — this feature owns no new
grade table; it owns the *inputs* to the grade.

## Entities

### BankItem
A reusable, org-scoped library question, independent of any assessment. Holds identity + tags; its content
lives in an append-only chain of `BankItemVersion` rows.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV); never cross-org (FR-002) |
| `authorId` | UUID | the account that owns the item |
| `currentVersionId` | UUID | points at the latest `BankItemVersion` |
| `tags` | string[] | searchable labels (FR-001) |
| `createdAt` / `updatedAt` / `deletedAt` | timestamp (UTC) | soft-delete default (Art. IX) |

### BankItemVersion
One immutable revision of a bank item's content. Editing a `BankItem` appends a new version (FR-004).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `bankItemId` | UUID | parent item |
| `versionNumber` | int | monotonic, starts at 1; `(bankItemId, versionNumber)` unique |
| `type` | enum | extended kind catalog (see Question kind) |
| `prompt` | string | 1–2000 chars |
| `options` | JSON | kind-specific (choices, match pairs, blanks…) |
| `correctAnswers` | JSON | author-only key (indices / accepted strings / tolerances / match keys) |
| `points` | int | 0..1000 |
| `createdAt` | timestamp (UTC) | immutable |

No `updatedAt`/`deletedAt` — versions are never mutated, only superseded.

### Pool
A named selection source for an assessment section: a tag predicate or an explicit item set, plus a draw
count N.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `authorId` | UUID | owner |
| `name` | string | 1–200 chars |
| `selectorTag` | string \| null | tag-backed pool (mutually exclusive with explicit set) |
| `drawCount` | int | N ≥ 1; the number of items each learner draws (FR-005) |
| `createdAt` / `updatedAt` / `deletedAt` | timestamp | soft-delete |

### PoolItem
An explicit membership of a `BankItem` in a `Pool` (for explicit-set pools).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `poolId` | UUID | parent pool |
| `bankItemId` | UUID | member; `(poolId, bankItemId)` unique |

### Rubric
A reusable grid of criteria × levels, attachable to an assessment or a question (FR-012).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `authorId` | UUID | owner |
| `name` | string | 1–200 chars |
| `createdAt` / `updatedAt` / `deletedAt` | timestamp | soft-delete |

### RubricCriterion
| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `rubricId` | UUID | parent rubric |
| `position` | int | 0-based order |
| `label` | string | 1–500 chars |
| `weight` | int | ≥ 0; default 1; contributes in proportion (FR-014) |

### RubricLevel
| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `criterionId` | UUID | parent criterion |
| `position` | int | 0-based, ordered best→worst (or as authored) |
| `label` | string | 1–500 chars |
| `points` | int | 0..1000; the credit this level carries |

### RubricAssessment (grading record)
The grader's per-submission rubric result. The *result* score is written to `Submission`; this row records
*how* it was reached (FR-013/FR-017).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `submissionId` | UUID | the graded submission; `(tenantId, submissionId, rubricId)` unique |
| `rubricId` | UUID | the rubric used |
| `gradedBy` | UUID | the grader |
| `gradedAt` | timestamp (UTC) | finalize moment |

### RubricCriterionScore
| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `rubricAssessmentId` | UUID | parent record |
| `criterionId` | UUID | the criterion |
| `levelId` | UUID | the chosen level; `(rubricAssessmentId, criterionId)` unique → one level per criterion |
| `comment` | string \| null | optional per-criterion comment |

### AttemptSelection
The pool draw bound to one submission attempt — sampled once and fixed (FR-007).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | tenant scope |
| `submissionId` | UUID | the attempt; `(tenantId, submissionId, poolId)` unique |
| `poolId` | UUID | the pool drawn from |
| `selectedQuestionIds` | UUID[] | the drawn, snapshotted `Question` ids for this attempt |
| `drawnAt` | timestamp (UTC) | immutable |

### Question (extended — 017)
New columns on the existing model. The kind catalog widens; pool/section-drawn questions are snapshots
stamped with their bank provenance.

| New field | Type | Notes |
|---|---|---|
| `bankItemId` | UUID \| null | provenance of a snapshot (FR-003/004); null for hand-authored |
| `bankVersionId` | UUID \| null | the exact version snapshotted; enables re-sync diffing (FR-004) |
| `weight` | int | ≥ 0; default 1; per-question weighting in the overall result (FR-014) |
| `type` | enum (widened) | adds `long_text` \| `numeric` \| `matching` \| `fill_blank` \| `file_upload` |

### Assessment (extended — 017)
| New field | Type | Notes |
|---|---|---|
| `negativeMarking` | boolean | default false; opt-in per assessment (FR-011) |
| `requireRubric` | boolean | default false; mandate rubric grading for subjective items (FR-018) |
| `rubricId` | UUID \| null | assessment-level rubric attachment |
| `poolId` | UUID \| null | the single pool section, if any (FR-005) |

## Value objects / pure domain

- **scoreQuestion(question, response, opts) → number** (pure) — replaces 019's all-or-nothing branch with
  per-kind proportional credit (FR-011), carried as integer points×100 internally then divided back:
  - `mcq_single`/`true_false`/`short_text`: full-or-zero (unchanged from 019).
  - `mcq_multi`: `points × max(0, (correctSelected − incorrectSelected) ÷ totalCorrect)`; the `max(0, …)`
    floor is removed only when `opts.negativeMarking` is set, and then bounded at `−points`.
  - `matching`: `points × correctPairs ÷ totalPairs`.
  - `fill_blank`: `points × correctBlanks ÷ totalBlanks`.
  - `numeric`: `points` iff `|response − expected| ≤ tolerance` (or `response ∈ [min,max]`), else `0`.
  - `long_text`/`file_upload`: not auto-scored — routed to human/rubric grading (returns `null`).
- **scoreRubric(rubric, criterionScores) → { score, maxScore }** (pure) — weighted sum: each criterion
  contributes `weight × chosenLevel.points`; `maxScore` is `Σ weight × max(level.points)` (FR-014).
- **validateQuestion(input)** (extended from 017) — adds per-kind validity for the new kinds; rejects a
  numeric without an expected value + tolerance/range, a matching without paired keys, a fill_blank without
  per-blank accepted answers; long_text/file_upload carry no key.
- **assertSufficient(pool, eligibleCount)** (pure) — throws `PoolShortfallError` when `eligibleCount <
  pool.drawCount` (FR-006).

## Read models

- **LearnerTakeView (extended)** — the 017 `learnerView`, extended to strip `correctAnswers`, numeric
  tolerances/expected values, and matching keys for every new kind (FR-010, INV answer-key withheld), and
  to resolve a pool section to this attempt's `AttemptSelection.selectedQuestionIds`.
- **BankItemListView** — `{ id, currentVersion: { type, prompt, points }, tags, updatedAt }`, tenant- and
  tag-filtered, paginated (Art. X).

## Invariants

- **INV-1 (snapshot immutability):** a `Question` snapshotted from a bank item is a copy; later
  `BankItemVersion` appends never mutate it — only an explicit draft-only `resync` re-copies (FR-004).
- **INV-2 (version monotonicity):** `BankItemVersion.versionNumber` is strictly increasing per item;
  `(bankItemId, versionNumber)` unique; versions are append-only (never updated/deleted).
- **INV-3 (pool sufficiency):** an assessment with a pool section is publishable/usable only when the
  pool's eligible item count ≥ `drawCount`; otherwise `PoolShortfallError` (409) with the shortfall (FR-006).
- **INV-4 (draw fixed per attempt):** `AttemptSelection` is written once per `(submission, pool)` and never
  re-sampled; re-opening the take view returns the same selection (FR-007).
- **INV-5 (one rubric grade per submission per rubric):** `(tenantId, submissionId, rubricId)` unique on
  `RubricAssessment`; re-grading overwrites the criterion scores and the submission grade — never appends
  (FR-016).
- **INV-6 (one level per criterion):** `(rubricAssessmentId, criterionId)` unique on
  `RubricCriterionScore`; a rubric grade finalizes only when every criterion has exactly one level (FR-013);
  otherwise `RubricIncompleteError` (409).
- **INV-7 (idempotent re-grade):** auto partial-credit (`scoreQuestion`) and rubric scoring
  (`scoreRubric`) are deterministic on the recorded answers + level choices; integer fixed-point keeps the
  re-grade value exactly equal across retries (FR-016/SC-007).
- **INV-8 (answer key withheld):** the learner take view never exposes `correctAnswers`, numeric
  tolerances/expected values, or match keys for any kind (FR-010, Art. II INV-1).
- **INV-9 (no grade before submission):** rubric grading loads the submission first and throws
  `NotFoundError` if absent — preserves the 019/Art. II GATE invariant.
- **INV-10 (tenant isolation):** every bank/pool/rubric/selection read/write filters by `tenantId`; a read
  under a different org sees nothing (FR-002/SC-008).
- **INV-11 (owner-only authoring & grading):** authoring bank items/pools/rubrics and rubric grading
  require the course owner / org-admin, enforced in the application layer (FR-015).

## Domain events

- **BankItemVersioned** — appended to the 003 outbox when a bank item is edited (new version).
  Payload `{ bankItemId, versionId, versionNumber }` (no PII). Single owner (this feature).
- **RubricGradeFinalized** — appended to the 003 outbox in the same tx as the grade, on finalize.
  Payload `{ submissionId, rubricId, score, maxScore }` (no PII); the audit/notification path consumes it.

> No separate `GradeCalculated` event — consistent with 019; the finalized grade lives on `Submission`.

## Prisma models

```prisma
model BankItem {
  id               String   @id @default(uuid(7)) @db.Uuid
  tenantId         String   @map("tenant_id") @db.Uuid
  authorId         String   @map("author_id") @db.Uuid
  currentVersionId String?  @map("current_version_id") @db.Uuid
  tags             String[] @default([])
  createdAt        DateTime @default(now()) @map("created_at")
  updatedAt        DateTime @updatedAt @map("updated_at")
  deletedAt        DateTime? @map("deleted_at")
  versions         BankItemVersion[]
  @@index([tenantId, authorId])
  @@index([tenantId, tags], type: Gin)
  @@map("bank_item")
}

model BankItemVersion {
  id             String   @id @default(uuid(7)) @db.Uuid
  tenantId       String   @map("tenant_id") @db.Uuid
  bankItemId     String   @map("bank_item_id") @db.Uuid
  versionNumber  Int      @map("version_number")
  type           String                                  // mcq_* | true_false | short_text | long_text | numeric | matching | fill_blank | file_upload
  prompt         String
  options        Json     @default("[]")
  correctAnswers Json     @default("[]") @map("correct_answers")
  points         Int      @default(1)
  createdAt      DateTime @default(now()) @map("created_at")
  bankItem       BankItem @relation(fields: [bankItemId], references: [id], onDelete: Cascade)
  @@unique([bankItemId, versionNumber])
  @@index([tenantId, bankItemId])
  @@map("bank_item_version")
}

model Pool {
  id          String   @id @default(uuid(7)) @db.Uuid
  tenantId    String   @map("tenant_id") @db.Uuid
  authorId    String   @map("author_id") @db.Uuid
  name        String
  selectorTag String?  @map("selector_tag")
  drawCount   Int      @map("draw_count")
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")
  deletedAt   DateTime? @map("deleted_at")
  items       PoolItem[]
  @@index([tenantId, authorId])
  @@map("pool")
}

model PoolItem {
  id         String @id @default(uuid(7)) @db.Uuid
  tenantId   String @map("tenant_id") @db.Uuid
  poolId     String @map("pool_id") @db.Uuid
  bankItemId String @map("bank_item_id") @db.Uuid
  pool       Pool   @relation(fields: [poolId], references: [id], onDelete: Cascade)
  @@unique([poolId, bankItemId])
  @@index([tenantId, poolId])
  @@map("pool_item")
}

model Rubric {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  authorId  String   @map("author_id") @db.Uuid
  name      String
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")
  deletedAt DateTime? @map("deleted_at")
  criteria  RubricCriterion[]
  @@index([tenantId, authorId])
  @@map("rubric")
}

model RubricCriterion {
  id       String  @id @default(uuid(7)) @db.Uuid
  tenantId String  @map("tenant_id") @db.Uuid
  rubricId String  @map("rubric_id") @db.Uuid
  position Int
  label    String
  weight   Int     @default(1)
  rubric   Rubric  @relation(fields: [rubricId], references: [id], onDelete: Cascade)
  levels   RubricLevel[]
  @@index([rubricId, position])
  @@map("rubric_criterion")
}

model RubricLevel {
  id          String @id @default(uuid(7)) @db.Uuid
  tenantId    String @map("tenant_id") @db.Uuid
  criterionId String @map("criterion_id") @db.Uuid
  position    Int
  label       String
  points      Int    @default(0)
  criterion   RubricCriterion @relation(fields: [criterionId], references: [id], onDelete: Cascade)
  @@index([criterionId, position])
  @@map("rubric_level")
}

model RubricAssessment {
  id           String   @id @default(uuid(7)) @db.Uuid
  tenantId     String   @map("tenant_id") @db.Uuid
  submissionId String   @map("submission_id") @db.Uuid
  rubricId     String   @map("rubric_id") @db.Uuid
  gradedBy     String   @map("graded_by") @db.Uuid
  gradedAt     DateTime @default(now()) @map("graded_at")
  scores       RubricCriterionScore[]
  @@unique([tenantId, submissionId, rubricId])
  @@index([tenantId, submissionId])
  @@map("rubric_assessment")
}

model RubricCriterionScore {
  id                 String  @id @default(uuid(7)) @db.Uuid
  tenantId           String  @map("tenant_id") @db.Uuid
  rubricAssessmentId String  @map("rubric_assessment_id") @db.Uuid
  criterionId        String  @map("criterion_id") @db.Uuid
  levelId            String  @map("level_id") @db.Uuid
  comment            String?
  rubricAssessment   RubricAssessment @relation(fields: [rubricAssessmentId], references: [id], onDelete: Cascade)
  @@unique([rubricAssessmentId, criterionId])
  @@map("rubric_criterion_score")
}

model AttemptSelection {
  id                  String   @id @default(uuid(7)) @db.Uuid
  tenantId            String   @map("tenant_id") @db.Uuid
  submissionId        String   @map("submission_id") @db.Uuid
  poolId              String   @map("pool_id") @db.Uuid
  selectedQuestionIds String[] @map("selected_question_ids") @db.Uuid
  drawnAt             DateTime @default(now()) @map("drawn_at")
  @@unique([tenantId, submissionId, poolId])
  @@index([tenantId, submissionId])
  @@map("attempt_selection")
}
```

New columns on the existing 017 models (added by migration, not re-declared in full here):

```prisma
// model Question  (017) — add:
//   bankItemId    String? @map("bank_item_id") @db.Uuid
//   bankVersionId String? @map("bank_version_id") @db.Uuid
//   weight        Int     @default(1)
//   type widened to include long_text | numeric | matching | fill_blank | file_upload
//   @@index([tenantId, bankItemId])

// model Assessment (017) — add:
//   negativeMarking Boolean @default(false) @map("negative_marking")
//   requireRubric   Boolean @default(false) @map("require_rubric")
//   rubricId        String? @map("rubric_id") @db.Uuid
//   poolId          String? @map("pool_id") @db.Uuid
```

## Indexes

- `bank_item(tenant_id, author_id)` + GIN `bank_item(tenant_id, tags)` — tenant-scoped tag search (FR-001).
- `bank_item_version(bank_item_id, version_number)` unique — version monotonicity + latest lookup (INV-2).
- `pool_item(pool_id, bank_item_id)` unique — explicit membership dedup.
- `rubric_criterion(rubric_id, position)` / `rubric_level(criterion_id, position)` — ordered grid fetch.
- `rubric_assessment(tenant_id, submission_id, rubric_id)` unique — one rubric grade per submission (INV-5).
- `rubric_criterion_score(rubric_assessment_id, criterion_id)` unique — one level per criterion (INV-6).
- `attempt_selection(tenant_id, submission_id, pool_id)` unique — draw fixed per attempt (INV-4).
- `question(tenant_id, bank_item_id)` — find assessments using a bank item (for re-sync / impact).

## Migration

- Adds the nine new tables (`bank_item`, `bank_item_version`, `pool`, `pool_item`, `rubric`,
  `rubric_criterion`, `rubric_level`, `rubric_assessment`, `rubric_criterion_score`,
  `attempt_selection`) and the new columns on `question`/`assessment`. Widening `question.type` is a
  no-op at the DB level (stored as text); the enforced catalog is in `validateQuestion`.
- No new append-only triggers: rubric finalize + score override write through the existing
  `AuditRecordPort` (003/019), covered by `prisma/migrations-extra/append_only.sql` already in place
  (Art. II/IX) — not re-added by this feature.
- Existing `Question`/`Submission` data is unaffected (new columns nullable / defaulted).
