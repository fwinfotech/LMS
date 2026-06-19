# API Contracts: Analytics & Reporting

**Feature ID:** `027-analytics-reporting` · base path `/v1` · tag `analytics`

> Surfaced in the OpenAPI 3.1 doc and regenerated into `@repo/api-client`. All routes require
> `JwtAuthGuard`. Every authz failure is the shared typed `ForbiddenError` (**403**, machine-readable
> code + correlation id). All routes are **GET** (read-only); no `Idempotency-Key`. Reporting reads run
> on the read replica, off the transactional path.

## GET /v1/analytics/enrollment-trends — new enrollments per day
- **Auth:** `JwtAuthGuard`; requires ≥ instructor (`assertStaff`).
- **Query:** `days?` — trailing window, clamped to `[1, 365]`, default `30`.
- **Scope:** tenant of the caller; an **instructor** is scoped to courses they own; admins+ see the org.
- **Response:** `Array<{ day: string /* YYYY-MM-DD */, enrollments: number }>` ordered by day.
- **Errors:** **403** `ForbiddenError` — caller is below instructor (e.g. a learner).

## GET /v1/analytics/completion — per-course completion summary
- **Auth:** `JwtAuthGuard`; requires ≥ instructor.
- **Scope:** tenant of the caller; instructor scoped to own courses; admins+ see the org. Excludes
  soft-deleted courses.
- **Response:** `Array<{ courseId, title, enrolled, completed, completionRate }>` ordered by title.
- **Errors:** **403** `ForbiddenError` — below instructor.

## GET /v1/analytics/role-distribution — account counts by role
- **Auth:** `JwtAuthGuard`; requires org-admin policy (`assertAdmin` → `PolicyService.canManageMembers`).
- **Scope:** tenant of the caller; non-deleted accounts.
- **Response:** `Record<string, number>` (role → count).
- **Errors:** **403** `ForbiddenError` — caller is not an administrator (instructors included).

## GET /v1/analytics/platform-health — operational signals
- **Auth:** `JwtAuthGuard`; requires `super_admin` (platform administrator).
- **Scope:** **global** (not tenant-scoped) — reads the async backbone.
- **Response:** `Record<string, number>` — `outbox_pending`, `outbox_failed`, `outbox_dead`,
  `messages_processed`.
- **Errors:** **403** `ForbiddenError` — any non-platform-admin (org admins included).

## GET /v1/analytics/completion.csv — export completion as a file
- **Auth:** `JwtAuthGuard`; same gate as `/completion` (≥ instructor; instructor scoped to own courses).
- **Response:** `text/csv; charset=utf-8` body; columns
  `courseId,title,enrolled,completed,completionRate`; rows match `/v1/analytics/completion` for the same
  caller/scope (RFC-4180 quoting).
- **Errors:** **403** `ForbiddenError` — below instructor.

## Typed-error summary
| Code | When |
|---|---|
| 403 | learner reaches any analytics; instructor reaches role-distribution/platform-health; org admin reaches platform-health; (instructor own-course scoping silently excludes others' courses rather than erroring) |

> **Not in this slice** (plan-only, deferred): `GET /v1/analytics/overview`,
> `GET /v1/analytics/courses/:courseId`, `GET /v1/analytics/cohorts`, `POST /v1/analytics/exports`,
> `GET /v1/analytics/exports/:id`, and the **409** export-not-ready / **422** invalid-filter typed
> errors — these belong to the deferred rollup + background-export design (see plan Complexity Tracking).

## Events emitted (not HTTP)
- None. Reporting is read-only.
