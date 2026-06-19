# Contracts: Grading Workflows

**Feature ID:** `019-grading-workflows`
**Base:** `/v1` · **Tag:** `grading` · **Auth:** `JwtAuthGuard` on all routes
**Authz:** resource-scoped — actor must own the submission's course (org-admin override), enforced via
`assessments.getForAuthor`.

> All routes return a grade view: `{ submissionId, score, maxScore, status, feedback }`.
> *(inferred gap: these routes are not yet published in the OpenAPI 3.1 doc nor in `@repo/api-client` —
> see `tasks.md` G-8.)*

## POST `/v1/grading/submissions/:id/auto`
Auto-grade a received submission's objective answers (scores against correct answers). Idempotent —
re-running recomputes the same result. Returns `200` with the grade view.
- **404** submission not found (the no-grade-before-submission GATE — `NotFoundError`).
- **403** actor does not own the submission's course (`ForbiddenError`).

## POST `/v1/grading/submissions/:id/retry`
Re-run auto-grading for a stuck or changed submission. Behaviorally identical to `/auto` (idempotent
re-grade — at most one grade, no double-scoring). Returns `200` with the grade view.
- **404** submission not found.
- **403** non-owner.

## POST `/v1/grading/submissions/:id/grade`
Manually record an overall score and optional feedback (maximum defaults to the assessment's total
points when omitted). Returns `200` with the grade view.
- **Body** (`ManualGradeDto`): `{ score: int ≥ 0, maxScore?: int ≥ 0, feedback?: string ≤ 5000 }`.
- **422** validation failure (negative score, wrong type, feedback too long).
- **404** submission not found.
- **403** non-owner.

## Not shipped in this slice (source-plan routes — deferred)
- `GET /v1/grading/queue` (paginated/filtered grading queue with waiting-time/attempts).
- `GET /v1/grading/grades/:id`, `POST .../scores`, `POST .../finalize`, `POST .../regrade`,
  `POST /v1/grading/jobs/:id/retry`.
- Learner-facing `GET /v1/grades` / `GET /v1/grades/:id` (finalized-only).
- `Idempotency-Key` headers (current POSTs are deterministic re-runs).
