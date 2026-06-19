# Research: Submissions

**Feature ID:** `018-submissions`

Key decisions and the alternatives considered, grounded in the shipped implementation.

## D1 — Single capture: DB unique constraint vs Redis Idempotency-Key
**Decision:** Enforce one-submission-per-attempt with `@@unique(tenant, assessment, learner,
attemptNumber)` plus an attempt count; a lost insert race is caught and mapped to
`MaxAttemptsReachedError`.
**Why:** The database is the single source of truth and is race-safe under deadline bursts (Art. VIII —
Redis is never authoritative for an invariant). The attempt number is derived from `countAttempts`, so
re-submitting simply hits the limit rather than creating a duplicate.
**Rejected:** A Redis-keyed `Idempotency-Key` dedup store — adds a second source of truth for an
invariant Postgres already guarantees.

## D2 — Answer storage: JSON columns vs normalized child tables
**Decision:** Store `answers` and `fileAssetIds` as JSON columns on `submission`.
**Why:** Answers are written once and read as a whole per submission, and are immutable after submit, so
there is no query or integrity benefit to `captured_answer` / `file_answer` tables.
**Rejected:** Normalized child tables (named in the plan) — extra joins and migration surface with no
consumer that queries an individual answer.

## D3 — No-grade-before-exists guarantee (Art. II)
**Decision:** Grading is a load-then-grade operation: `applyGrade` fetches the submission by id and
raises `NotFoundError` if it is absent; only an existing aggregate can transition to `graded`.
**Why:** Makes the sacrosanct invariant structural rather than a checked precondition — 019 grading
physically cannot grade a non-existent attempt.
**Rejected:** Letting grading create-or-update a submission — would allow a graded record with no real
attempt behind it.

## D4 — File answers gated through the 013 media availability port
**Decision:** Before persisting, query the media port for any unavailable file ids; refuse with
`FilesNotReadyError` if any are not AV-cleared.
**Why:** Keeps the AV-clean rule a hard gate (FR-008 / SC-004) and keeps file bytes out of the API.
**Rejected:** Trusting the client-supplied asset id — would let an un-scanned/quarantined file become an
answer.

## D5 — Read surface scoped to the assessment
**Decision:** Reads are `mine` (learner's own) and the grader list (course-owner only via
`getForAuthor`); no bare `GET /submissions/:id`.
**Why:** Submissions are only ever consumed in an assessment's context; a standalone by-id read had no
caller and would need its own ownership scoping.
**Rejected:** A generic by-id route — speculative surface with no consumer.

## D6 — Late/resubmission policy left at a safe default
**Decision:** On-time-only (a closed assessment is refused) and maximum-attempts as configured on the
assessment; both flagged [NEEDS CLARIFICATION] in the spec.
**Why:** The source prompt left late policy and latest-vs-highest counting open; a conservative default
avoids silently accepting late or extra attempts.
**Rejected:** Inventing a grace window / penalty model — not in the source requirements.

## Cross-feature dependencies
- **017** assessments — `getForLearner` (published + enrolled + attempt rules + `closed`), `getForAuthor`
  (grader authorization).
- **013** media — `MediaAvailabilityAdapter.unavailable` for the AV-clean gate.
- **003** jobs — `appendToOutbox` for `SubmissionReceived` / `GradeCalculated`.
- **001** platform — typed errors, rate limit, audit port (`submission.received`).
- **019** grading — consumes `rawById` / `applyGrade` (downstream owner of `SubmissionReceived`).
