# Quickstart: Instructor Gradebook & Cohort Dashboard

**Feature ID:** `046-instructor-gradebook`

Demonstrates the slice end-to-end: open a course's roster, the learner × assessment gradebook grid,
the cohort dashboard, a single-learner drill-down, and the CSV export — all scoped to the owning
instructor and their organization, with the negative (non-owner, learner, cross-tenant) paths and the
withdrawn-default-excluded behavior proven.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory). A read replica
  is optional — `getClient('replica')` falls back to the primary when `DATABASE_REPLICA_URL` is unset.
- An organization (006) with:
  - instructor **A** owning a published course **C** (011/012, with several published lessons);
  - instructor **B** in the same org who does **not** own C;
  - enrolled learners in C at varying progress (015/016): some at 0% (not-started), some mid, some at
    100% (completed via the platform's completion signal), and at least one **withdrawn** learner;
  - published assessments on C (017) with learner submissions in three states (018/019): graded,
    submitted-awaiting-grade, and not-attempted; at least one learner with multiple attempts.
- A **second** organization with its own course/learners/grades (for the isolation check).
- `apps/web` running for the instructor cockpit demo (optional for the API-only demo).
- Optional: set `GRADEBOOK_STALLED_DAYS` (default 14) to tune the stalled window.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- gradebook
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/gradebook/gradebook.integration.test.ts`) and the
invariant suite (`gradebook.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped when no
test DB is configured. The pure unit test (`gradebook/domain/overall.test.ts`) always runs.

## Demo over HTTP (as instructor A)
Authenticate as instructor A (obtain an access token via `/v1/auth/login`); set `Authorization` as
usual. `{C}` is course C's id.

1. Roster — every enrolled (active) learner with status, enrolled-at, progress, completion:
   ```
   GET /v1/gradebook/courses/{C}/roster
   → 200 { "courseId": "{C}", "entries": [ { "name": "...", "status": "active",
            "enrolledAt": "...", "progressPercentage": 60, "completed": false }, ... ] }
   ```
   The withdrawn learner is **absent**. Re-request with the opt-in filter to see them, marked:
   ```
   GET /v1/gradebook/courses/{C}/roster?includeWithdrawn=true
   → 200 { ... entries include { "status": "withdrawn", ... } }
   ```
2. Gradebook grid — one row per learner, one column per published assessment, plus the overall figure:
   ```
   GET /v1/gradebook/courses/{C}/grid
   → 200 { "assessments": [{ "title": "Quiz 1", "maxPoints": 10 }, ...],
            "rows": [ { "name": "...", "cells": [
              { "status": "graded", "score": 8, "maxScore": 10 },
              { "status": "submitted", "score": null, "maxScore": null },
              { "status": "not_attempted", "score": null, "maxScore": null } ],
              "overall": { "earned": 8, "outOf": 10, "percentage": 80, "provisional": true } } ] }
   ```
   The multi-attempt learner's cell reflects the **latest graded** attempt (else latest attempt).
3. Cohort dashboard — completed count, distribution, average, not-started + stalled:
   ```
   GET /v1/gradebook/courses/{C}/cohort
   → 200 { "enrolled": 24, "completed": 7, "averageProgress": 52,
            "distribution": { "0": 3, "1-25": 4, ... "100": 7 },
            "notStarted": 3, "stalled": 5 }
   ```
   `completed` equals the platform's single completion signal (the same learners the cohort marks
   complete are exactly those at 100% / with the completion fact).
4. Learner drill-down — one learner in this course:
   ```
   GET /v1/gradebook/courses/{C}/learners/{learnerId}
   → 200 { "progressPercentage": 60, "completedLessons": 6, "totalLessons": 10,
            "completed": false, "assessments": [ { "title": "Quiz 1", "status": "graded",
            "score": 8, "maxScore": 10 } ], "overall": { ... } }
   ```
5. Export — CSV whose rows match the grid; writes an audit record:
   ```
   GET /v1/gradebook/courses/{C}/export.csv
   → 200  Content-Type: text/csv; charset=utf-8
     learnerId,name,email,status,progressPercentage,Quiz 1,...,overallEarned,overallOutOf,overallPercentage,provisional
     <one row per active learner, matching step 2>
   ```
   Carries name + email only (no phone/address). Confirm a `gradebook.exported` `AuditRecord` was
   written naming instructor A, course C, and the time.

## Negative & isolation paths
- **Non-owner instructor B** opens any of C's views → `403` `ForbiddenError` (does not own C).
- **A learner** opens any gradebook view → `403` `ForbiddenError` (refused).
- **Cross-tenant:** instructor A requests a course id from the **second** organization → `403`
  (tenant filter yields no course; surfaced as forbidden, never leaking existence).
- **Cross-tenant data:** none of the second org's learners, assessments, grades, or progress ever
  appear in A's roster/grid/cohort/export (0 cross-org rows — SC-004).
- **Withdrawn default:** the withdrawn learner is absent from roster/grid/export and from the cohort's
  not-started/stalled counts unless `includeWithdrawn=true` (FR-013).
- **Learner not in course:** drill-down for a learner not enrolled in C → `404` `NotFoundError`.

## Web cockpit (apps/web, as instructor A)
Navigate to `/teach/courses/{C}` (the instructor cockpit added alongside the 041 grading console).
Confirm the roster table, gradebook grid (color-coded cell statuses, overall column marked provisional
where applicable), cohort cards (completed / average / not-started / stalled), a learner drill-down
panel, and an Export button that downloads the CSV. All data flows through `@repo/api-client` via
TanStack Query; verify light/dark themes, keyboard navigation of the grid, and localized number
formatting.
