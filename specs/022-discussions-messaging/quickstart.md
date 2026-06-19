# Quickstart: Discussions & Messaging

**Feature ID:** `022-discussions-messaging`

Demonstrates the built slice end-to-end: course discussion threads + posts + staff announcements,
course- and tenant-scoped, role-gated.

## Prerequisites

- Local Postgres reachable via `TEST_DATABASE_URL` / `DATABASE_URL` (see memory
  `local-postgres-db-tests.md`). Tests `skipIf(!hasTestDb)` when none is set.
- Features 006 (tenancy), 008 (auth), 011 (courses), 012 (enrollments) available — this module imports
  `AuthModule` and `EnrollmentsModule`.

## Run the tests

```bash
# from repo root — discussions access + isolation invariant
pnpm --filter @repo/api test discussion.invariant

# full invariant gate (includes INV-1/2/3 for discussions)
pnpm test:invariants:gate
```

## Demo the slice (HTTP, against a running API)

All routes are under `/v1`, JWT-guarded; `:courseId` is a published course in your tenant.

```bash
# 1) Instructor (course owner) creates a thread + opening post
curl -X POST $API/v1/courses/$COURSE/threads \
  -H "Authorization: Bearer $INSTRUCTOR_JWT" -H 'Content-Type: application/json' \
  -d '{"title":"Welcome","body":"Hi all"}'        # -> 201 { id, title, kind:"thread" }

# 2) An unenrolled learner is refused
curl -X POST $API/v1/courses/$COURSE/threads/$THREAD/posts \
  -H "Authorization: Bearer $OUTSIDER_JWT" -H 'Content-Type: application/json' \
  -d '{"body":"me too"}'                            # -> 403 ForbiddenError

# 3) After enrollment (feature 012), the learner participates
curl -X POST $API/v1/courses/$COURSE/threads/$THREAD/posts \
  -H "Authorization: Bearer $LEARNER_JWT" -H 'Content-Type: application/json' \
  -d '{"body":"me too"}'                            # -> 201 { id }

# 4) List the thread's posts (oldest first)
curl $API/v1/courses/$COURSE/threads/$THREAD/posts \
  -H "Authorization: Bearer $LEARNER_JWT"           # -> 200 [opening, reply]

# 5) Only staff can post announcements
curl -X POST $API/v1/courses/$COURSE/threads \
  -H "Authorization: Bearer $LEARNER_JWT" -H 'Content-Type: application/json' \
  -d '{"title":"Notice","body":"...","kind":"announcement"}'   # -> 403 ForbiddenError

curl -X POST $API/v1/courses/$COURSE/threads \
  -H "Authorization: Bearer $INSTRUCTOR_JWT" -H 'Content-Type: application/json' \
  -d '{"title":"Notice","body":"Exam Friday","kind":"announcement"}'  # -> 201 kind:"announcement"
```

## What to observe

- A learner can open a course's discussions and post a thread in ≤ 3 steps (SC-001).
- An outsider (not enrolled / not owner / not org-admin) sees nothing and is refused (SC-002, INV-2).
- A principal from another tenant cannot list this course's threads (SC-004, INV-1).
- Non-staff announcement posts are refused (INV-3).

## Not in this slice

Direct messaging / inbox, moderation (hide/remove/restore), abuse reports, author edit/delete,
`AnnouncementPosted` outbox → notifications (021), and any web/mobile UI are deferred (see plan.md
Complexity Tracking).
