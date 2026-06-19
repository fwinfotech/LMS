# Quickstart: Learning Paths & Programs

**Feature ID:** `051-learning-paths-programs`

Demonstrates the slice end-to-end: author an ordered two-course program with a cross-course
prerequisite, publish it, enroll a learner (first course granted, gated course withheld), complete the
prerequisite course so the dependent course unlocks and is granted via 015, complete it so a single
spanning credential is issued (idempotently), verify the credential, and prove the negative /
tenant-isolation paths.

## Prerequisites
- A running `apps/api` and `apps/worker` against local Postgres + Redis (see the
  run-full-stack-locally memory; Redis-optional notes apply for the outbox relay).
- Two **published** courses (011) in one organization — call them **A** and **B** — each with at least
  one published lesson (012) so a learner can complete them.
- An enrollable learner (015) and a program author / org-admin account (008) in that organization.
- A second organization with its own course **X** for the tenant-isolation checks.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- programs
# the invariant + worker recompute paths:
pnpm --filter @repo/worker test -- programs
# or run the whole gate (typecheck + lint + build + unit + integration + invariants)
pnpm gate
```
The integration suite (`apps/api/src/modules/programs/programs.integration.test.ts`) and the invariant
suite (`programs.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped when no test DB is
configured.

## Demo over HTTP
Authenticate as the author (`/v1/auth/login`) and set `Authorization` as usual.

1. Create a draft program:
   ```
   POST /v1/programs   { "title": "Data Foundations", "description": "..." }
   → 201 { "id": "<programId>", "lifecycleState": "draft", ... }
   ```
2. Set the ordered members (A then B), both required by default:
   ```
   PUT /v1/programs/{programId}/members
   { "members": [{ "courseId": "<A>" }, { "courseId": "<B>" }] }
   → 200 { ..., "members": [{ "courseId": "<A>", "position": 0, "required": true }, ...] }
   ```
3. Declare the cross-course prerequisite — B requires A:
   ```
   PUT /v1/programs/{programId}/prerequisites
   { "prerequisites": [{ "courseId": "<B>", "requiresCourseId": "<A>" }] }
   → 200
   ```
4. (Optional) Map a competency conferred by A:
   ```
   PUT /v1/programs/{programId}/competencies
   { "competencies": [{ "name": "SQL Basics", "courseIds": ["<A>"] }] }
   → 200
   ```
5. Publish — one `ProgramPublished` event is raised:
   ```
   POST /v1/programs/{programId}/publish
   → 200 { ..., "lifecycleState": "published", "publishedAt": "<iso>" }
   ```

Now authenticate as the **learner**.

6. Enroll — A (no prerequisites) is granted via 015; B is withheld (gated):
   ```
   POST /v1/programs/{programId}/enroll
   → 200 { "id": "<enrollmentId>", "status": "active", ... }
   GET  /v1/programs/{programId}/progress
   → 200 { "percentage": 0, "completedRequired": 0, "totalRequired": 2, "nextCourseId": "<A>", ... }
   ```
   Re-enroll 3× → still exactly one active enrollment (SC-005).
7. Try to start B before finishing A → access withheld with the unmet prerequisite named:
   ```
   (course access for B) → 403  # B requires A (ProgramForbiddenError / not-yet-granted)
   ```
8. Complete course **A** (drive 016/034: mark A's lessons complete so A's `CourseCompletion` latch
   fires). The worker's `CourseCompleted` consumer recomputes the program, unlocks B, and grants B via
   015:
   ```
   GET /v1/programs/{programId}/progress
   → 200 { "percentage": 50, "completedRequired": 1, "totalRequired": 2, "nextCourseId": "<B>",
            "earnedCompetencyIds": ["<SQL Basics id>"] }
   ```
9. Complete course **B** → the required set is fully latched; the consumer issues exactly one program
   credential and emits `ProgramCompleted`:
   ```
   GET /v1/me/program-credentials
   → 200 [{ "id": "<credId>", "programId": "<programId>", "serial": "<24-hex>", "issuedAt": "<iso>" }]
   ```
   Re-trigger evaluation (re-read progress / redeliver `CourseCompleted`) 3× → still exactly one
   credential, same serial (SC-006).
10. Verify the credential publicly (no auth):
    ```
    GET /v1/program-credentials/verify?serial=<serial>
    → 200 { "valid": true, "programId": "<programId>", "issuedAt": "<iso>" }
    ```

## Negative paths
- Add a course from **another organization** or an **unpublished** course as a member → `409`
  (`MemberNotEligibleError`).
- Save a prerequisite cycle (A requires B and B requires A) → `409` (`PrerequisiteCycleError`); a
  prerequisite pointing at a non-member → `422` (`NonMemberPrerequisiteError`) (SC-008).
- Publish a program with no member course → `409` (`ProgramNotPublishableError`, names the unmet rule).
- An unknown serial at `/v1/program-credentials/verify` → `200 { "valid": false }` (non-enumerable).
- Evaluate completion before the required set is finished → no credential issued (`ProgramNotCompletedError`
  on an explicit issue attempt).

## Tenant-isolation & latch checks
- Reading `GET /v1/programs/{programId}/progress`, listing credentials, or verifying under a **different
  organization** sees nothing of org A's program (SC-007); a learner in org 2 cannot enroll in org A's
  program.
- After the credential is issued, **remove course B** from the program (or unpublish it): the issued
  credential is unchanged and still verifies valid (FR-018, latch). A second, still-in-flight learner's
  progress recomputes against the **current** required set immediately.
