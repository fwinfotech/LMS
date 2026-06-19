# Implementation Plan: Instructor Gradebook & Cohort Dashboard

**Feature ID:** `046-instructor-gradebook`
**Inputs:** `speckit-prompts/046-instructor-gradebook/plan.md` · spec: `specs/046-instructor-gradebook/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 (Vite SPA) for the instructor
  web cockpit.
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) with read-replica routing via
  `@repo/database` `getClient('replica')`, raw parameterized SQL (`$queryRawUnsafe` with bound params)
  for every aggregation, `@nestjs/swagger`; auth from `modules/auth` (`JwtAuthGuard`, `PolicyService`,
  `atLeast`/`role`, `CurrentUser`, `Principal`); `AuditRecordPort` + `CLOCK` from `common/tokens` for
  the export audit; the pure `toCsv` reused from `analytics/domain/csv.ts`; `ForbiddenError`/
  `NotFoundError` from `@repo/shared-kernel`. **Reads the authoritative completion signal**
  (`ProgressService.computeFor` today; 034's course-completed fact when delivered) rather than
  re-deriving completion. Frontend: TanStack Query v5 over the generated `@repo/api-client`, React
  Router v7, `@repo/ui-web` + `@repo/design-tokens` (mirrors `features/teach.tsx`, 041).
- **Storage:** PostgreSQL — **no new Prisma models.** Reads existing tables `course`, `enrollment`,
  `lesson`, `lesson_completion`, `assessment`, `question`, `submission`, `accounts`, `user_profile`.
  Heavy multi-join reads route to the **read replica** (`getClient('replica')`, falls back to primary
  when unset). All SQL is parameterized (tenant/owner/course/learner/window bound, never interpolated).
  The only write is an append-only `AuditRecord` on export.
- **Testing:** Vitest — unit (pure `overall(...)` earned/outOf/percentage/provisional; the SQL
  percentage/bucket rule mirrored from 016), integration (raw-SQL roster, grid cells incl.
  not-attempted/submitted/graded + latest-attempt, cohort distribution + not-started/stalled, learner
  drill-down, CSV rows == grid), invariant-gate (instructor-owns-course refusal, learner refusal,
  cross-tenant isolation, withdrawn-default-excluded, export audit written + name/email-only),
  contract (OpenAPI output + generated-client compatibility).
- **Target Platform:** api (read-only `modules/gradebook` endpoints) + `apps/web` (instructor cockpit).
  No worker jobs.
- **Project Type:** Web application (SpecKit Option 2) within the 4-app monorepo; this feature touches
  `apps/api` and `apps/web`.
- **Performance Goals:** gradebook/cohort reads off the transactional path (read replica) so the
  enroll/submit/grade/view transactional p95 stays within budget (SC-008); a course-cohort gradebook
  (cohort × its assessments) targets sub-second on seeded data; figures computed live per request (no
  cache/rollup this slice).
- **Constraints:** tenant isolation (IV) on every query (`tenant_id = $1`); resource-scoped
  instructor-owns-course authz + admin override + learner-refused, enforced in the application layer
  (V); reads strictly off the primary/request path on the replica (IX/VII); injection-safe bound params
  (FR-012); name+email-only PII, export audited not consent-gated per the clarification (VI); typed
  errors `403` `ForbiddenError` (learner / course-not-in-scope) and `404` `NotFoundError` (learner not
  in course); `/v1` versioned routes (X); withdrawn-excluded-by-default (FR-013); timestamps UTC,
  INR/locale formatting in the UI (XV).
- **Scale/Scope:** organizations up to ~100k enrollments; a course cohort up to a few thousand learners
  × its published assessments; concurrent instructor viewers per org in the low hundreds; figures
  computed live (no rollup/cache this slice).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. IX/VII (replica-routed read-only composition, off the
  request path; export audit append-only), IV (every query tenant-keyed `tenant_id = $1`), V
  (resource-scoped instructor-owns-course resolved-and-asserted, admin override, learner refused —
  enforced in `GradebookService`, not the controller), VI (name+email-only, minimized; export audited
  per the clarification), FR-012 (all scope inputs bound params, never interpolated), II/IX (export
  writes an append-only `AuditRecord`; FR-003/FR-010 — no re-derived authoritative grade/completion),
  XII (thin controller → `GradebookService` → ports/`@repo/database`; pure domain transforms), XI
  (Swagger-tagged routes, client regenerated), XVII (strict TS, no `any`), XIX (web cockpit via
  TanStack Query over the generated client + design system).
- [x] Gate 2 (post-design): re-checked. Deviations from the prompt (no rollup/cache models, synchronous
  CSV instead of a background export job, no weighting config, completion read from the existing signal
  pending 034, no admin-app surface this slice) recorded in Complexity Tracking; all are scope
  reductions, not constitution violations. The completion count reads the platform's single signal
  (FR-010/SC-007) rather than introducing a second derivation.

## Design notes

- **data-model.md:** No new persisted entities. Read-models `RosterEntry`, `GradebookCell`,
  `GradebookGrid`/`GradebookRow`, `CohortSummary`, `LearnerDrilldown`, `GradebookExport`; value object
  `OverallGrade` (unweighted earned/outOf/percentage + `provisional`, FR-014). Invariants:
  tenant-isolation, instructor-owns-course scoping, role-gating, injection-safe binds, read-only/off-
  path, no re-derived authority, current-shape, default-active, minimized-PII. The only write is the
  append-only export `AuditRecord`.
- **contracts/:** `GET /v1/gradebook/courses/{courseId}/roster`, `/grid`, `/cohort`,
  `/learners/{learnerId}`, `/export.csv` (all under `@ApiTags('gradebook')`). Typed errors: **403**
  `ForbiddenError` (learner refused, course not owned / not in org), **404** `NotFoundError` (learner
  not enrolled in the course). `includeWithdrawn` query flag (FR-013). No `Idempotency-Key` (all GET).
  OpenAPI 3.1; `@repo/api-client` regenerated.
- **application:** one `GradebookService` with `roster` / `grid` / `cohort` / `learnerDrilldown` /
  `exportCsv`. Each first **resolves the course and asserts ownership/role** (instructor → `owner_id`,
  admin+ → org, learner → refused) before any data read — authz in the service, not the controller.
  The export additionally writes the `gradebook.exported` `AuditRecord` via `AuditRecordPort`. Pure
  `overall(...)` and the percentage/bucket SQL mirror 016/019 so figures match their source.
- **infrastructure:** reads via `getClient('replica')` from `@repo/database`; raw parameterized SQL;
  `bigint` counts cast to `Number`; the inactivity window bound as `($n || ' days')::interval` from
  `GRADEBOOK_STALLED_DAYS`. No BullMQ queues, no `@nestjs/schedule`, no Redis cache this slice.
- **presentation:** thin `GradebookController` (`@UseGuards(JwtAuthGuard)`); `@CurrentUser()`
  principal; `export.csv` sets `Content-Type: text/csv; charset=utf-8`. No DTO body (path + query
  params only); `includeWithdrawn` parsed/validated at the boundary.
- **frontend:** `apps/web` instructor cockpit under `/teach/courses/:courseId` (roster table,
  gradebook grid, cohort dashboard cards, learner drill-down, export button) via TanStack Query hooks
  in `lib/api-hooks.ts` over `@repo/api-client`; `@repo/ui-web` + `@repo/design-tokens`; WCAG 2.1 AA
  (semantic table headers, keyboard nav), light/dark, `prefers-reduced-motion`, localized + INR/locale
  number formatting (XV/XVI). Composes alongside the existing `features/teach.tsx` (041).
- **observability:** reads/export inherit platform OpenTelemetry tracing + Pino correlation-ID logging;
  the export emits an audited `gradebook.exported` record (no PII in logs). SLO signals: gradebook/
  cohort read latency, replica routing, export count.
- **quickstart.md:** seed an org with a course (owned by instructor A), enrolled learners at varying
  progress, published assessments with graded/ungraded/no-submission states; hit roster/grid/cohort/
  drill-down/export as A; verify instructor B (non-owner) and a learner are refused, and a second org
  sees nothing.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| No persisted gradebook/cohort rollup or cache | Live replica-routed composition meets the demo/cohort-scale need without a new table or scheduler, and stays consistent with the current enrollment/assessment/lesson set (FR-003/FR-011) | Pre-aggregation adds idempotent jobs, missed-tick alarms, and cache invalidation on every enroll/grade/lesson change — deferred (Art. VIII) until measured latency requires it |
| Synchronous CSV export (no BullMQ job / signed-URL artifact) | Cohort sizes here fit a synchronous response within the request budget; reuses the tested `toCsv` (027) | Background export + notification is 027's deferred large-export path; deferred until exports outgrow the request budget |
| Completion read from `ProgressService.computeFor` (`% == 100`), not 034's course-completed fact/event | 034's persisted completion fact is assumed but not yet built in the live codebase; the percentage==100 signal is the current single source and is read, not re-derived (FR-010) | Re-deriving a separate "complete" rule in gradebook SQL is exactly the drift 034 prevents; the read swaps to 034's fact once delivered, no contract change |
| No weighted / category-based overall roll-up (FR-014 unweighted points total only) | The clarification fixes the unweighted earned-vs-max total as the cell-stable roll-up | A weighting config aggregate has no current consumer and would change nothing about cell semantics; deferred |
| No admin-app (`apps/admin`) surface this slice | Org-admin authorization is already supported on the API; the web cockpit targets the instructor stories first (matching 041) | A second SPA surface is additive; deferred to a follow-up over the same endpoints |
| Export audited but not consent-gated | The clarification rules cohort-roster export a legitimate teaching purpose under DPDP, minimized to name+email, tenant-bounded, scope-enforced, and audited rather than blocked | A consent gate would block a lawful teaching action; FR-015 instead requires minimization + audit, which this honors |
| Learner-not-in-course surfaces as 404 (drill-down) | Reuses shared `NotFoundError`; a learner outside the course is "not found in this course" without leaking whether the account exists in another course | A 403 would imply an authorization conflict on an existing in-scope resource; the learner simply isn't enrolled here |
