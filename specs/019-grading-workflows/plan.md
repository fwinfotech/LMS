# Implementation Plan: Grading Workflows

**Feature ID:** `019-grading-workflows`
**Inputs:** `speckit-prompts/019-grading-workflows/plan.md` · spec: `specs/019-grading-workflows/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). No UI shipped in this slice (the
  instructor grading-queue and learner Grades views described in the source plan were not built —
  see Complexity Tracking).
- **Primary Dependencies:** NestJS 11, `@nestjs/swagger`, class-validator; the shared-kernel `Clock` and
  `AuditRecordPort`. Reuses the assessments and submissions modules directly. *(inferred: the source plan
  named Prisma 7, Redis/BullMQ, the transactional outbox, and TanStack Query/React — none are used by the
  grading module itself; grades persist through the submissions repository, and grading runs on the
  request path.)*
- **Storage:** PostgreSQL — no grading-owned tables. Grade data lives on the existing `Submission` row
  (`score`, `maxScore`, `feedback`, `status` [`submitted|grading|graded`], `gradedAt`, `gradedBy`),
  written via `submissions.applyGrade`. At-most-one-grade-per-submission is structural (the grade is the
  submission). No `Grade`/`GradingTask`/`Rubric` tables, no SKIP LOCKED picker, no outbox row.
- **Testing:** Vitest — unit (pure `gradeAnswers`/`totalPoints` scoring policy), integration/invariant
  (owning-instructor grades, non-owner refused, no-grade-before-submission, score finalized on the
  submission) against local Postgres.
- **Target Platform:** api (grading module). No worker job, no web SPA in this slice.
- **Project Type:** SpecKit "Web application" backend module within the 4-app monorepo; this slice touches
  only `apps/api`.
- **Performance Goals:** grading is a synchronous request returning a grade view; resource-scoped authz
  and a single submission load + score keep it a small constant-cost operation. (The source plan's async
  p95 < 2 min / 1,000-burst targets do not apply to this synchronous slice.)
- **Constraints:** tenant isolation (IV) — submission loaded by `(tenantId, id)`, all reads tenant-scoped;
  resource-ownership authz in the application layer (V) — `assessments.getForAuthor` enforces the owning
  instructor with org-admin override and is the gate for both auto and manual grading; no-grade-before-
  submission (II) — load-then-grade, `NotFoundError` if absent; append-only audit on grade finalization
  (II/IX); machine-readable typed errors (X) — 403 non-owner, 404 unknown submission, 422 validation.
- **Scale/Scope:** a submission has up to ~100 answers; each submission has exactly one grade.

## Constitution Check

- [x] Gate 1 (pre-research): no violations for the implemented slice. Deviations from the **source plan's
  intended scope** (async/outbox/queue/UI/state-machine) recorded in Complexity Tracking.
- [x] Gate 2 (post-design): re-checked. Domain scoring is pure (III/XII); tenant filtering on every read
  (IV); authz resource-scoped in the application layer (V); the no-grade-before-submission invariant is in
  `test:invariants:gate` (II). Outbox/queue/idempotency-key (VII/X/XIV) are **not** exercised because the
  slice is synchronous and emits no event — recorded as deviation.

## Design notes

- **data-model.md:** no new aggregate root or table. `gradeAnswers(questions, answers)` is the pure
  scoring function (set-equality for selection types, normalized match for short text, missing = wrong);
  `totalPoints(questions)` gives the default maximum. Grade state is the `Submission`'s
  `score/maxScore/feedback/status/gradedAt/gradedBy` fields (feature 018).
- **contracts/:** REST routes under `/v1/grading/submissions/:id` — `POST .../auto`, `POST .../retry`
  (idempotent re-run of auto), `POST .../grade` (manual score + feedback). Typed errors: 403 non-owner
  (via `getForAuthor`), 404 unknown submission, 422 DTO validation. *(inferred gap: not yet in the
  OpenAPI doc / `@repo/api-client` for this slice.)*
- **application:** `GradingService.autoGrade` and `GradingService.manualGrade` orchestrate
  submissions + assessments + audit; both load the submission (tenant-scoped), run owner authz through
  `assessments.getForAuthor`, compute/accept a score, persist via `submissions.applyGrade`, then write an
  audit record. No HTTP/SQL/Redis inside the service.
- **infrastructure:** none owned by grading — persistence is delegated to the submissions Prisma
  repository; audit via the injected `AuditRecordPort`; clock via the injected `Clock`.
- **presentation:** thin `GradingController` guarded by `JwtAuthGuard`; `ManualGradeDto`
  (class-validator) for the manual route.
- **frontend:** none in this slice.
- **observability:** audit record on grade finalization. (No dedicated grading-latency metric or spans in
  this synchronous slice.)
- **quickstart.md:** seed instructor + course + assessment + a learner submission, auto-grade as the
  owner, retry (still one grade), manually override, and observe a non-owner refused and a non-existent
  submission refused.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Grade stored on `Submission`, no separate `Grade`/`GradingTask`/`Rubric` table | A submission has exactly one grade; reusing `submissions.applyGrade` keeps the no-grade-before-submission invariant trivially true and avoids a parallel table | A standalone `Grade` aggregate would need its own uniqueness + existence checks duplicating what the submission already guarantees |
| Synchronous grading on the request path (no BullMQ queue / worker) | Scoring is a small in-memory computation; correctness and the invariant are provable without async machinery | Queue + SKIP LOCKED picker + DLQ adds operational surface not needed for the current scale of this slice |
| No draft→finalized state machine / learner-visibility gating | Grade is recorded directly as the submission's `graded` result | A two-phase finalize was deferred; documented as a source-prompt gap |
| No `GradeCalculated` outbox event | Nothing downstream consumes it in this slice | Deferred until certificates/notifications/progress wire a subscriber |
| No regrade-of-finalized, no persisted grading queue/UI | Out of scope for the shipped slice | Deferred; tracked as source-prompt gaps in `tasks.md` |
| No `Idempotency-Key` on the POSTs | Re-running auto is naturally idempotent (recompute → same value); retry is the explicit re-run path | Header-based dedup unnecessary when the operation is deterministic on submission answers |
