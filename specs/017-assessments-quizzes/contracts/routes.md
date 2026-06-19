# Contracts: Assessments & Quizzes (REST `/v1`)

**Feature ID:** `017-assessments-quizzes`
All routes require authentication (`JwtAuthGuard`) and act in the caller's tenant. OpenAPI tag:
`assessments`. Author routes require course ownership/admin; the take route requires enrollment.

> Errors are machine-readable codes with correlation IDs (Art. X). Status mapping below reflects the
> shared-kernel error → HTTP translation: `ValidationFailedError` → **422**, `ForbiddenError` → **403**,
> `NotFoundError` → **404**.

## Authoring

### POST `/v1/courses/{courseId}/assessments`  → 201
Create a draft assessment for a course you own.
- Body: `{ title: string (1..200) }`
- Returns author view `{ id, courseId, title, dueAt, timeLimitMinutes, maxAttempts, shuffle, published, questions[] }`.
- Errors: **403** not the course owner/admin; **422** invalid title.

### GET `/v1/courses/{courseId}/assessments`  → 200
List assessments for a course you own.
- Returns `[{ id, title, published, questionCount, dueAt }]`.
- Errors: **403** not the course owner/admin.

### PATCH `/v1/assessments/{id}`  → 200
Update title and/or attempt rules + deadline.
- Body (all optional): `{ title?, dueAt? (ISO-8601 | null), timeLimitMinutes? (>=0 | null), maxAttempts? (>=1), shuffle? }`
- Returns author view.
- Errors: **403** not owner; **404** not found; **422** invalid bounds (e.g. maxAttempts < 1, negative time limit).

### PUT `/v1/assessments/{id}/questions`  → 200
Replace the full ordered question set (draft only). IDs are preserved when supplied and still present.
- Body: `{ questions: [{ id?, type, prompt (<=2000), options?, correctAnswers?, points? (0..1000) }] }` (≤200 items)
- `type` ∈ `mcq_single | mcq_multi | true_false | short_text`.
- Returns author view.
- Errors: **403** not owner; **404** not found; **422** unknown type, choice with no valid correct
  option, mcq_single not exactly one answer, true_false answer not 0/1, short_text no acceptable answer,
  or **edit-while-published** (`CannotEditPublishedAssessmentError`).

### POST `/v1/assessments/{id}/publish`  → 200
Publish a draft (idempotent; re-publishing a published assessment is a no-op). Writes audit
`assessment.published` on first publish.
- Returns author view.
- Errors: **403** not owner; **404** not found; **422** publish-without-questions
  (`AssessmentNotPublishableError`).

### POST `/v1/assessments/{id}/unpublish`  → 200
Return a published assessment to draft so questions can be edited again.
- Returns author view.
- Errors: **403** not owner; **404** not found.

### GET `/v1/assessments/{id}`  → 200
Author view of a single assessment (includes `correctAnswers`).
- Errors: **403** not owner; **404** not found.

## Learner take

### GET `/v1/assessments/{id}/take`  → 200
Take view for an enrolled learner of a published assessment. **Correct answers are stripped.**
- Returns `{ id, courseId, title, dueAt, timeLimitMinutes, maxAttempts, closed (dueAt passed?), questions: [{ id, position, type, prompt, options, points }] }`.
- Errors: **404** assessment not found or not published; **403** not enrolled in the course.

## Deferred (owned by later features)
- `POST /v1/assessments/{id}/attempts` (start, Idempotency-Key), `GET`/`PATCH` attempt answers,
  `POST` attempt finish, with typed 409s (deadline-passed, no-attempts-remaining) — **deferred to
  018-submissions**. *(inferred)*
