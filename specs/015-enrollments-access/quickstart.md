# Quickstart: Enrollments & Access

**Feature ID:** `015-enrollments-access`

Run and demo the slice end-to-end: a learner self-enrolls in a published course, a repeat enroll stays
idempotent, an access check is tenant-scoped, an admin enrolls a learner, withdraw removes access and
re-enroll reactivates the same enrollment — with `LearnerEnrolled` written to the outbox per new
enrollment.

## Prerequisites
- Local Postgres (see memory `local-postgres-db-tests`); `TEST_DATABASE_URL` exported for DB tests.
- From repo root: `pnpm install`.

## Run the tests (no server needed)
```bash
# Integration — idempotent self-enroll, refuse-unpublished, entitlement-denial,
# admin-enroll vs learner-forbidden, withdraw→re-enroll reactivation
pnpm --filter @repo/api test apps/api/src/modules/enrollments/enrollments.integration.test.ts

# Safety invariants — one-organization-per-enrollment + idempotent enroll (Art. II/IV)
pnpm test:invariants:gate
# (also: apps/api/src/modules/enrollments/enrollment.invariant.test.ts)
```

## Run the API and exercise the slice over HTTP
```bash
# Build runnable packages (CJS dist) + boot the API
pnpm --filter @repo/api build
node apps/api/dist/main.js     # "Nest application successfully started"
```

All routes require a bearer token; the token carries the actor's `accountId`, `tenantId`, and `role`.
Obtain one via the 008 auth flow, then:

```bash
# 1) Self-enroll in a published course (learner token) — creates one active enrollment
curl -sX POST localhost:3000/v1/courses/<COURSE_ID>/enroll \
  -H "authorization: Bearer <LEARNER_TOKEN>"

# 2) Idempotent re-enroll — same request again returns the SAME enrollment id, still one row
curl -sX POST localhost:3000/v1/courses/<COURSE_ID>/enroll \
  -H "authorization: Bearer <LEARNER_TOKEN>"

# 3) List my active enrollments — shows the course, status=active, enrolledAt
curl -s localhost:3000/v1/me/enrollments \
  -H "authorization: Bearer <LEARNER_TOKEN>"

# 4) Refused cases:
#    - course not published / not in my tenant  -> 404 (CourseNotEnrollableError)
#    - entitlement denied (once 029 paywall is live) -> 403 (EntitlementDeniedError)
#    - a learner enrolling someone else          -> 403 (EnrollForbiddenError)
curl -sX POST localhost:3000/v1/courses/<COURSE_ID>/enroll \
  -H "authorization: Bearer <LEARNER_TOKEN>" \
  -H 'content-type: application/json' -d '{"learnerId":"<SOMEONE_ELSE>"}'   # 403

# 5) Admin/owning-instructor enrolls a specific learner
curl -sX POST localhost:3000/v1/courses/<COURSE_ID>/enroll \
  -H "authorization: Bearer <ADMIN_TOKEN>" \
  -H 'content-type: application/json' -d '{"learnerId":"<LEARNER_ID>"}'

# 6) Withdraw (self) — access is lost immediately; /me/enrollments no longer lists it
curl -sX POST localhost:3000/v1/courses/<COURSE_ID>/withdraw \
  -H "authorization: Bearer <LEARNER_TOKEN>"

# 7) Re-enroll — reactivates the SAME enrollment id (no second row)
curl -sX POST localhost:3000/v1/courses/<COURSE_ID>/enroll \
  -H "authorization: Bearer <LEARNER_TOKEN>"
```

## Access gating (in-process)
Content/progress features (012/016) call `EnrollmentsService.isEnrolled(tenantId, learnerId, courseId)`
to decide whether a learner may reach a course's material — it is `true` only for an `active` enrollment
in the same tenant. There is no public access route; access is the enrollment authority's port (FR-008).

## What you've proven
- SC-002: an enrollment is scoped to exactly one org — `isEnrolled(B, …)` is false for an org-A
  enrollment (invariant test).
- SC-003: repeated enroll yields exactly one active enrollment (steps 1–2; invariant test count === 1).
- SC-004/SC-006: ineligible / unauthorized enroll attempts are refused with a named reason (step 4).
- SC-005: withdraw removes access immediately (step 6 → `isEnrolled` false).
- SC-008: each new enrollment writes one `LearnerEnrolled` row to the outbox (drained in the enroll
  transaction).
