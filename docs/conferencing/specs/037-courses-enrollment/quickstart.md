# Quickstart: EDUCATION Courses, Cohorts & Enrollment (037)

How to exercise feature 037 locally via its REAL endpoints. The whole surface is staff-managed and `@OrgScoped` — every route is `/orgs/{orgId}/courses/...`, authorized by `@RequirePermission('course:read' | 'course:manage')` (there is NO `@Public` learner-self-service plane). Completion is SERVER-AUTHORITATIVE and DERIVED from real 013 attendance; a completion certificate is issuable ONLY for a PASSED completion and verifies on the UNCHANGED 013 public surface. References [data-model.md](./data-model.md), [contracts/](./contracts/README.md), and the [plan](./plan.md).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (Postgres.app; no Docker on this machine — see the local-db-setup memory).
- From repo root: `pnpm install` (regenerates the Prisma client).
- `DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"` for DB-hitting commands.
- A signed-in OWNER/ADMIN session token (a HOST works own-scope). All bodies are class-validator DTOs under the global `ValidationPipe` (a bad/extra field → **400 VALIDATION_FAILED**).

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev
```
Adds `Course`, `Cohort`, `CohortSession`, `Enrollment`, `CohortCompletion` + the enums (`CourseStatus`, `CohortStatus`, `EnrollmentStatus`, `CompletionOutcome`) + the `Organization`/`Certificate` back-relations, plus the `cohort_completion` append-only trigger in the migration's tail (mirrored in `prisma/migrations-extra/append_only.sql`). Verify the change is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Create + publish a course (US1 — `course:manage`)

```
POST /orgs/{orgId}/courses
{ "slug": "mindfulness-foundations", "title": "Mindfulness Foundations",
  "creditValue": 10, "certificateExpiryDays": 365,
  "completionRule": { "minSessionsAttended": 1 } }     # omit the rule ⇒ SAFE_DEFAULT (every session attended)
→ 201 CourseDto { id, slug, title, status: "DRAFT", creditValue, completionRule, certificateExpiryDays, createdAt }

POST /orgs/{orgId}/courses/{courseId}/publish          → 200 CourseDto (status: "PUBLISHED"; idempotent)
GET  /orgs/{orgId}/courses?status=PUBLISHED&limit=25   → 200 CourseListDto { items, nextCursor }  (course:read)
```
- A duplicate slug → **409 COURSE_CONFLICT**. Publishing an ARCHIVED course → **409 COURSE_CONFLICT**.

## 3. Create a cohort + add sessions (US2 — `course:manage`)

```
POST /orgs/{orgId}/courses/{courseId}/cohorts
{ "slug": "spring-2026", "title": "Spring 2026", "capacity": 5, "waitlistEnabled": true }
→ 201 CohortDto { id, courseId, status: "OPEN", instructorAccountId, capacity, waitlistEnabled, enrolledCount: 0, completionFinalizedAt: null, createdAt }
```
- A HOST's `instructorAccountId` is coerced to self (own-scope); an OWNER/ADMIN may set it (defaults to the creating actor).

```
POST /orgs/{orgId}/courses/cohorts/{cohortId}/sessions
{ "title": "Week 1", "startsAt": "2026-07-01T10:00:00.000Z", "durationMinutes": 60, "timezone": "Asia/Kolkata" }
→ 201 CohortSessionDto { id, cohortId, meetingId, title, sequence, createdAt }
```
- The session mints a real 002 `Meeting` + occurrence + HOST/PARTICIPANT join links (via the singleton minter, in-tx). Adding a session to a non-OPEN cohort → **409 COURSE_CONFLICT**.

## 4. Manage the roster — idempotent, capacity-bounded, FIFO waitlist (US3 — `course:manage`)

```
POST /orgs/{orgId}/courses/cohorts/{cohortId}/enrollments
{ "accountId": "<uuid>", "displayName": "Asha" }       # omit accountId for a guest display-name learner
→ 201 EnrollmentDto { id, cohortId, resolvedIdentityKey: "acct:<uuid>", accountId, displayName, status: "ENROLLED", waitlistPosition: null, enrolledAt }
```
Key cases (proven invariants):
- **Idempotent (FR-001):** re-POST the same learner → the SAME enrollment id (200/201), no duplicate row.
- **Capacity-bounded (FR-002):** enroll over `capacity` with `waitlistEnabled: false` → **409 COHORT_FULL**.
- **Waitlist:** enroll over `capacity` with `waitlistEnabled: true` → `status: "WAITLISTED"`, `waitlistPosition: 1`.
- **FIFO promote (FR-003):** `POST .../enrollments/{enrollmentId}/withdraw` on an ENROLLED learner → 200; the lowest-`waitlistPosition` WAITLISTED head is promoted to ENROLLED (audited `enrollment.promoted`).

```
GET /orgs/{orgId}/courses/cohorts/{cohortId}/enrollments  → 200 EnrollmentListDto { items }  (course:read)
```

## 5. Finalize attendance-derived completion (US4 — `course:manage`)

First, real 013 attendance must exist for the cohort's session meetings (a learner joins each session's meeting; an effective-PRESENT `AttendanceRecord` is derived). Then:

```
POST /orgs/{orgId}/courses/cohorts/{cohortId}/completions/finalize
→ 200 FinalizeCompletionsResultDto { evaluated, passed, failed, items: CohortCompletionDto[] }
```
- The server derives each ENROLLED learner's `PASSED|FAILED` from effective-PRESENT verdicts across the cohort's session meetings (a client can never assert it, FR-004). With NO attendance and the SAFE_DEFAULT rule → every learner is `FAILED`.
- A `CohortCompletion` per learner is written **append-only** (the `derivation` snapshot carries `{ sessionsTotal, sessionsAttended, attendancePercent, appliedRuleSource }`); re-finalize REUSES the existing row. The cohort flips to `COMPLETED` + stamps `completionFinalizedAt`.

```
GET /orgs/{orgId}/courses/cohorts/{cohortId}/completions  → 200 CohortCompletionListDto { items }  (course:read)
```

## 6. Issue a completion certificate — ONLY for PASSED (US5 — `course:manage`)

```
POST /orgs/{orgId}/courses/cohorts/{cohortId}/completions/{completionId}/certificate
→ 201 IssueCompletionCertificateResultDto { completionId, certificateId, creditValue, grade, certificateExpiresAt, verifyUrl }
```
- **NO-CERTIFICATE-BEFORE-COMPLETION (FR-005):** a FAILED (or not-yet-finalized) completion → **409 COMPLETION_NOT_PASSED**; `certificateId` stays null.
- A PASSED completion mints a 013 `Certificate` (credit + grade + expiry carried) and sets `certificateId` ONCE. `verifyUrl` (`/verify/certificates/{token}`) is returned ONLY on the newly-minted run.
- **Idempotent re-issue:** a second POST returns the SAME `certificateId`, `verifyUrl: null` (mints nothing).
- Verify on the UNCHANGED 013 public surface: `GET /verify/certificates/{token}` (`@Public`) → **200** (a completion certificate verifies identically to a per-session one).

## 7. Guard / negative cases (US6 + isolation)

- **DEFAULT-DENY (FR-008):** a PARTICIPANT (no course permission) → **403** on any read/manage. An AUDITOR holds `course:read` (GET → 200) but NOT `course:manage` (any mutate → **403**).
- **TENANT-ISOLATED (FR-007):** org B calling `GET /orgs/{orgB}/courses/cohorts/{orgA-cohortId}` or enrolling into it → **404 COURSE_NOT_FOUND**.
- **HOST OWN-SCOPE (FR-008):** a HOST reading another instructor's cohort → **404**; the cohort's own instructor (and any org-wide role) → **200**.
- **APPEND-ONLY (FR-006):** a direct DB `UPDATE` of `cohort_completion.outcome` or a `DELETE` is refused by the trigger (`... immutable | append-only | refused`).

## 8. Run the gates (all green before report)

```bash
pnpm -r typecheck && pnpm -r lint && pnpm -r build
pnpm --filter @repo/api test   # the api suite is sharded: --shard=N/4 --no-file-parallelism
```
Targeted spec files: `apps/api/test/courses-enrollment.e2e.spec.ts` (the loudly-named invariants: ENROLLMENT-IDEMPOTENT, CAPACITY-BOUNDED, WAITLIST-FIFO-PROMOTE, NO-CERTIFICATE-BEFORE-COMPLETION, COMPLETION-APPEND-ONLY, TENANT-ISOLATED, DEFAULT-DENY, HOST-OWN-SCOPE), `apps/api/test/courses-audit-catalog.spec.ts` (FR-009 audit completeness), and `apps/api/src/courses/cohort-completion-rule.evaluator.test.ts` (the pure rule math). After any controller/DTO change: `pnpm --filter @repo/api-client generate` (re-emits `openapi.json` + the committed `packages/api-client/src/schema.ts`).
