# Quickstart: Progress Tracking

**Feature ID:** `016-progress-tracking`

Demonstrates the slice end-to-end: record a lesson completion (idempotently), watch the percentage
update, reach 100, and confirm completions surface to lesson prerequisite gating.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory).
- A published course with at least one published lesson (012) and an enrolled learner (015).

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- progress
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/progress/progress.integration.test.ts`) and the invariant
suite (`progress.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped when no test DB is
configured.

## Demo over HTTP
Authenticate as the enrolled learner (obtain an access token via `/v1/auth/login`) and set
`X-Org-Id` / `Authorization` as usual.

1. Record a lesson completion — returns the recomputed progress:
   ```
   POST /v1/courses/{courseId}/lessons/{lessonId}/complete
   → 200 { "completed": 1, "total": 2, "percentage": 50, "completedLessonIds": ["..."] }
   ```
2. Re-send the same completion (simulates offline replay) — idempotent, no duplicate:
   ```
   POST /v1/courses/{courseId}/lessons/{lessonId}/complete
   → 200 { "completed": 1, ... }   # still 1; no second row, no duplicate LessonCompleted event
   ```
3. Read progress:
   ```
   GET /v1/courses/{courseId}/progress
   → 200 { "completed": 1, "total": 2, "percentage": 50, ... }
   ```
4. Complete the remaining lesson — percentage reaches 100 (the completion signal certificates gate on):
   ```
   POST /v1/courses/{courseId}/lessons/{otherLessonId}/complete
   → 200 { "completed": 2, "total": 2, "percentage": 100, ... }
   ```

## Negative paths
- Non-enrolled learner records a completion → `403` (`ProgressForbiddenError`).
- Completing an unpublished or foreign lesson → `404` (`LessonNotCompletableError`).
- A read under a different organization returns 0 completed (tenant isolation).

## Cross-module check
After step 1, lesson prerequisite gating in 012 sees the real completion (via `CompletionAdapter`):
a lesson whose prerequisite is the just-completed lesson becomes unlocked in the learner curriculum.
