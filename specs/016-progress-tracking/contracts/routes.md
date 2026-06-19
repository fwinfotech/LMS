# Contracts: Progress Tracking — REST routes

**Feature ID:** `016-progress-tracking`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and learner from the authenticated principal. OpenAPI tag: `progress`.

## Record a lesson completion

```
POST /v1/courses/{courseId}/lessons/{lessonId}/complete
```

Records (idempotently) that the authenticated learner completed the lesson, then returns the recomputed
course progress. Safe to call repeatedly and from offline replay — a second call for the same
`(learner, lesson)` is a no-op and emits no duplicate `LessonCompleted` event.

- **Auth:** authenticated learner; records only their own progress.
- **Request body:** none (path params only).
- **Success:** `200 OK` with the recomputed `CourseProgress`:

```json
{
  "completed": 1,
  "total": 2,
  "percentage": 50,
  "completedLessonIds": ["<lessonId>"]
}
```

- **Errors:**
  - `403 Forbidden` — the learner is not enrolled in the course (`ProgressForbiddenError`).
  - `404 Not Found` — the lesson is not a published, non-deleted lesson of the course
    (`LessonNotCompletableError`).
  - `401 Unauthorized` — missing/invalid token.

*(No `Idempotency-Key` header required — the operation is naturally idempotent on
`(tenant, learner, lesson)`. There is no 409/422 path for this route. (inferred))*

## Read course progress (own)

```
GET /v1/courses/{courseId}/progress
```

Returns the authenticated learner's computed progress for the course (count completed, total countable,
whole-number percentage, completed lesson ids). Computed on read, so it always reflects the current set
of published lessons.

- **Auth:** authenticated learner; reads only their own progress.
- **Success:** `200 OK` with `CourseProgress` (same shape as above).
- **Errors:** `401 Unauthorized` — missing/invalid token. *(Returns a zero/partial progress object for
  a course with no completions; does not 404 on an unknown course. (inferred))*

## Internal completion signal (not an HTTP route)

`ProgressService.computeFor(tenantId, learnerId, courseId)` exposes the same `CourseProgress` for an
explicit learner. It is the authoritative completion signal consumed in-process by certificate issuance
(020, which gates on `percentage == 100`) and by lesson prerequisite gating (012, via
`CompletionAdapter`). Not exposed over HTTP.

## Deferred (not in this release)

Per the source plan but not built here: a paginated cross-course progress overview, a resume-point
endpoint, an offline-batch ingestion endpoint, and an instructor/admin read of a course's learner
progress. (inferred)
