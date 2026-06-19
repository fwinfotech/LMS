# Research: Instructor Gradebook & Cohort Dashboard

**Feature ID:** `046-instructor-gradebook`

Brief record of the key decisions made building the slice, and the alternatives weighed. This is a
**read-side composition** feature: it introduces no new source of truth, extends 027's
replica-routed, role-gated, owner-scoped reporting approach from aggregate completion to a per-learner
roster, gradebook grid, cohort dashboard, drill-down, and export. Several entries note where the
implementation deliberately narrowed the prompt's scope.

## Decisions

### D1 — Compose read-only over existing tables; no new authoritative record
Every roster row, gradebook cell, cohort figure, and drill-down number is derived from tables the
platform already owns: `enrollment` (015), `lesson_completion` (016), `submission` (018/019 grade
fields), `assessment`/`question` (017), `course`/`lesson` (011/012), `accounts` + `user_profile`
(008/009 identity). **Chosen:** a new `GradebookService` (alongside `AnalyticsService`) running raw
parameterized SQL over `getClient('replica')`, exactly as 027 does. **Alternative:** a persisted
gradebook/rollup table refreshed by a job. **Why:** FR-003 forbids a new authoritative record; live
read keeps every figure consistent with the current enrollment/assessment/lesson set (FR-011) with no
recompute job or cache-invalidation surface; the volumes (a course cohort × its assessments) fit a
single grouped query per view, within the read budget (SC-008). A rollup is deferred (Art. VIII)
until measured latency demands it.

### D2 — Off the transactional path on the read replica (extends 027)
**Chosen:** all reads go through `getClient('replica')` from `@repo/database` (falls back to the
primary when no replica is configured), with `$queryRawUnsafe` and **bound parameters only** —
tenant, owner, course, learner, and the inactivity window are always `$n` binds, never interpolated
(FR-012). **Alternative:** Prisma model queries on the primary client. **Why:** these are heavy
multi-join aggregations (roster × completions, learner × assessment grade matrix); routing them to the
replica keeps the enroll/submit/grade/view transactional p95 untouched (FR-008, Art. IX/VII), matching
the precedent set by `AnalyticsService.completionSummary`.

### D3 — Authorization reuses 027's instructor-owns-course + admin-override gate
**Chosen:** reuse `PolicyService` and the `role` ordering from `modules/auth`. An instructor reaches
only courses where `course.owner_id = actor.accountId`; an org-admin (`canManageMembers`, i.e.
`atLeast(role, 'org_admin')`) reaches any course in their org; a learner is refused at the service
(`atLeast(role, 'instructor')` staff gate, then a per-course ownership check). **Chosen detail:**
rather than reuse 027's blanket SQL `ownerScope` (which silently scopes an instructor's *list* by
owner), course-targeted views first **resolve the course and assert ownership** so a non-owned course
returns a typed `403 ForbiddenError` (the spec's P1 "access is refused" — SC-005), not an empty body.
**Alternative:** controller-only `@Roles` guard. **Why:** Art. V requires resource-scoped authz in the
application layer; the gradebook is per-course so ownership must be checked against the specific course,
not merely filtered.

### D4 — Gradebook cell status read from the submission's grade fields, not stored anew
**Chosen:** a cell's status is derived from the learner's submission(s) for that assessment:
**not-attempted** = no submission row; **submitted-awaiting** = a submission exists with
`status != 'graded'` (`score IS NULL`); **graded** = `status = 'graded'` with `score`/`max_score`
present. The earned-vs-maximum shown is `submission.score` / `submission.max_score` — the same fields
`GradingService.applyGrade` writes (019). When a learner has multiple attempts, the cell reflects the
**latest graded attempt, else the latest attempt** (highest `attempt_number`). **Alternative:**
recompute the grade here from `gradeAnswers`. **Why:** FR-003/FR-010 require reading the authoritative
grade, never re-deriving; the grade already lives on the submission (the unique key
`(tenant, assessment, learner, attempt)` makes "latest attempt" a deterministic `MAX(attempt_number)`).

### D5 — Overall per-learner figure is an unweighted earned-vs-max points total, provisional while ungraded
**Chosen (per Clarification + FR-014):** `earned = SUM(score)` and `outOf = SUM(max_score)` over the
learner's **graded** submissions only; not-yet-graded and not-attempted assessments are excluded from
both sums; the figure is marked `provisional: true` while any in-scope assessment for that learner
remains ungraded (submitted-awaiting or, for a published assessment, not-attempted-yet — provisional
is true whenever fewer than all the course's published assessments are graded for that learner).
**Alternative:** weighted/category roll-up. **Why:** the clarification fixes the unweighted points
total as the least-presumptuous roll-up; weighting can be layered later without changing cell
semantics. No weighting config aggregate is introduced this slice.

### D6 — Completion count reads the authoritative completion signal, not a re-derivation
**Chosen (per FR-010 + Assumption on 034):** the cohort "completed" count and the drill-down's
completed flag read the platform's single completion fact. In the current codebase that fact is
`ProgressService.computeFor(tenant, learner, course).percentage === 100` (016); when 034's
course-completed fact/event is delivered the read switches to that persisted moment. This slice treats
completion as a **read input**, never recomputing its own "complete" rule. **Alternative:** count
learners whose composed `completed/total` equals 1 inline in the gradebook SQL. **Why:** FR-010/SC-007
require the dashboard's completed set to match the platform's single signal exactly; re-deriving in a
second place is precisely the drift 034 exists to prevent.

### D7 — Cohort progress percentage per learner is computed in SQL, mirroring 016's `percentage`
**Chosen:** per-learner course-progress = `round(completed_lessons / published_lessons * 100)`, `0`
when the course has no countable lessons — the exact rule of `progress/domain/progress.ts`'s
`percentage(completed, total)` helper, expressed once in SQL (`COUNT(DISTINCT lc.lesson_id)` over
published, non-deleted lessons). The cohort summary returns the completed count, a progress
**distribution** (bucketed 0 / 1–25 / 26–50 / 51–75 / 76–99 / 100), and the **average** progress.
**Alternative:** call `ProgressService.computeFor` per learner in a loop. **Why:** a per-learner loop is
N round-trips (N+1) and crosses the use-case boundary for a bulk read; a single grouped SQL pass over
`lesson_completion` is the reporting-shaped query Art. IX prescribes. The percentage rule is kept
identical to 016 so a learner at 100% in the cohort view matches their own progress read.

### D8 — "Not-started" and "stalled" signals (per Clarification)
**Chosen:** **not-started** = an `active` enrollment with zero course-progress (no `lesson_completion`
rows in the course). **stalled** = an `active`, not-yet-completed enrollment whose **last learning
activity** — `MAX(lesson_completion.completed_at)` for that learner+course — is older than a
configurable inactivity window (default **14 days**), surfaced as actionable counts on the dashboard.
The window is read from config (`GRADEBOOK_STALLED_DAYS`, default 14) and applied as a bound `$n ||
' days')::interval` parameter. **Alternative:** expected-pace modeling against a course schedule.
**Why:** the clarification fixes inactivity-based at-risk as the signal and explicitly defers
expected-pace (this slice holds no course schedule). "Last activity" is `lesson_completion` because
that is the only per-learner activity timestamp this slice can see; submission timestamps could be
folded in later.

### D9 — Withdrawn learners excluded by default; opt-in filter, visibly marked (per Clarification + FR-013)
**Chosen:** roster and gradebook queries filter `enrollment.status = 'active'` by default. A
`?includeWithdrawn=true` query flag widens to include `withdrawn` rows, which carry their `status` so
the UI marks them. The cohort dashboard's not-started/stalled signals only ever consider `active`
enrollments. **Alternative:** include all and let the UI hide them. **Why:** the clarification is
fail-closed — departed learners' data is not surfaced unless deliberately requested; doing the filter
in SQL (not the UI) keeps withdrawn learners out of the default payload entirely.

### D10 — Synchronous CSV export reusing 027's `toCsv`, audited, name+email only (per Clarification + FR-015)
**Chosen:** the export is generated synchronously from the same in-scope gradebook/roster query and
serialized with the existing pure RFC-4180 `toCsv(columns, rows)` from `analytics/domain/csv.ts` (no
new CSV dependency). It carries **learner name (`user_profile.display_name`) and email
(`accounts.email`) only** — no phone/address/other profile fields — and is **audited** via the shared
`AuditRecordPort` (`gradebook.exported`, recording exporter, course, time). It honors the same
ownership/tenant scope and the withdrawn-exclusion as the on-screen view (rows match — SC-006).
**Alternative:** a background BullMQ export job with a signed-URL artifact (027's deferred large-export
path), or consent-gating the export. **Why:** cohort sizes here are small enough for a synchronous
response within the request budget; the clarification rules the export a legitimate, non-consent-gated
but scope-enforced-and-audited teaching purpose under DPDP, minimized to name+email. Background export
is deferred until exports outgrow the request budget.

### D11 — Identity (name, email) joined from `user_profile` + `accounts`, no new PII capture
**Chosen:** learner display name from `user_profile.display_name` and email from `accounts.email`,
joined by `account_id`/`learner_id`. No phone or other profile fields are read or returned anywhere in
this slice. **Alternative:** a denormalized identity column on enrollment. **Why:** these are the
existing identity fields; restricting reads to name+email keeps the surface minimized (Art. VI) and is
exactly what the audited export carries.

### D12 — Frontend lands in `apps/web` alongside the existing `Teach` (041) console
**Chosen:** the instructor cockpit is added to `apps/web` under a new `/teach/courses/:courseId/...`
surface (roster, gradebook grid, cohort dashboard, learner drill-down, export button), consuming the
generated `@repo/api-client` via TanStack Query hooks in `lib/api-hooks.ts`, built from
`@repo/ui-web` + `@repo/design-tokens` — matching the existing `features/teach.tsx` grading console
(041). **Alternative:** ship backend-only like 027 did. **Why:** the spec's user stories are
instructor-facing views; 041 already established the instructor web surface and hook pattern, so the
cockpit composes naturally there. Admin-app parity is a follow-up.

## Open follow-ups (carried, not blocking)
- A persisted gradebook/cohort rollup + TTL'd cache if cohort×assessment read latency grows (D1, Art.
  VIII).
- Background (BullMQ) CSV/XLSX export with a signed-URL artifact for very large cohorts (D10, 027's
  deferred path).
- Weighted / category-based overall grade roll-up and a weighting config aggregate (D5, FR-014).
- Expected-pace at-risk modeling once a course schedule exists; folding submission activity into the
  "last activity" signal (D8).
- Switching the completion read to 034's persisted course-completed fact/event once delivered (D6).
- Admin-app (`apps/admin`) parity of the cohort dashboard and org-wide gradebook (D12).
