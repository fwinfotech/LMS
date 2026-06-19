# Data Model: Instructor Gradebook & Cohort Dashboard

**Feature ID:** `046-instructor-gradebook`

> **No new persisted entities.** This slice is a read-side composition: it reads existing tables
> (`enrollment`, `lesson_completion`, `submission`, `assessment`, `question`, `course`, `lesson`,
> `accounts`, `user_profile`) and returns derived read-models. The only write is an append-only
> `AuditRecord` on export (FR-015), via the existing `AuditRecordPort` — no new table. The rollup /
> cache entities that a denormalized gradebook would need are **deferred** (see plan Complexity
> Tracking, Art. VIII).

## Read-models (returned shapes — not persisted)

### RosterEntry  *(FR-001, FR-013)*
One enrolled learner in a course.

| Field | Type | Notes |
|---|---|---|
| `learnerId` | string (UUID) | `enrollment.learner_id` |
| `name` | string | `user_profile.display_name` (identity, name+email only — D11) |
| `email` | string | `accounts.email` |
| `status` | `'active' \| 'withdrawn'` | `enrollment.status`; withdrawn shown only when explicitly requested and marked (FR-013) |
| `enrolledAt` | string (ISO-8601 UTC) | `enrollment.enrolled_at` |
| `progressPercentage` | number `0..100` | per-learner course-progress (D7, same rule as 016 `percentage`) |
| `completed` | boolean | reads the authoritative completion signal (D6, FR-010) |

### GradebookCell  *(FR-002, FR-014)*
The intersection of one learner and one published assessment.

| Field | Type | Notes |
|---|---|---|
| `learnerId` | string (UUID) | row key |
| `assessmentId` | string (UUID) | column key |
| `status` | `'not_attempted' \| 'submitted' \| 'graded'` | derived from the learner's latest submission (D4) |
| `score` | number \| null | `submission.score` of the reflected attempt; null unless `graded` |
| `maxScore` | number \| null | `submission.max_score`; null unless `graded` |

### GradebookGrid  *(FR-002, FR-014)*
The assembled matrix returned for a course.

| Field | Type | Notes |
|---|---|---|
| `courseId` | string (UUID) | |
| `assessments` | `{ assessmentId, title, maxPoints }[]` | columns = the course's **published** assessments (017); `maxPoints` = `SUM(question.points)` (`totalPoints`, 019) |
| `rows` | `GradebookRow[]` | one per in-scope learner |

`GradebookRow` = `{ learnerId, name, email, status, cells: GradebookCell[], overall: OverallGrade }`.

### OverallGrade (value object)  *(FR-014, D5)*
Unweighted earned-vs-maximum points total over the learner's **graded** assessments.

| Field | Type | Notes |
|---|---|---|
| `earned` | number | `SUM(score)` over graded submissions in scope |
| `outOf` | number | `SUM(max_score)` over those same graded submissions |
| `percentage` | number `0..100` | `outOf === 0 ? 0 : round(earned / outOf * 100)` |
| `provisional` | boolean | `true` while any in-scope published assessment is not yet graded for this learner |

### CohortSummary  *(FR-004, D7, D8)*
For one course.

| Field | Type | Notes |
|---|---|---|
| `enrolled` | number | distinct **active** learners |
| `completed` | number | learners matching the authoritative completion signal (D6, FR-010) |
| `averageProgress` | number `0..100` | mean of per-learner `progressPercentage` |
| `distribution` | `Record<bucket, number>` | counts in buckets `0`, `1-25`, `26-50`, `51-75`, `76-99`, `100` |
| `notStarted` | number | active enrollments with zero course-progress |
| `stalled` | number | active, not-yet-completed enrollments inactive beyond the window (default 14 days) |

### LearnerDrilldown  *(FR-005)*
For one learner in one course.

| Field | Type | Notes |
|---|---|---|
| `learnerId`, `name`, `email` | string | identity (name+email only) |
| `progressPercentage` | number `0..100` | course-progress (D7) |
| `completedLessons` | number | completed countable lessons |
| `totalLessons` | number | published, non-deleted lessons |
| `completedLessonIds` | string[] | the learner's completed lesson ids in the course |
| `completed` | boolean | authoritative completion signal (D6) |
| `assessments` | `GradebookCell[]` (with `title`, `maxPoints`) | per-assessment status + grade for this learner |
| `overall` | `OverallGrade` | this learner's overall figure |

### GradebookExport (CSV value transform)  *(FR-009, FR-015, D10)*
A CSV document produced by `toCsv(columns, rows)` (reused from `analytics/domain/csv.ts`). Columns:
`learnerId, name, email, status, progressPercentage, <one column per published assessment>,
overallEarned, overallOutOf, overallPercentage, provisional`. Rows match the on-screen gradebook for
the same course/scope/withdrawn-filter (SC-006). Carries **name + email only** (no phone/address).

## Value objects / transforms

- **progressPercentage** — `total <= 0 ? 0 : min(100, round(completed / total * 100))`, identical to
  016's `progress/domain/progress.ts` `percentage(completed, total)` helper, expressed in SQL (D7).
  Kept byte-for-byte consistent so a 100% learner here matches their own progress read.
- **OverallGrade** — pure function `overall(gradedPairs: {score, max}[]) -> { earned, outOf,
  percentage, provisional }` in `gradebook/domain/overall.ts`; `provisional` is supplied by the caller
  (whether all published assessments are graded for the learner). Unit-tested independently.
- **InactivityWindow** — `days` from config (`GRADEBOOK_STALLED_DAYS`, default 14), clamped `[1, 365]`,
  applied as a bound `($n || ' days')::interval` parameter (never interpolated).
- **CSV document** — `toCsv(columns, rows)` reused unchanged (RFC-4180; quotes fields containing
  `, " \n \r`; doubles embedded quotes).

## Invariants

- **INV-1 (tenant isolation, Art. IV):** every query filters `tenant_id = $1`; no roster row, cell,
  figure, or export crosses organizations (FR-007, SC-004).
- **INV-2 (owner scoping, Art. V):** course-targeted reads first resolve the course and assert
  `course.owner_id = actor.accountId` for instructors (admins+ skip); a non-owned/foreign course
  yields `403`, not data (FR-006, SC-003/SC-005, D3).
- **INV-3 (role gating, Art. V):** every view requires `atLeast(role, 'instructor')`; a learner is
  refused (FR-006, SC-005).
- **INV-4 (injection safety, FR-012):** tenant, owner, course, learner, and the inactivity window are
  always **bound parameters** — never string interpolation — even with `$queryRawUnsafe`.
- **INV-5 (read-only / off-path, Art. IX/VII):** all reads run on the read-replica client; no writes
  except the append-only export `AuditRecord`; the transactional path is never touched (FR-008,
  SC-008).
- **INV-6 (no re-derived authority, FR-003/FR-010):** grades are read from `submission` (never
  recomputed here); the "completed" set reads the single completion signal (never re-derived) so the
  dashboard matches it exactly (SC-007).
- **INV-7 (current shape, FR-011):** columns are the course's **currently** published assessments and
  progress uses the **currently** published lessons; a removed assessment/lesson drops out on the next
  read (no stale shape).
- **INV-8 (default-active, FR-013):** roster/gradebook default to `status = 'active'`; withdrawn rows
  appear only on `includeWithdrawn=true` and carry `status='withdrawn'`; cohort signals consider only
  active enrollments.
- **INV-9 (minimized PII, Art. VI / FR-015):** only `display_name` + `email` leave the boundary; no
  phone/address/other profile field is read or exported.

## Reads vs the source tables

| Source table | Used for | Tenant / scope keys |
|---|---|---|
| `course` | course resolution + ownership; `maxPoints` join | `tenant_id`, `owner_id`, `deleted_at` |
| `enrollment` | roster rows, cohort denominators, active/withdrawn filter | `tenant_id`, `course_id`, `status` |
| `accounts` + `user_profile` | learner name + email (D11) | `tenant_id`, `account_id` |
| `lesson` + `lesson_completion` | per-learner progress, completed-lesson set, last-activity | `tenant_id`, `course_id`, `deleted_at`, `published` |
| `assessment` (published) + `question` | gradebook columns, `maxPoints` (`SUM(points)`) | `tenant_id`, `course_id`, `published`, `deleted_at` |
| `submission` | cell status + grade, overall total, latest attempt | `tenant_id`, `assessment_id`, `learner_id`, `attempt_number` |

## Indexes

Relies on existing tenant-scoped indexes — `course(tenant_id, owner_id)`,
`enrollment(tenant_id, course_id)` and `enrollment(tenant_id, learner_id)`,
`lesson_completion(tenant_id, learner_id, course_id)`, `assessment(tenant_id, course_id)`,
`submission(tenant_id, assessment_id)` and `submission(tenant_id, learner_id)`,
`accounts(tenant_id)`, `user_profile(account_id)` (from 002/006/008/009/015/016/017/018). **No new
index** introduced this slice; revisit if a rollup (D1) is added or cohort×assessment scan latency is
measured high.

## Domain events

- **None emitted.** All reads are non-mutating. The only write is the append-only export
  `AuditRecord` (`gradebook.exported`, payload `{ courseId, rowCount, includeWithdrawn }`) — recorded
  via the shared `AuditRecordPort`, never deleted (Art. II/IX).

## Migration notes

- **No Prisma migration.** No schema change; nothing added to `prisma/migrations` or
  `migrations-extra/append_only.sql` (the audit table and its append-only trigger already exist from
  the audit slice). If a future rollup is introduced, it lands as its own migration with tenant-aware
  indexes (Art. IV).
