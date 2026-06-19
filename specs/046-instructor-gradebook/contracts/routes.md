# Contracts: Instructor Gradebook & Cohort Dashboard — REST routes

**Feature ID:** `046-instructor-gradebook`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization (`tenantId`), actor (`accountId`), and `role` from the authenticated principal
(`@CurrentUser() user: Principal`). OpenAPI tag: `gradebook`. Every route is **read-only** except the
export, whose only side effect is an append-only audit record. New/changed routes go in the OpenAPI
3.1 doc (`@nestjs/swagger`); **`@repo/api-client` is regenerated** (Art. XI).

Authorization (every route, enforced in `GradebookService`, Art. V — D3):
- learner (`role` below `instructor`) → **403** `ForbiddenError`;
- instructor → only courses where `course.owner_id = accountId`; a non-owned/foreign/soft-deleted
  course → **403** `ForbiddenError` (P1 "access is refused", SC-005);
- org-admin+ (`canManageMembers`) → any course in their own org;
- cross-tenant course id → **403** (never **404** that would leak existence; tenant filter returns no
  course, surfaced as forbidden).

Shared query params (where noted): `includeWithdrawn` (boolean, default `false`, FR-013) — when
`true`, withdrawn enrollments are included and marked `status:'withdrawn'`.

## Course roster

```
GET /v1/gradebook/courses/{courseId}/roster?includeWithdrawn=false
```

Returns the course's roster (FR-001). One `RosterEntry` per in-scope learner.

- **Auth:** instructor-owns-course or org-admin+ (above).
- **Success:** `200 OK`
```json
{
  "courseId": "<uuid>",
  "entries": [
    {
      "learnerId": "<uuid>",
      "name": "Asha Rao",
      "email": "asha@example.org",
      "status": "active",
      "enrolledAt": "2026-05-01T09:00:00.000Z",
      "progressPercentage": 60,
      "completed": false
    }
  ]
}
```
- **Errors:** `401` missing/invalid token · `403` `ForbiddenError` (learner, or course not owned /
  not in org).

## Gradebook grid

```
GET /v1/gradebook/courses/{courseId}/grid?includeWithdrawn=false
```

Returns the learner × published-assessment matrix with per-learner overall figure (FR-002, FR-014).

- **Auth:** as above.
- **Success:** `200 OK`
```json
{
  "courseId": "<uuid>",
  "assessments": [{ "assessmentId": "<uuid>", "title": "Quiz 1", "maxPoints": 10 }],
  "rows": [
    {
      "learnerId": "<uuid>", "name": "Asha Rao", "email": "asha@example.org", "status": "active",
      "cells": [
        { "assessmentId": "<uuid>", "status": "graded", "score": 8, "maxScore": 10 }
      ],
      "overall": { "earned": 8, "outOf": 10, "percentage": 80, "provisional": true }
    }
  ]
}
```
Cell `status` ∈ `not_attempted | submitted | graded`; `score`/`maxScore` are `null` unless `graded`
(D4). `overall.provisional` is `true` while any published assessment is ungraded for that learner
(D5).
- **Errors:** `401` · `403` `ForbiddenError`.

## Cohort dashboard

```
GET /v1/gradebook/courses/{courseId}/cohort
```

Returns the cohort-progress summary (FR-004). Considers **active** enrollments only.

- **Auth:** instructor-owns-course or org-admin+.
- **Success:** `200 OK`
```json
{
  "enrolled": 24, "completed": 7, "averageProgress": 52,
  "distribution": { "0": 3, "1-25": 4, "26-50": 6, "51-75": 5, "76-99": 4, "100": 7 },
  "notStarted": 3, "stalled": 5
}
```
`completed` matches the platform's single completion signal (FR-010, SC-007); `notStarted` =
zero-progress active enrollments; `stalled` = active, not-yet-completed, inactive beyond the
configurable window (default 14 days, `GRADEBOOK_STALLED_DAYS`) (D8).
- **Errors:** `401` · `403` `ForbiddenError`.

## Learner drill-down

```
GET /v1/gradebook/courses/{courseId}/learners/{learnerId}
```

Returns one learner's standing in one course (FR-005).

- **Auth:** as above; additionally the learner must be enrolled in the course (else **404**
  `NotFoundError` — "no such learner in this course", which does not leak whether the account exists
  elsewhere).
- **Success:** `200 OK`
```json
{
  "learnerId": "<uuid>", "name": "Asha Rao", "email": "asha@example.org",
  "progressPercentage": 60, "completedLessons": 6, "totalLessons": 10,
  "completedLessonIds": ["<uuid>"], "completed": false,
  "assessments": [
    { "assessmentId": "<uuid>", "title": "Quiz 1", "maxPoints": 10, "status": "graded", "score": 8, "maxScore": 10 }
  ],
  "overall": { "earned": 8, "outOf": 10, "percentage": 80, "provisional": true }
}
```
- **Errors:** `401` · `403` `ForbiddenError` (course not in scope) · `404` `NotFoundError` (learner
  not enrolled in this course).

## Gradebook export (CSV)

```
GET /v1/gradebook/courses/{courseId}/export.csv?includeWithdrawn=false
```

Returns the gradebook as a downloadable CSV whose rows match the grid for the same course/scope
(FR-009, FR-015, SC-006). Carries learner **name + email only**. **Writes an append-only audit
record** (`gradebook.exported`) naming the exporter, course, and time before/while returning.

- **Auth:** instructor-owns-course or org-admin+ (same scope as the grid).
- **Response:** `200 OK`, `Content-Type: text/csv; charset=utf-8`. Body is the RFC-4180 CSV
  (`toCsv`): header `learnerId,name,email,status,progressPercentage,<assessment titles…>,
  overallEarned,overallOutOf,overallPercentage,provisional`, one row per in-scope learner. Withdrawn
  learners excluded unless `includeWithdrawn=true` (FR-013/FR-015).
- **Errors:** `401` · `403` `ForbiddenError`.

> **No `Idempotency-Key` header on any route** — all are `GET` (idempotent/safe). The export's only
> write is the append-only audit record, which is inherently safe to repeat (a re-export is simply a
> second legitimate audited read). There is no `409` (state-transition) or `422` (validation) path:
> the sole input is the path `courseId`/`learnerId` and the boolean `includeWithdrawn`; an invalid
> course/learner resolves to `403`/`404` as above. (inferred)

## Internal contracts (non-HTTP)

- **`GradebookService`** (application) — read methods `roster(actor, courseId, opts)`,
  `grid(actor, courseId, opts)`, `cohort(actor, courseId)`, `learnerDrilldown(actor, courseId,
  learnerId)`, `exportCsv(actor, courseId, opts)`. Each asserts role + course ownership before
  reading (D3), runs parameterized SQL on `getClient('replica')`, and (export only) writes the audit
  record via `AuditRecordPort`.
- **Reused ports/helpers:** `PolicyService` + `atLeast`/`role` (auth, D3); `getClient('replica')`
  (`@repo/database`, D2); `toCsv` (`analytics/domain/csv.ts`, D10); `AUDIT_RECORD` →
  `AuditRecordPort` and `CLOCK` (`common/tokens`, for the export audit). The pure `overall(...)` and
  `percentage(...)`/SQL transforms live in `gradebook/domain`.
- **Config:** `GRADEBOOK_STALLED_DAYS` (default `14`, clamped `[1,365]`) — the inactivity window for
  the stalled signal (D8).
- **Events:** none emitted (read-only). Completion is **consumed** by reading the authoritative
  completion signal (`ProgressService.computeFor` today; 034's course-completed fact when delivered) —
  never re-derived here (FR-010, D6).

## Deferred (not in this release)

- Background (BullMQ) export with a signed-URL artifact for very large cohorts (027's deferred path).
- A persisted gradebook/cohort rollup + cache (Art. VIII).
- Weighted / category roll-up routes (FR-014 keeps the unweighted points total this slice).
- Admin-app (`apps/admin`) endpoints/parity beyond the org-admin authorization already supported here.
  (inferred)
