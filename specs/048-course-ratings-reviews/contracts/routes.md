# Contracts: Course Ratings & Reviews — REST routes

**Feature ID:** `048-course-ratings-reviews`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and principal from the authenticated `Principal`. OpenAPI tag: `reviews`. The
`@repo/api-client` is regenerated from the emitted OpenAPI 3.1 document.

## Submit / update my review (upsert)

```
PUT /v1/courses/{courseId}/review
```

Records or updates the authenticated learner's single review of the course. Upsert on
`(tenant, course, learner)`: a repeat submission updates the existing review's star/comment and stamps
`editedAt` — it never creates a second review (FR-002). `CourseReviewed` is emitted only on first
create.

- **Auth:** authenticated learner eligible for the course (active enrollment; completion too if the org
  toggle is on — FR-003).
- **Headers:** `Idempotency-Key` (required — non-idempotent create side-effect + event).
- **Request body:** `{ "stars": 1..5, "comment"?: string }`.
- **Success:** `200 OK` (update) / `201 Created` (first review) with the review view:

```json
{ "id": "...", "stars": 5, "comment": "Great course", "state": "visible",
  "createdAt": "2026-06-20T10:00:00.000Z", "editedAt": null }
```

- **Errors:**
  - `403 Forbidden` — not eligible: no active enrollment, or completion required and not met, or course
    in another organization (`ReviewIneligibleError`, with the specific reason — FR-003/SC-004).
  - `422 Unprocessable Entity` — `stars` out of 1..5 or comment over the length cap (validation).
  - `404 Not Found` — no such course in the tenant.
  - `401 Unauthorized` — missing/invalid token.

## Delete my review

```
DELETE /v1/courses/{courseId}/review
```

Soft-deletes the authenticated author's own review; the aggregate is recomputed on the next read
(FR-010).

- **Auth:** the review's author only.
- **Success:** `204 No Content`.
- **Errors:** `404` (no own review), `401`.

## List a course's reviews (paged)

```
GET /v1/courses/{courseId}/reviews?page=&limit=
```

Returns a stable, most-recent-first page of **visible** reviews (hidden and soft-deleted excluded for
ordinary learners — FR-007), each with its rating, comment, author display, time, edited flag, and any
instructor response. A moderator may pass `?includeHidden=true` to also see hidden reviews.

- **Auth:** any member who can see the course (tenant-scoped).
- **Success:** `200 OK` — `{ items: ReviewListItem[], total, page, limit }`.
- **Errors:** `404` (course not in tenant), `401`. Cross-organization reads return nothing (SC-003).

## Read a course's rating aggregate

```
GET /v1/courses/{courseId}/rating
```

Returns the per-course aggregate: `{ average, count, distribution }`. `average` is `null` until the
course has at least the org minimum (default 5) counting reviews (FR-017); below that the count is still
returned.

- **Success:** `200 OK` — `{ "average": 4.6, "count": 23, "distribution": { "1": 0, "2": 1, "3": 2, "4": 6, "5": 14 } }`
  (or `{ "average": null, "count": 3, "distribution": {...} }` below the minimum).
- **Errors:** `404` (course not in tenant), `401`.

## Report a review

```
POST /v1/reviews/{reviewId}/report
```

Records a member's flag that a review is objectionable and surfaces it to moderators (FR-008).

- **Auth:** any member in the same organization as the review.
- **Headers:** `Idempotency-Key` (required).
- **Request body:** `{ "reason": string }`.
- **Success:** `201 Created` — `{ "id": "..." }`.
- **Errors:** `422` (reason missing/too long), `404` (review not in tenant), `401`.

## Hide / restore a review (moderator)

```
POST /v1/reviews/{reviewId}/hide
POST /v1/reviews/{reviewId}/restore
```

Hides (then can restore) a review. A hidden review is removed from ordinary learners' view and stops
counting toward the aggregate; the original content is retained (FR-009, SC-005). Each action writes an
append-only audit record naming the actor (FR-014, SC-008).

- **Auth:** moderator — the owning instructor of the course (`Course.ownerId`) or an org-admin, via
  `PolicyService.canManageResource` (D6).
- **Success:** `200 OK` — `{ "id": "...", "state": "hidden" | "visible" }`.
- **Errors:** `403` (not a moderator — `ReviewModerationForbiddenError`), `404` (review not in tenant),
  `409` (hide an already-hidden / restore an already-visible — `ReviewStateConflictError`), `401`.

## Respond to a review (moderator)

```
POST /v1/reviews/{reviewId}/response
```

Posts the single instructor/admin response attached to a review (FR-011). A learner posing as the
instructor is refused (SC-007). At most one response per review.

- **Auth:** moderator (owning instructor or org-admin), as above.
- **Headers:** `Idempotency-Key` (required).
- **Request body:** `{ "body": string }`.
- **Success:** `201 Created` — `{ "id": "...", "body": "...", "responderId": "..." }`.
- **Errors:** `403` (learner / not a moderator), `409` (a response already exists —
  `ResponseAlreadyExistsError`), `422` (body missing/too long), `404` (review not in tenant), `401`.

## Internal ports & events (non-HTTP)

- **`RatingProjectionPort`** — supplies 014 (catalog) with a tenant-scoped per-course
  `CourseRatingAggregate` for course cards and detail (`average`/`count`/`distribution`, average
  suppressed below the org minimum). Implemented by `RatingProjectionAdapter` over the read-side
  `GROUP BY`. No cross-organization exposure (FR-005, SC-003).
- **`RatingSignalPort`** — supplies 047 (search ranking) with the per-course rating *signal*: the
  average and count, reported **neutral (absent), not zero,** when a course is unrated or below the org
  minimum (FR-006, SC-006). This feature owns only the signal; 047 owns the blend against relevance and
  recency.
- **`CourseReviewed`** (outbox event) — payload `{ reviewId, courseId, learnerId, stars }`, emitted on
  first review create through the 003 transactional outbox; single owner; consumed by notifications
  (021/033) as a follow-up (FR-015).
- **Config (read, not a route):** `OrganizationPolicySetting` keys `reviews.require_completion`
  (eligibility toggle, D2) and `reviews.min_for_average` (default 5, D4).

## Deferred (not in this release)

- A cross-course moderation queue endpoint listing all open `ReviewReport`s (only the report record + a
  per-review fetch are built here).
- A persisted/denormalized rating projection endpoint and any rating cache (Art. VIII follow-up — D3).
- Helpful-votes, alternate review sort orders, and per-review edit history.
