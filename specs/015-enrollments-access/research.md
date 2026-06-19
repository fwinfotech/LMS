# Research: Enrollments & Access

**Feature ID:** `015-enrollments-access`

Key decisions resolving the source-prompt `[NEEDS CLARIFICATION]` markers and shaping the build.

## D1 — Idempotency mechanism (FR-005, SC-003)
- **Decision:** Guarantee at-most-one enrollment per learner-course with `@@unique([tenantId, courseId,
  learnerId])`. On enroll, find the existing row and `reactivate` it (no-op if already active); if a
  concurrent create loses the unique race, catch the constraint violation and return the race winner.
- **Alternatives rejected:** an `Idempotency-Key` header + Redis dedup store (the source plan's option) —
  the natural key already enforces uniqueness durably and survives races without an extra dependency; a
  read-then-insert without the constraint (not race-safe).

## D2 — Eligibility & the entitlement gate (FR-004, FR-006)
- **Decision:** Eligibility at enroll time = course exists + is `published` + is in the actor's tenant
  (via `CourseLookupPort.isPublished`), then the 008 `EntitlementPort.isAllowed(tenant, learner, courseId)`
  is consulted with **default-allow** (`DefaultEntitlementAdapter`). Feature 029 (billing) fills the port
  so paid courses can deny; until then every course is permitted. Denial → `EntitlementDeniedError` (403),
  not-enrollable → `CourseNotEnrollableError` (404).
- **Alternatives rejected:** baking billing/paywall logic into this feature (would invert the dependency
  and couple enrollment to billing); failing closed by default (would block all enrollment before paid
  rules exist, contradicting FR-006).

## D3 — Access decision exposure (FR-008)
- **Decision:** Expose access as an in-process port, `EnrollmentsService.isEnrolled(...)`, exported by the
  module and consumed by content/progress features (012/016). Enrollment is the single authority; other
  features never re-derive access.
- **Alternatives rejected:** a public `/access` REST route (no external consumer; an in-process call is
  faster and keeps the authority internal); each feature re-querying enrollment rows (duplicates the rule).

## D4 — Routes shape (FR-001/002/007/009)
- **Decision:** Verb-on-course routes — `POST /v1/courses/:id/enroll`, `POST /v1/courses/:id/withdraw`,
  `GET /v1/me/enrollments`. A single optional `learnerId` body field switches between self and
  admin/owning-instructor action.
- **Alternatives rejected:** the source plan's fuller REST surface (`POST /v1/enrollments`, batch
  `/courses/:id/enrollments`, course-roster `GET`, `DELETE /v1/enrollments/:id`) — those add endpoints
  with no MVP consumer; the roster and batch land with the admin/web experience features.

## D5 — Status model & withdraw semantics (FR-007)
- **Decision:** Two statuses, `active` and `withdrawn`. Withdraw flips status + sets `withdrawnAt`
  (history preserved, never deleted); re-enroll reactivates the same row with a fresh `enrolledAt`. Access
  (`isActive`) is false the instant withdraw commits (SC-005).
- **Alternatives rejected:** hard-deleting on unenroll (loses history, breaks audit/reporting); a separate
  status per origin/lifecycle (no requirement at launch).

## D6 — Event emission (FR-010, SC-008)
- **Decision:** Emit `LearnerEnrolled` (on enroll and reactivate) and `LearnerWithdrawn` via the
  transactional outbox, drained from `pullEvents()` inside the same `$transaction` as the row write —
  exactly once per change, single subscriber owns each event. This feature never calls
  notifications/calendar/progress directly.
- **Alternatives rejected:** direct in-process calls to downstream features (tight coupling, no
  exactly-once guarantee, no retry/DLQ).

## D7 — Authorization model (FR-011)
- **Decision:** Self-enroll/self-withdraw always allowed (learner == actor). Acting on another learner is
  gated by `PolicyService.canManageMembers(actor, tenantId)` (admin or owning instructor) → else
  `EnrollForbiddenError` (403). The check lives in the application layer (Art. V).
- **Alternatives rejected:** controller-level role guards only (rules belong in the application layer,
  testable without HTTP).

## D8 — Deferred open questions (FR-013/014/015)
- **Decision:** Defer invitation-based enrollment + an `origin` attribute, per-course capacity/waitlist,
  course-to-course transfer, multi-learner batch enroll, and the admin course-roster list — none block the
  MVP. Transfer is achieved by withdraw + re-enroll. The web learner enroll UI ships with feature 030.
- **Alternatives rejected:** speculatively modeling capacity/origin/invite with no consumer or clarified
  rule (would add schema + surface that may diverge from the eventual requirement).
