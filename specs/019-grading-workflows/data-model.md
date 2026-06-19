# Data Model: Grading Workflows

**Feature ID:** `019-grading-workflows`

> Grading owns **no** persistence table. A grade is recorded on the existing `Submission` row (feature
> 018), so "a submission has at most one grade" is structural rather than enforced by a separate
> uniqueness constraint.

## Entities

### Grade (logical — lives on `Submission`)
The result computed for one submission. Represented by these `Submission` fields:
- `score: Int?` — earned points.
- `maxScore: Int?` — maximum possible points (auto: sum of question points; manual: supplied or default
  to assessment total points).
- `feedback: String?` — optional free-form feedback.
- `status: String` — `submitted | grading | graded`; becomes `graded` once a grade is applied.
- `gradedAt: DateTime?`, `gradedBy: String?` (uuid) — when and by whom the grade was recorded.
- `tenantId` — every grade is scoped to exactly one organization (the submission's tenant).

## Value objects / pure domain
- **GradeResult** `{ score: number; maxScore: number }` — output of the scoring function.
- **gradeAnswers(questions, answers) → GradeResult** (pure): for each question, add its `points` to
  `maxScore`; mark correct when —
  - `mcq_single | mcq_multi | true_false`: the set of selected numeric indices equals the set of
    `correctAnswers` (order-insensitive, via `sameSet`).
  - otherwise (e.g. `short_text`): the first string response, trimmed and lower-cased, matches any
    `correctAnswers` string (trimmed, lower-cased).
  - a missing answer is treated as `[]` → incorrect.
- **totalPoints(questions) → number** (pure): sum of all question points (default manual maximum).

## Invariants
- **INV-1 No grade before submission:** a grade is applied only to an existing submission — the service
  loads the submission first and throws `NotFoundError` if absent (Art. II GATE invariant).
- **INV-2 One grade per submission:** structural — the grade is the submission's fields; re-grading
  overwrites them, never appends.
- **INV-3 Idempotent re-grade:** auto-grading is deterministic on `(questions, answers)`; re-running
  (retry) yields the same score.
- **INV-4 Tenant isolation:** the submission is loaded by `(tenantId, id)`; a grade can never cross orgs.
- **INV-5 Owner-only:** grading requires the actor to own the submission's course (org-admin override),
  enforced through `assessments.getForAuthor`.

## Domain events
- None emitted in this slice. *(Source plan specified `GradeCalculated` via the transactional outbox — not
  implemented here; deferred to a downstream subscriber, see `tasks.md` G-4.)*

## Audit
- `grade.finalized` — appended on every auto/manual grade with `{ resource: 'submission', resourceId,
  metadata: { score, maxScore } }` via the `AuditRecordPort` (Art. II/IX, append-only, hash-chained).

## Prisma models
- No grading-owned model. Relevant fields on `Submission`
  (`packages/database/prisma/schema.prisma`): `status`, `score`, `maxScore`, `feedback`, `gradedAt`,
  `gradedBy`, `tenantId`.

## Indexes
- No grading-specific index. Reuses `Submission` indexes/uniques: `@@unique([tenantId, assessmentId,
  learnerId, attemptNumber])`, `@@index([tenantId, assessmentId])`, `@@index([tenantId, learnerId])`.
