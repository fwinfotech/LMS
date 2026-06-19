# Consumed Contract Operations — Web Experience

**Feature ID:** `030-web-experience`

This feature defines **no new routes** (Art. XI). It is a consumer of existing `/v1` operations owned by
already-delivered backend features. The generated `@repo/api-client` is the canonical contract; any
missing/mis-shaped operation is raised as a contract gap against the owning feature rather than
hand-written. (As-built, reads go through a thin envelope-aware transport — see plan Complexity Tracking.)

## Operations consumed by the as-built surfaces

| Operation | Surface(s) | Owning feature | Query/Mutation key |
|---|---|---|---|
| `POST /v1/auth/login` (X-Org-Id) | Login | 008 auth | login mutation |
| `POST /v1/auth/refresh` | transport (401→refresh→retry) | 008 auth | refresh bridge |
| `GET /v1/catalog/courses?q=` | Catalog, Home (titles) | 014 catalog-search | `['catalog', q]` |
| `GET /v1/me/enrollments` | Home, Course | 015 enrollments-access | `['enrollments', accountId]` |
| `POST /v1/courses/:id/enroll` | Catalog | 015 enrollments-access | `useEnroll` → invalidates `['enrollments']` |
| `GET /v1/courses/:id/progress` | Home, Course | 016 progress-tracking | `['progress', courseId]` |
| `POST /v1/courses/:id/lessons/:lid/complete` | Course | 016 progress-tracking | `useCompleteLesson` → invalidates `['progress', courseId]` |

## Envelope & error semantics consumed (Art. X)

- Responses use the `{ data, meta }` envelope; hooks unwrap `data`.
- `401` → transparent single refresh + retry; on failure → sign out.
- `403` → "not available to you" / not-permitted state.
- `409` → conflict-aware message (e.g. invalid state transition).
- `422` → inline field validation.
- Idempotency for non-idempotent POSTs (enroll, complete) is enforced by the owning backend features
  (015/016); the SPA surfaces the result without producing duplicates.

## Operations for deferred surfaces (NOT yet consumed)

To be bound when the deferred surfaces ship (assessment-taking, grades, certificates, calendar,
notifications, messages, global search/streak): the assessment/submission, grading, certificate,
calendar/ICS, notification, discussion/message, and gamification `/v1` operations owned by features
017-024. These are recorded here for traceability only.
