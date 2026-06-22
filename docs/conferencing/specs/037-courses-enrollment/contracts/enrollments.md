# Contract — Roster / Enrollment (037, US3)

Implemented in `apps/api/src/courses/courses-admin.controller.ts` (`CoursesAdminService`). Manage a cohort's roster: enroll (idempotent, capacity-bounded, optional FIFO waitlist) / list / withdraw (promotes the FIFO head). A learner is an account (`accountId`) or a guest display-name; `resolvedIdentityKey` = `acct:<accountId>` or `guest:<slug(displayName)>`. All routes resolve the cohort under tenant + HOST own-scope; a foreign cohort → **404 COURSE_NOT_FOUND**.

## POST `/orgs/{orgId}/courses/cohorts/{cohortId}/enrollments` — enroll a learner

- **Permission:** `course:manage`. **Status:** 201 (an idempotent reuse may return 200).
- **Body — `EnrollLearnerDto`:**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `accountId` | uuid | no | the learner account; omit for a guest display-name learner |
| `displayName` | string | yes | ≤ 200; a label (no other PII) |

- **Behavior:**
  - **Idempotent (FR-001):** an existing `(cohort, resolvedIdentityKey)` row is reused (no duplicate); a WITHDRAWN learner re-enrolling is re-activated under capacity; a racing insert catches P2002 and reuses the winner.
  - **Capacity-bounded (FR-002):** the live ENROLLED count is checked against `Cohort.capacity` in-tx. At capacity with `waitlistEnabled: true` → `status: "WAITLISTED"` (next `waitlistPosition`); else → **409 COHORT_FULL**.
- **Response — `EnrollmentDto`:** `{ id, cohortId, resolvedIdentityKey, accountId: string | null, displayName, status: "ENROLLED" | "WAITLISTED" | "WITHDRAWN", waitlistPosition: number | null, enrolledAt }`.
- **Errors:** cohort not OPEN → **409 COURSE_CONFLICT**; at capacity, no waitlist → **409 COHORT_FULL**; cohort outside tenant + own-scope → **404 COURSE_NOT_FOUND**.
- **Audit:** `enrollment.enrolled` or `enrollment.waitlisted` (identity key + position; never PII).

## GET `/orgs/{orgId}/courses/cohorts/{cohortId}/enrollments` — list the roster

- **Permission:** `course:read`. **Status:** 200 → `EnrollmentListDto` `{ items: EnrollmentDto[] }` (ordered `status asc, waitlistPosition asc, enrolledAt asc` — enrolled then the FIFO waitlist).

## POST `/orgs/{orgId}/courses/cohorts/{cohortId}/enrollments/{enrollmentId}/withdraw` — withdraw + promote

- **Permission:** `course:manage`. **Status:** 200.
- **Behavior (FR-003):** sets the enrollment `WITHDRAWN` (clears `waitlistPosition`, stamps `withdrawnAt`). If it was `ENROLLED` (freed a seat), the lowest-`waitlistPosition` `WAITLISTED` head is promoted to `ENROLLED` (stamps `promotedAt`). A re-withdraw is an idempotent no-op return.
- **Response — `EnrollmentDto`** (the withdrawn row).
- **Errors:** enrollment not found in the cohort → **404 COURSE_NOT_FOUND**.
- **Audit:** `enrollment.withdrawn` (+ `enrollment.promoted` for the promoted head when an ENROLLED seat was freed).
