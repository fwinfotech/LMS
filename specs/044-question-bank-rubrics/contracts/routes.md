# Contracts: Question Banks & Rubric Grading — REST routes

**Feature ID:** `044-question-bank-rubrics`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and actor from the authenticated principal. Authoring + rubric grading routes additionally
require the actor to be the owning instructor or an org-admin (resource-scoped via `CoursesService.get` /
a tenant-scoped ownership check) — otherwise `403`. Non-idempotent POSTs that create a durable resource
(rubric, bank version) carry an `Idempotency-Key`. OpenAPI tags: `question-bank`, `rubrics`, `grading`,
`assessments`. Error bodies use the platform's machine-readable `{ code, message, correlationId, … }`
shape (Art. X).

---

## Question bank

### Create a bank item
```
POST /v1/question-bank/items
```
Creates an org-scoped bank item with its first version. **Auth:** owner/admin.
**Idempotency-Key:** required (creates a durable resource).
- **Request:** `{ type, prompt, options?, correctAnswers?, points?, tags? }`.
- **Success:** `201 Created` → `{ id, currentVersion: { versionNumber, type, prompt, points }, tags }`.
- **Errors:** `422` `ValidationFailedError` (invalid per-kind key), `401`.

### Edit a bank item (new version)
```
POST /v1/question-bank/items/{itemId}/versions
```
Appends a new immutable version (FR-004). **Auth:** owner/admin. **Idempotency-Key:** required.
- **Request:** `{ type, prompt, options?, correctAnswers?, points? }`.
- **Success:** `201 Created` → the new `{ versionNumber, … }`. Emits `BankItemVersioned`.
- **Errors:** `422` validation, `404` `NotFoundError` (no such item in this org), `401`.

### Update tags
```
PATCH /v1/question-bank/items/{itemId}
```
- **Request:** `{ tags: string[] }`. **Success:** `200 OK`. **Errors:** `404`, `422`, `401`.

### Search the bank
```
GET /v1/question-bank/items?tag=&q=&page=&pageSize=&sort=
```
Tenant- and tag-filtered, paginated/sorted (Art. X). Never returns another org's items (FR-002/SC-008).
- **Success:** `200 OK` → `{ items: BankItemListView[], page, pageSize, total }`.
- **Errors:** `401`.

### Delete a bank item
```
DELETE /v1/question-bank/items/{itemId}
```
Soft-delete (Art. IX). Snapshots already copied into assessments are unaffected (FR-004).
- **Success:** `204 No Content`. **Errors:** `404`, `401`.

---

## Bank → assessment

### Add banked items to a draft assessment (snapshot)
```
POST /v1/assessments/{assessmentId}/questions/from-bank
```
Copies the current version of each banked item into new `Question` rows on the **draft** assessment
(snapshot-on-add, FR-003/004). **Auth:** course owner/admin.
- **Request:** `{ bankItemIds: string[] }`.
- **Success:** `200 OK` → the author view of the assessment (with the new snapshot questions).
- **Errors:**
  - `409` `CannotEditPublishedAssessmentError` — assessment is published.
  - `404` `NotFoundError` — assessment or a bank item not found in this org.
  - `401`.

### Re-sync a snapshot to the latest bank version
```
POST /v1/assessments/{assessmentId}/questions/{questionId}/resync
```
Re-copies the latest `BankItemVersion` onto the snapshot question, **draft only** (FR-004).
- **Success:** `200 OK` → updated author view.
- **Errors:**
  - `409` `CannotEditPublishedAssessmentError` — published assessment retains its snapshot.
  - `422` `ValidationFailedError` — the question is not bank-linked.
  - `404`, `401`.

---

## Pools (assessment section)

### Configure the pool section
```
PUT /v1/assessments/{assessmentId}/pool-section
```
Backs a section by a pool (tag or explicit item set) drawing N (FR-005). **Auth:** course owner/admin.
- **Request:** `{ poolId, drawCount }` (or `{ selectorTag, drawCount }` to create+attach inline).
- **Success:** `200 OK` → `{ poolId, drawCount, eligibleCount }`.
- **Errors:**
  - `409` `PoolShortfallError` — `eligibleCount < drawCount`; body includes `{ eligibleCount, drawCount }`
    (FR-006/SC-003).
  - `409` `CannotEditPublishedAssessmentError`.
  - `422`, `404`, `401`.

### Remove the pool section
```
DELETE /v1/assessments/{assessmentId}/pool-section
```
- **Success:** `204 No Content`. **Errors:** `404`, `401`.

> The per-attempt draw itself is **not** a separate HTTP route — it is performed internally by
> `PoolService.drawForAttempt` at submission/attempt start (FR-007) and surfaced through the existing
> 017 take view (`GET /v1/assessments/{id}/take`), which now resolves the pool section to this attempt's
> `AttemptSelection`. The take view continues to withhold all answer keys (FR-010).

---

## Rubrics

### Create a rubric
```
POST /v1/rubrics
```
Creates a reusable rubric grid (criteria × levels). **Auth:** owner/admin. **Idempotency-Key:** required.
- **Request:** `{ name, criteria: [{ label, weight?, levels: [{ label, points }] }] }`.
- **Success:** `201 Created` → the rubric with ids.
- **Errors:** `422` (no criteria / a criterion with no levels), `401`.

### Read / list / update / delete a rubric
```
GET    /v1/rubrics/{rubricId}
GET    /v1/rubrics?page=&pageSize=
PUT    /v1/rubrics/{rubricId}      # replace grid (owner/admin)
DELETE /v1/rubrics/{rubricId}      # soft-delete
```
- **Errors:** `404`, `422`, `401`. List is tenant-scoped + paginated (Art. X).

### Attach a rubric
```
POST /v1/assessments/{assessmentId}/rubric            # body { rubricId, requireRubric? }
POST /v1/assessments/{assessmentId}/questions/{questionId}/rubric   # body { rubricId }
```
Attaches a rubric to an assessment or a question; `requireRubric` mandates it for subjective items
(FR-018). **Auth:** course owner/admin.
- **Success:** `200 OK`. **Errors:** `404`, `422`, `401`.

---

## Grading (extends 019)

### Rubric grade a submission
```
POST /v1/grading/submissions/{submissionId}/rubric-grade
```
Finalizes a rubric grade by selecting one level per criterion (FR-013); computes the weighted earned score
(`scoreRubric`) and writes it to the submission via the existing `applyGrade` path. **Auth:** course
owner/admin (via `AssessmentsService.getForAuthor`). Idempotent on `(submission, rubric)` — re-grading
overwrites, never appends (FR-016); a re-send with the same selections yields the same unchanged grade
(SC-007), so no `Idempotency-Key` header is required.
- **Request:** `{ rubricId, selections: [{ criterionId, levelId, comment? }] }`.
- **Success:** `200 OK` → `{ submissionId, score, maxScore, status: "graded", feedback }`.
- **Errors:**
  - `409` `RubricIncompleteError` — not every criterion has exactly one level.
  - `403` `ForbiddenError` — actor does not own the submission's course.
  - `404` `NotFoundError` — submission or rubric not found in this org (also enforces no-grade-before-
    submission, Art. II).
  - `422` — a selection references a level not belonging to its criterion.
  - `401`.

### Auto-grade (existing route, behavior changed)
```
POST /v1/grading/submissions/{id}/auto      # and /retry (alias)
```
Unchanged route/contract from 019, but now scores via per-kind **partial credit** (`scoreQuestion`)
instead of all-or-nothing (FR-011): multiple-select / matching / multi-blank earn proportional points,
numeric is full-or-zero within tolerance/range, and `long_text`/`file_upload` are skipped (human-graded).
Negative marking applies only when the assessment opts in. Still idempotent (FR-016).

---

## Internal contracts (non-HTTP)

- **`scoreQuestion(question, response, { negativeMarking }) → number | null`** (pure, domain) — per-kind
  partial credit; `null` for human-graded kinds. Replaces 019's all-or-nothing correctness branch inside
  `gradeAnswers`.
- **`scoreRubric(rubric, criterionScores) → { score, maxScore }`** (pure, domain) — weighted level sum
  consumed by `GradingService.rubricGrade`.
- **`PoolService.drawForAttempt(tenantId, submissionId, poolId)`** — raw-SQL `ORDER BY random() LIMIT n`
  draw, persisted once to `AttemptSelection`; consumed by the 017 take view and 018 submit path.
- **Events** (via the 003 outbox, single-owner): `BankItemVersioned` `{ bankItemId, versionId,
  versionNumber }`; `RubricGradeFinalized` `{ submissionId, rubricId, score, maxScore }`.
- **Audit** (via `AuditRecordPort`, append-only/hash-chained, Art. II/IX): `rubric.finalized` and
  `grade.overridden` with `{ resource: 'submission', resourceId, metadata: { score, maxScore } }` (FR-017).
- **Config:** assessment flags `negativeMarking` (default false) and `requireRubric` (default false).

## Deferred (not in this release)

- A learner-facing endpoint returning the chosen rubric levels + comments as post-grade feedback (data is
  captured; the read view ships with the web surface).
- Multi-section pools and per-section ordering/weighting.
- A bulk "find assessments impacted by this bank edit" report and a `BankItemDeprecated` event.
- Per-question negative marking and `fill_blank` normalization options. *(inferred)*
