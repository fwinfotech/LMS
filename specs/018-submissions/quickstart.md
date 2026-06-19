# Quickstart: Submissions

**Feature ID:** `018-submissions`

Run and demo the submission slice end-to-end: enroll a learner, take an assessment, submit, and observe
single-capture + the attempt limit + the `SubmissionReceived` event ready for grading.

## Prerequisites
- Local Postgres reachable (see memory `local-postgres-db-tests`): `TEST_DATABASE_URL` set.
- Stack built: `pnpm turbo run build`.
- Features 011/012 (course + lesson), 015 (enroll), 017 (assessment) available — the test harness wires
  these services directly.

## Run the invariant suite (fastest proof)
```
pnpm --filter @repo/api test -- submission.invariant
# or as part of the gate:
pnpm test:invariants:gate
```
This exercises: single capture + attempt limit, no-grade-before-exists, AV-gated file refusal, and
cross-tenant invisibility.

## Demo over HTTP
1. Start the API: `pnpm --filter @repo/api start` (boots NestJS on `/v1`).
2. As an instructor: create + publish a course, create + publish an assessment with one question (017).
3. As a learner: enroll in the course (`POST /v1/courses/:id/enroll`).
4. Submit the attempt:
   ```
   POST /v1/assessments/:assessmentId/submissions
   Authorization: Bearer <learner JWT>
   { "answers": [{ "questionId": "<qid>", "response": [1] }] }
   ```
   → `201` with `{ status: "submitted", attemptNumber: 1, ... }`.
5. Submit again (same learner, attempt limit 1) → `409 MaxAttemptsReachedError` (single capture).
6. Try a file answer with an un-cleared asset id → `409 FilesNotReadyError`.
7. Review your attempts: `GET /v1/assessments/:assessmentId/submissions/mine` → your single submission.
8. As the course owner: `GET /v1/assessments/:assessmentId/submissions` → all attempts for grading.

## Observe the event
The submit transaction appends a `SubmissionReceived` row to the outbox; the worker dispatches it for
019 grading / 021 notifications to consume. The submission exists before any grade can be applied —
`applyGrade` on a missing id is refused (`NotFoundError`).
