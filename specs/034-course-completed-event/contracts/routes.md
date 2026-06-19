# Contracts: Course Completion Event — REST routes & internal contracts

**Feature ID:** `034-course-completed-event`

This slice is **mostly internal** (a domain latch + an outbox event + a worker subscriber). It adds
exactly **one new read route** and **no new write route** — the completion latch is a side-effect of the
existing 016 completion POST. The route is versioned under `/v1`, requires a valid access token
(`JwtAuthGuard`), and derives the organization and learner from the authenticated principal. OpenAPI tag:
`progress`.

## Read the course completion fact (own)

```
GET /v1/courses/{courseId}/completion
```

Returns the authoritative completion fact for the authenticated learner and course: whether they have
completed it (the latch exists) and the immutable first-completion moment. This is the durable fact, **not**
the live percentage — `completed` stays `true` even if the on-read percentage later drops below 100 after
new countable lessons are added.

- **Auth:** authenticated learner; reads only their own completion fact.
- **Request body:** none (path param only).
- **Success:** `200 OK` with `CourseCompletionFact`:

```json
{ "completed": true, "completedAt": "2026-06-20T10:15:00.000Z" }
```

For a learner who has not yet completed the course:

```json
{ "completed": false, "completedAt": null }
```

- **Errors:**
  - `401 Unauthorized` — missing/invalid token.
  - *(No 403/404 — an uncompleted course returns `completed: false` rather than 404, mirroring 016's
    progress read. (inferred))*

*(No `Idempotency-Key` — this is a read. The only mutation in this slice is the existing, naturally
idempotent `POST /v1/courses/{courseId}/lessons/{lessonId}/complete` (016), which now additionally latches
the course completion on its first 100% and is still idempotent on repeat. (inferred))*

## Existing write route (016) — unchanged shape, new side-effect

```
POST /v1/courses/{courseId}/lessons/{lessonId}/complete   (owned by 016)
```

Still records the lesson completion idempotently and returns the recomputed `CourseProgress`. **New
side-effect:** when this call is the one that first brings `percentage` to 100, it also establishes the
`CourseCompletion` latch and emits one `CourseCompleted` event (in the same tx). Repeated calls, offline
replays, and re-reads never produce a second latch or event. The response body is unchanged.

## Internal contracts (non-HTTP)

### Domain event — `CourseCompleted` (the new fact, via the 003 outbox)
Appended to `outbox_event` in the same transaction as the latch insert, on first latch only.

```jsonc
{
  "eventType": "CourseCompleted",
  "aggregateType": "CourseCompletion",
  "aggregateId": "<course_completion id>",
  "tenantId": "<org id>",
  "occurredAt": "2026-06-20T10:15:00.000Z",
  "payload": { "learnerId": "<id>", "courseId": "<id>", "completedAt": "2026-06-20T10:15:00.000Z" }
}
```

- **Single subscriber owner (Art. XIV):** the worker registers exactly one handler for `CourseCompleted`
  on the `InMemoryEventBus` driving the `OutboxDispatcher` (`apps/worker`). A second registration throws
  by design.
- **Effectively-once (Art. VII):** the handler body runs inside `runOnce(messageId = <outbox row id>,
  handler = 'course-completed', fn)`. A redelivered/retried event short-circuits with `ran: false`.
- **Fan-out (all idempotent on their own keys):**
  - **Certificates (020)** — issue the certificate for `(tenant, course, learner)`; idempotent via the
    `(tenantId, courseId, learnerId)` unique constraint; issuance still verifies the completion fact
    (GATE invariant, Art. II).
  - **Gamification (024)** — `GamificationService.award({ sourceType: 'course_completed', sourceId:
    courseId, … })`; idempotent on `(learner, sourceType, sourceId)`.
  - **Notifications (021/033)** — `NotificationsService.notify(...)` a "course completed" notification to
    the learner.

### Application port — `CourseCompletionPort` (in-process, consumed by 020 and gating)
```ts
interface CourseCompletionPort {
  isCompleted(tenantId: string, learnerId: string, courseId: string): Promise<boolean>;
  completedAt(tenantId: string, learnerId: string, courseId: string): Promise<Date | null>;
}
```
Implemented by `CourseCompletionAdapter` over the `course_completion` table; exported from the progress
module so certificate issuance (020) and prerequisite/path gating (012) read the durable fact instead of
re-deriving `percentage === 100`.

## Deferred (not in this release)

- A paginated **`GET /v1/me/completed-courses`** collection for a learner dashboard.
- A learner **re-completion** signal/route (one-time-latch policy forbids re-firing this release).
- A **backfill** trigger for historical 100%-but-unlatched learners. (inferred)
