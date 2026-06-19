# Quickstart: Course Completion Event (Single Source of Truth)

**Feature ID:** `034-course-completed-event`

Demonstrates the slice end-to-end: complete every countable lesson, observe exactly one `CourseCompletion`
latch and one `CourseCompleted` outbox event, prove idempotency under repeats/re-reads, prove the latch
survives later content changes, and drive the worker subscriber twice over the same event (one
certificate).

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory).
- A published course with at least one published lesson (012) and an enrolled learner (015/016).
- For the subscriber demo: the worker outbox relay (`apps/worker`, `WORKER_MODE=worker`) running against
  the same DB, with the `course-completed` subscriber registered.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- progress        # latch + event + fact read live in modules/progress
# or run the whole gate (includes invariants)
pnpm gate
```
The integration suite (`apps/api/src/modules/progress/course-completion.integration.test.ts`) and the
invariant suite (`course-completion.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped
when no test DB is configured. The subscriber's effectively-once behavior is covered in a worker-side test
that drives the same `CourseCompleted` envelope through the handler twice.

## Demo over HTTP
Authenticate as the enrolled learner (obtain an access token via `/v1/auth/login`) and set
`X-Org-Id` / `Authorization` as usual. Assume a course with **two** countable lessons.

1. Complete the first lesson — progress 50%, no latch yet:
   ```
   POST /v1/courses/{courseId}/lessons/{lessonA}/complete
   → 200 { "completed": 1, "total": 2, "percentage": 50, ... }
   GET  /v1/courses/{courseId}/completion
   → 200 { "completed": false, "completedAt": null }
   ```
2. Complete the second lesson — progress reaches 100%; the latch is established and one `CourseCompleted`
   event is emitted (in the same tx):
   ```
   POST /v1/courses/{courseId}/lessons/{lessonB}/complete
   → 200 { "completed": 2, "total": 2, "percentage": 100, ... }
   GET  /v1/courses/{courseId}/completion
   → 200 { "completed": true, "completedAt": "2026-06-20T10:15:00.000Z" }
   ```
   Confirm exactly one latch row and one outbox event:
   ```sql
   SELECT count(*) FROM course_completion WHERE course_id = :courseId AND learner_id = :learnerId; -- 1
   SELECT count(*) FROM outbox_event WHERE event_type = 'CourseCompleted'
     AND aggregate_id = (SELECT id FROM course_completion
                         WHERE course_id = :courseId AND learner_id = :learnerId);                 -- 1
   ```
3. Re-send the final completion (simulates offline replay) and re-read — idempotent, no second latch or
   event:
   ```
   POST /v1/courses/{courseId}/lessons/{lessonB}/complete   → 200 (percentage still 100)
   GET  /v1/courses/{courseId}/completion                    → 200 { "completed": true, "completedAt": <same> }
   -- course_completion count still 1; CourseCompleted outbox count still 1
   ```

## One-time-latch under later content changes
4. As an instructor, add a **third** countable lesson to the course (012). The learner's live percentage
   now drops below 100, but the completion fact and any issued certificate persist and the event is **not**
   re-emitted:
   ```
   GET /v1/courses/{courseId}/progress    → 200 { "completed": 2, "total": 3, "percentage": 67, ... }
   GET /v1/courses/{courseId}/completion  → 200 { "completed": true, "completedAt": <unchanged> }
   -- CourseCompleted outbox count still 1; the certificate from step "subscriber" below stays valid
   ```

## Worker subscriber (effectively-once fan-out)
5. With the worker relay running, the `course-completed` subscriber consumes the single `CourseCompleted`
   event and, within `runOnce(messageId = <outbox row id>, handler = 'course-completed')`, issues the
   certificate (020), awards the badge/points (024, `sourceType: 'course_completed'`), and sends the
   completion notification (021/033). Drive the **same** event through the dispatcher twice (force a
   redelivery) and confirm:
   ```sql
   SELECT count(*) FROM certificate WHERE course_id = :courseId AND learner_id = :learnerId;            -- 1
   SELECT count(*) FROM gamification_award
     WHERE learner_id = :learnerId AND source_type = 'course_completed' AND source_id = :courseId;       -- 1
   ```
   The certificate verification route still works:
   ```
   GET /v1/certificates/verify?serial={serial}  → 200 { "valid": true, ... }
   ```

## Negative paths
- A learner who has **not** completed the course → `GET …/completion` returns `{ completed: false }`.
- A read under a **different organization** returns `{ completed: false }` (tenant isolation; SC-005).
- Certificate issuance for an uncompleted course is still **refused** (`CertificateNotEarnedError`, 020's
  GATE invariant) — the event drives issuance but the fact is still verified (Art. II).

## Cross-module check
After step 2, certificate issuance (020) and any prerequisite/path gating (012) that read completion via
the `CourseCompletionPort` see `isCompleted === true` — they consume the single durable fact instead of
re-deriving `percentage === 100`, so a later content change (step 4) does not retroactively un-complete the
learner.
