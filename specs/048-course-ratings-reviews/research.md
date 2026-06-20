# Research: Course Ratings & Reviews

**Feature ID:** `048-course-ratings-reviews`

Brief record of the key decisions made designing the slice, and the alternatives weighed. Several
entries note where the design narrows the prompt to the constitution's Definition of Done and the
spec's fixed Clarifications.

## Decisions

### D1 — One review per learner per course, enforced by a unique index + upsert
**Chosen:** `@@unique([tenantId, courseId, learnerId])` on `CourseReview`; `submitReview` upserts —
a repeat submission updates the existing row's star/comment/`editedAt` rather than inserting a second
(FR-002, SC-001). **Alternative:** a "load-then-insert-if-absent" check in the service.
**Why:** the unique index is the race-safe source of truth — a check-then-insert has a TOCTOU window
under concurrent/retried submits; the upsert is single-round-trip and idempotent. This mirrors 016's
P2002-swallow / 015's "lost-the-unique-race → return the winner" pattern already in the codebase. The
`CourseReviewed` event is emitted **only on first create** (not on update) so re-rating does not
re-notify.

### D2 — Eligibility checked at review time against the access authority, with a per-org completion toggle
**Chosen:** at submit, call `EnrollmentsService.isEnrolled(tenantId, learnerId, courseId)`; if the org
setting `reviews.require_completion` is on, additionally require
`ProgressService.computeFor(...).percentage === 100` (FR-003, Clarifications). Default is
enrollment-only. **Alternative:** snapshot eligibility once (e.g. at enrollment) and trust it later.
**Why:** the spec fixes eligibility as checked *at the moment of review* via the platform access
authority; both 015 (`isEnrolled`) and 016 (`computeFor`) are already exported in-process and used this
way by other modules. Reading the toggle from the existing `OrganizationPolicySetting` store avoids a
new config aggregate. Ineligible submits raise `ReviewIneligibleError` → 403 with a specific reason
(SC-004).

### D3 — Rating aggregate is computed on read, not stored
**Chosen:** `getRating` runs a tenant-scoped raw-SQL `GROUP BY star` over **counting** reviews
(`state='visible'`, `deletedAt IS NULL`) → `{ average, count, distribution[1..5] }` (FR-004).
**Alternative:** a persisted `RatingAggregate` row recomputed by a job on every review state change.
**Why:** computing on read keeps the aggregate always-consistent with the counting set immediately
after add/edit/hide/restore/delete (SC-002, SC-005) with no recompute job and no cache-invalidation
surface; the read is a single indexed group-by within the p95 budget. The aggregate is exposed behind
`RatingProjectionPort`, so a denormalized/cached projection can be added later for catalog-card volume
(Art. VIII) without touching callers.

### D4 — Public average suppressed below a per-org minimum (default 5)
**Chosen:** `getRating` returns `average: null` when `count < reviews.min_for_average` (default 5,
per-org via `OrganizationPolicySetting`); the count may still be returned, and `RatingSignalPort`
reports a **neutral** (absent) rating below the threshold so 047 never boosts or penalizes it
(FR-006, FR-017, SC-006). **Alternative:** always expose the raw average. **Why:** the spec fixes that
a single rating must not define a course; suppressing the average below the minimum is the
org-tunable rule, and treating sub-threshold (and unrated) courses as *neutral* — not zero — is exactly
what FR-006/SC-006 require of the search signal.

### D5 — Moderation: hide/restore via a `state` column, originals retained; reports are a separate record
**Chosen:** `CourseReview.state` ∈ `visible | hidden`; hiding flips `state` (original content retained,
FR-009), excludes the review from learner reads and from the counting aggregate, and writes an audit
record; restore reverses it. `ReviewReport` is its own row (reporter, reason, time) surfaced to
moderators (FR-008). **Alternative:** soft-delete on hide. **Why:** hide must be *reversible* and must
*retain* the original (SC-005), which a soft-delete (author-deletion semantics) conflates; a distinct
`state` keeps "hidden by moderator" separate from "deleted by author" (`deletedAt`). This is the
moderation pattern 022 deferred (its FR-011…FR-014); this slice is the first to deliver it.

### D6 — Moderator authority = owning instructor or org-admin, via `PolicyService.canManageResource`
**Chosen:** hide/restore/respond authorize through `PolicyService.canManageResource(actor, { tenantId,
ownerId: course.ownerId })` — super-admin anywhere, org-admins in-org, the course's owning instructor
for their own course (FR-009/FR-011). A learner attempting to respond is refused (SC-007).
**Alternative:** a bespoke role check in the controller. **Why:** authorization must live in the
application layer (Art. V) and the platform already has the exact ability (`canManageResource` keys on
the resource `ownerId`, which for a course is `Course.ownerId`); reusing it keeps one authorization
source of truth.

### D7 — At-most-one instructor response per review, enforced by a unique index
**Chosen:** `ReviewResponse` with `@@unique([reviewId])`; a second response raises
`ResponseAlreadyExistsError` → 409 (FR-011). **Alternative:** allow multiple responses / overwrite.
**Why:** the spec fixes "a single response attached to a review"; the unique index makes it a hard
invariant and gives a clean 409 conflict rather than silent overwrite.

### D8 — `CourseReviewed` event via the 003 outbox; no other events
**Chosen:** emit `CourseReviewed` (`{ reviewId, courseId, learnerId, stars }`, no comment body) through
`appendToOutbox` in the same tx as the first create (FR-015, Art. XIV). **Alternative:** also emit
review-edited / review-hidden events, or call notifications directly. **Why:** the spec makes the new-
review event the only contract (notification wiring is a 021/033 follow-up); producing events with no
consumer adds outbox surface for no benefit, and direct cross-feature calls are forbidden (Art. XIV).
Hide/restore/delete are captured by audit (D5), not by outbox events, since no subscriber needs them.

### D9 — Reviews retained when access ends; erasure only via DPDP crypto-shred
**Chosen:** unenrollment/refund does **not** delete or stop-counting a review (FR-016); only an authored
DPDP erasure request crypto-shreds the author attribution per the inherited Definition of Done (Art.
VI), leaving the rating counting toward the aggregate. **Alternative:** withdraw the review when access
ends. **Why:** the Clarifications fix the review as a tenant-owned content record reflecting genuine
lived experience; access ending is orthogonal to feedback validity. No eligibility re-check runs on
read, only at submit (D2), so a later access change never silently drops a counting review.

### D10 — Content validated at the boundary with class-validator caps
**Chosen:** comment/response bodies validated by `class-validator` DTOs (length caps, trimmed,
non-empty where required) under the global `ValidationPipe` (whitelist + forbidNonWhitelisted), star
bounded `Min(1)`/`Max(5)` (FR-012, Art. XVIII). **Alternative:** Zod boundary. **Why:** these are
*internal* authenticated payloads, for which the constitution mandates `ValidationPipe`/class-validator;
Zod is reserved for untrusted external payloads (webhooks/CRS). Matches 022's content-cap approach.

## Open follow-ups (carried, not blocking)
- A denormalized/cached `RatingProjection` (or materialized aggregate) if catalog-card read volume
  outgrows the per-request `GROUP BY` (D3, Art. VIII).
- The instructor "your course was reviewed" notification, delivered by 021/033 subscribing to
  `CourseReviewed` (D8, FR-015).
- A moderation queue/admin surface that lists open `ReviewReport`s across courses (only the report
  record + a per-review fetch are built here).
- Helpful-vote / review sorting beyond most-recent, and per-review edit history, if product asks.
