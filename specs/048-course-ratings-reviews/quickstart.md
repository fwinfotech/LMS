# Quickstart: Course Ratings & Reviews

**Feature ID:** `048-course-ratings-reviews`

Demonstrates the slice end-to-end: an eligible learner submits a review (and re-submits to prove the
one-per-learner upsert), the aggregate suppresses then reveals the average at the org minimum, a review
is reported / hidden / restored with the aggregate moving in step, an instructor responds, and
cross-organization reads return nothing.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory).
- A published course (011) with an owning instructor, and an enrolled learner (015). For the
  completion-required path, the learner has reached 100% (016).

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- reviews
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/reviews/reviews.integration.test.ts`) and the invariant
suite (`reviews.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped
(`describe.skipIf(!hasTestDb)`) when no test DB is configured.

## Demo over HTTP
Authenticate as the enrolled learner (obtain an access token via `/v1/auth/login`) and set
`Authorization` as usual; supply an `Idempotency-Key` on the write POST/PUT calls.

1. Submit a review — returns the created review:
   ```
   PUT /v1/courses/{courseId}/review
   { "stars": 5, "comment": "Great course" }
   → 201 { "id": "...", "stars": 5, "state": "visible", "editedAt": null }
   ```
2. Re-submit (change the rating) — upsert, no second review:
   ```
   PUT /v1/courses/{courseId}/review
   { "stars": 4, "comment": "Still good" }
   → 200 { "id": "<same id>", "stars": 4, "editedAt": "..." }   # count unchanged (SC-001)
   ```
3. Read the aggregate — below the org minimum (default 5), the average is suppressed:
   ```
   GET /v1/courses/{courseId}/rating
   → 200 { "average": null, "count": 1, "distribution": { ... "4": 1 } }
   ```
   After 5+ counting reviews exist, the same call returns a numeric `average` (FR-017).
4. List reviews — visible-only, most-recent-first:
   ```
   GET /v1/courses/{courseId}/reviews?page=1&limit=20
   → 200 { "items": [ { "stars": 4, "comment": "Still good", "response": null, ... } ], "total": 1, ... }
   ```
5. Another member reports the review:
   ```
   POST /v1/reviews/{reviewId}/report   { "reason": "spam" }   → 201 { "id": "..." }
   ```
6. As the owning instructor (or org-admin), hide it — it leaves the listing and stops counting:
   ```
   POST /v1/reviews/{reviewId}/hide   → 200 { "id": "...", "state": "hidden" }
   GET  /v1/courses/{courseId}/rating → 200 { "average": null, "count": 0, ... }   # within 5s, SC-005
   ```
   An append-only audit record is written naming the acting instructor (SC-008).
7. Restore it — it counts again:
   ```
   POST /v1/reviews/{reviewId}/restore → 200 { "id": "...", "state": "visible" }
   ```
8. As the instructor, post the single response:
   ```
   POST /v1/reviews/{reviewId}/response   { "body": "Thanks for the feedback!" }
   → 201 { "id": "...", "body": "Thanks for the feedback!", "responderId": "<instructor>" }
   POST /v1/reviews/{reviewId}/response   { "body": "again" }   → 409 (one response per review)
   ```

## Negative paths
- A learner with no active enrollment submits a review → `403` (`ReviewIneligibleError`, reason named).
- With `reviews.require_completion` on, an enrolled-but-incomplete learner submits → `403` (reason:
  completion required).
- `stars` outside 1..5, or an over-long comment → `422`.
- A **learner** tries to respond as the instructor → `403` (SC-007).
- A non-moderator tries to hide a review → `403` (`ReviewModerationForbiddenError`).
- A read under a different organization returns no reviews and a zero/absent aggregate (SC-003).

## Cross-module check
- Catalog (014) reads the per-course aggregate via `RatingProjectionPort` and shows stars + count on the
  course card/detail (average appears once the minimum is met).
- Search ranking (047) reads `RatingSignalPort`: a better-rated course ranks no lower than a
  comparably-matching poorer-rated one, while an unrated / sub-threshold course is treated as **neutral,
  not zero** (SC-006).
- Notifications (021/033) can subscribe to the `CourseReviewed` outbox event to inform the instructor
  (follow-up; the event is the contract).
