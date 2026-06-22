# Contract — Courses (037, US1)

Implemented in `apps/api/src/courses/courses-admin.controller.ts` (`CoursesAdminService`). The reusable curriculum shell: create (DRAFT) / list / get / publish / archive. Org-wide reads (a course is not own-scoped — the cohort is the own-scope unit). All routes `@OrgScoped`; a foreign `:orgId` → **404**.

## POST `/orgs/{orgId}/courses` — create a course

- **Permission:** `course:manage`. **Status:** 201.
- **Body — `CreateCourseDto`:**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `slug` | string | yes | ≤ 120; a stable per-org identifier (unique per org; create idempotent-shaped) |
| `title` | string | yes | ≤ 300; a business label (no PII) |
| `creditValue` | integer ≥ 0 | no | credits carried onto a completion certificate (default 0) |
| `completionRule` | `CompletionRuleDto` | no | `{ minSessionsAttended? ≥0, minAttendancePercent? 0–100 }`; omit ⇒ SAFE_DEFAULT (every session attended) |
| `certificateExpiryDays` | integer ≥ 0 | no | cert validity window in days; omit ⇒ never expires |

- **Response — `CourseDto`:** `{ id, slug, title, status: "DRAFT", creditValue, completionRule: CompletionRuleDto | null, certificateExpiryDays: number | null, createdAt }`.
- **Errors:** duplicate `(org, slug)` → **409 COURSE_CONFLICT**; bad/extra field → **400 VALIDATION_FAILED**.
- **Audit:** `course.created` (slug + status, PII-free).

## GET `/orgs/{orgId}/courses` — list courses

- **Permission:** `course:read`. **Status:** 200.
- **Query — `ListCoursesQueryDto`:** `status?` (`DRAFT|PUBLISHED|ARCHIVED`), `limit?` (default 25, ≤ `MAX_PAGE_LIMIT`), `cursor?` (id cursor).
- **Response — `CourseListDto`:** `{ items: CourseDto[], nextCursor: string | null }` (ordered `createdAt desc, id desc`).

## GET `/orgs/{orgId}/courses/{courseId}` — get one course

- **Permission:** `course:read`. **Status:** 200 → `CourseDto`.
- **Errors:** not visible under the tenant → **404 COURSE_NOT_FOUND**.

## POST `/orgs/{orgId}/courses/{courseId}/publish` — publish (DRAFT → PUBLISHED)

- **Permission:** `course:manage`. **Status:** 200 → `CourseDto` (status `PUBLISHED`, stamps `publishedAt`).
- **Idempotent:** already `PUBLISHED` → no-op return.
- **Errors:** an `ARCHIVED` course → **409 COURSE_CONFLICT**; not found → **404 COURSE_NOT_FOUND**.
- **Audit:** `course.published`.

## POST `/orgs/{orgId}/courses/{courseId}/archive` — archive (→ ARCHIVED)

- **Permission:** `course:manage`. **Status:** 200 → `CourseDto` (status `ARCHIVED`, stamps `archivedAt`).
- **Idempotent:** already `ARCHIVED` → no-op return.
- **Errors:** not found → **404 COURSE_NOT_FOUND**.
- **Audit:** `course.archived`.
