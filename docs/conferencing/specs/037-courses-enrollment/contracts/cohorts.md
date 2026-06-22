# Contract — Cohorts & Sessions (037, US2)

Implemented in `apps/api/src/courses/courses-admin.controller.ts` (`CoursesAdminService` + the singleton `CohortSessionMinter`). A cohort is a scheduled RUN of a course owned by a HOST/instructor; each cohort session IS a 002 meeting. **HOST own-scope (FR-008):** a HOST resolves ONLY cohorts where `instructorAccountId === actor.accountId`; a foreign cohort → **404 COURSE_NOT_FOUND**. OWNER/ADMIN/AUDITOR are org-wide.

## POST `/orgs/{orgId}/courses/{courseId}/cohorts` — create a cohort

- **Permission:** `course:manage`. **Status:** 201.
- **Body — `CreateCohortDto`:**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `slug` | string | yes | ≤ 120; unique per org (create idempotent-shaped) |
| `title` | string | yes | ≤ 300; a business label (no PII) |
| `capacity` | integer ≥ 1 | yes | the max ENROLLED count (FR-002) |
| `waitlistEnabled` | boolean | no | admit FIFO overflow to a waitlist (default false) |
| `instructorAccountId` | uuid | no | the HOST own-scope key; an org-wide role may set it, a HOST is coerced to self; defaults to the creating actor |
| `completionRule` | `CompletionRuleDto` | no | an optional cohort-specific rule overriding the course rule |

- **Response — `CohortDto`:** `{ id, courseId, slug, title, status: "OPEN", instructorAccountId, capacity, waitlistEnabled, enrolledCount, completionFinalizedAt: string | null, createdAt }`.
- **Errors:** duplicate `(org, slug)` → **409 COURSE_CONFLICT**; course not found → **404 COURSE_NOT_FOUND**.
- **Audit:** `cohort.created` (courseId + capacity + waitlistEnabled + status, PII-free).

## GET `/orgs/{orgId}/courses/{courseId}/cohorts` — list a course's cohorts

- **Permission:** `course:read`. **Status:** 200 → `CohortListDto` `{ items: CohortDto[] }` (HOST → only own cohorts; org-wide → all; ordered `createdAt desc`).

## GET `/orgs/{orgId}/courses/cohorts/{cohortId}` — get one cohort

- **Permission:** `course:read`. **Status:** 200 → `CohortDto`.
- **Errors:** outside tenant + own-scope → **404 COURSE_NOT_FOUND**.

## POST `/orgs/{orgId}/courses/cohorts/{cohortId}/sessions` — add a cohort session

- **Permission:** `course:manage`. **Status:** 201.
- **Body — `AddCohortSessionDto`:**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `title` | string | yes | ≤ 300; a business label (no PII) |
| `startsAt` | string (ISO-8601) | yes | the session start |
| `durationMinutes` | integer ≥ 1 | no | default 60 |
| `timezone` | string (IANA) | no | default `Asia/Kolkata` |

- **Behavior (FR-010):** mints a real 002 `Meeting` + a single `MeetingOccurrence` + HOST/PARTICIPANT join links via the SINGLETON `CohortSessionMinter` (using the exported singleton `JoinLinksService`) inside the transaction — never the request-scoped `MeetingsService`. `sequence` = the prior session count. Idempotent on `(cohort, meetingId)`.
- **Response — `CohortSessionDto`:** `{ id, cohortId, meetingId, title, sequence, createdAt }`.
- **Errors:** cohort not OPEN → **409 COURSE_CONFLICT**; cohort outside tenant + own-scope → **404 COURSE_NOT_FOUND**.
- **Audit:** `cohort.session_added` (cohortSessionId + meetingId).

## GET `/orgs/{orgId}/courses/cohorts/{cohortId}/sessions` — list a cohort's sessions

- **Permission:** `course:read`. **Status:** 200 → `CohortSessionListDto` `{ items: CohortSessionDto[] }` (ordered `sequence asc`).
