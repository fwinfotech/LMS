# API Contracts: Discussions & Messaging

**Feature ID:** `022-discussions-messaging`
**OpenAPI tag:** `discussions` · all routes versioned `/v1`, guarded by `JwtAuthGuard`.

> Reflects the **built slice**. Direct-message, moderation, report, and author edit/delete routes from
> the source plan are **not** implemented (inferred). No `Idempotency-Key` is required on these POSTs
> in this slice.

## Threads

### `POST /v1/courses/:courseId/threads`
Create a discussion thread (and its opening post) in a course.
- **Body:** `{ title: string (1–200), body: string (1–10000), kind?: "thread" | "announcement" }`
- **Auth:** participant of the course (owner / org-admin / enrolled). `kind = "announcement"` requires
  staff (owner or org-admin).
- **201:** `{ id, title, kind }`
- **Errors:**
  - `403` not a participant of the course; or non-staff attempting an announcement (`ForbiddenError`).
  - `404` course not found in tenant (`NotFoundError`).
  - `422` body fails validation (length caps / missing fields, via `ValidationPipe`).

### `GET /v1/courses/:courseId/threads`
List a course's threads, newest first (bounded at 100).
- **Auth:** participant of the course.
- **200:** `[{ id, title, kind, authorId, createdAt }]`
- **Errors:** `403` not a participant; `404` course not found.

## Posts

### `POST /v1/courses/:courseId/threads/:threadId/posts`
Add a reply to a thread.
- **Body:** `{ body: string (1–10000) }`
- **Auth:** participant of the course.
- **201:** `{ id }`
- **Errors:** `403` not a participant; `404` course or thread not found; `422` body validation.

### `GET /v1/courses/:courseId/threads/:threadId/posts`
List a thread's posts, oldest first (bounded at 500).
- **Auth:** participant of the course.
- **200:** `[{ id, authorId, body, createdAt }]`
- **Errors:** `403` not a participant; `404` course or thread not found.

## Error semantics

| Status | Code (typed) | When |
|---|---|---|
| 403 | `ForbiddenError` | not enrolled / not owner / not org-admin; non-staff announcement |
| 404 | `NotFoundError` | course or thread not found within the caller's tenant |
| 422 | validation | DTO length caps / shape (global `ValidationPipe`) |

> No `409` paths in this slice (no moderation state machine / no idempotency-dedup conflict). The
> source plan's `409` (invalid moderation transition / duplicate) applies to deferred scope.

## Deferred routes (in source plan; NOT implemented)

- `GET /v1/threads/:id`, `PATCH/DELETE /v1/posts/:id` (author edit/delete)
- `GET/POST /v1/conversations`, `POST /v1/conversations/:id/messages`, `POST /v1/conversations/:id/read`
- `POST /v1/courses/:courseId/announcements` (dedicated announcement route with `Idempotency-Key`)
- `POST /v1/{posts|messages|announcements}/:id/reports`
- `POST /v1/{posts|messages|threads|announcements}/:id/moderation` (hide/remove/restore)
