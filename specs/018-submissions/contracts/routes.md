# Contracts: Submissions

**Feature ID:** `018-submissions`
**Base:** `/v1` · all routes require a bearer JWT (`JwtAuthGuard`) and resolve the actor's tenant.

> OpenAPI 3.1 is the source of truth; `@repo/api-client` is regenerated from it. Typed error envelope
> (Art. X): `{ code, message, correlationId }`.

## POST /v1/assessments/:assessmentId/submissions
Submit an attempt at an assessment. Returns **201** with the submission receipt.

- **Auth:** learner enrolled in the assessment's (published) course (enforced via 017 `getForLearner`).
- **Rate limit:** 30 requests / 60s.
- **Body** (`SubmitDto`, ValidationPipe):
  - `answers`: array (max 200) of `{ questionId: string, response: (number | string)[] }` — **required**.
  - `fileAssetIds`: array (max 20) of string (13 media asset ids) — optional.
- **Response 201:** `{ id, assessmentId, attemptNumber, status, score, maxScore, feedback, submittedAt,
  fileAssetIds }`.
- **Errors:**
  - `403` — not enrolled / not authorized for the course (from `getForLearner`).
  - `409` — `AssessmentClosedError` (past due / closed), `MaxAttemptsReachedError` (attempt limit reached,
    incl. a lost single-capture race), `FilesNotReadyError` (a referenced file is not AV-cleared).
  - `422` — answer-shape validation failure (malformed body / bounds exceeded).

## GET /v1/assessments/:assessmentId/submissions/mine
List the calling learner's own attempts at the assessment (ascending by attempt number).

- **Auth:** learner (own submissions only — tenant + learner filtered).
- **Response 200:** array of submission receipts (same shape as above).
- **Errors:** `403` not authorized.

## GET /v1/assessments/:assessmentId/submissions
List all submissions for an assessment, for grading (descending by submitted time).

- **Auth:** the assessment's course owner (instructor) or an org admin (enforced via 017 `getForAuthor`).
- **Response 200:** array of submission receipts.
- **Errors:** `403` not the course owner / not authorized.

## Notes (inferred deviations from plan)

- The plan listed `GET /v1/submissions/:id` and `GET /v1/submissions/mine`; the shipped surface is
  assessment-scoped (`/assessments/:id/submissions[/mine]`) only.
- No `Idempotency-Key` header on the submit POST — single capture is guaranteed by the DB unique
  constraint (see plan.md Complexity Tracking).
- Lists are not paginated (bounded per assessment/learner); pagination is a documented follow-up.
