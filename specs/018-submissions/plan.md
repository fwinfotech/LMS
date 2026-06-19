# Implementation Plan: Submissions

**Feature ID:** `018-submissions`
**Inputs:** `speckit-prompts/018-submissions/plan.md` · spec: `specs/018-submissions/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); submit/review UI is React 19 / RN New Arch.
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@repo/jobs` transactional outbox
  (for `SubmissionReceived`), @nestjs/swagger; the 017 assessment service (definition, attempt rules,
  due/closed), the 015 enrollment/access path (via 017's learner read), the 013 media availability port
  (AV-cleared file answers); `@repo/ui-*` + TanStack Query v5 for the submit UI.
- **Storage:** PostgreSQL — a single `submission` model holding `answers` and `fileAssetIds` as JSON
  columns (no separate `captured_answer`/`file_answer` tables — *inferred deviation from plan*); a
  `@@unique(tenant, assessment, learner, attemptNumber)` constraint enforces one submission per attempt.
  Answer payloads stored in Postgres; file bytes stay in object storage via 013.
- **Testing:** Vitest — unit (submission lifecycle + grade-records-on-existing guard via the domain),
  integration/invariant against local Postgres (single-capture + attempt limit, no-grade-before-exists,
  AV-gated file refusal, cross-tenant invisibility), and the Art. II invariant test wired into
  `test:invariants:gate`.
- **Target Platform:** api (submit + read submissions); worker dispatches the `SubmissionReceived` outbox
  event (owned downstream by 019 grading / 021 notifications).
- **Project Type:** SpecKit "Web application" — `apps/api` + `apps/worker` + `packages/*`; backend-first
  feature; a submit/review UI component is intended for `@repo/ui-*` (frontend lands with 030/036).
- **Performance Goals:** p95 submit (typed answers) < 800 ms; duplicate-submit suppression adds < 50 ms;
  `SubmissionReceived` enqueued within the submit transaction (no extra request-path latency).
- **Constraints:** tenant isolation (IV) on every submission; append-only audit (II/IX) on submit;
  submission immutability after submit (Art. II); due/late computed timezone-aware via 017 (Art. XV);
  `/v1` + rate-limit on the submit POST (X); file answers accepted only when AV-cleared (013).
- **Scale/Scope:** deadline-window bursts (thousands/minute/tenant); prior attempts retained as history;
  late policy and per-question-type capture remain [NEEDS CLARIFICATION].

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Art. II (no-grade-before-exists in the domain — `applyGrade`
  loads-then-grades, refuses a non-existent submission; one organization per submission), Art. III (the
  service orchestrates ports, wraps the write tx in the repo, emits the event; no HTTP/SQL/Redis in the
  use case), Art. IV (every submission carries `tenantId`, all reads tenant-filtered), Art. V
  (learner submits only their own enrolled attempt via 017's `getForLearner`; grader list gated by course
  ownership via `getForAuthor`), Art. VII/XIV (`SubmissionReceived` via the outbox; no direct call into
  grading/notifications), Art. X (typed errors 403/409/422; `/v1`; rate-limited submit), Art. XVIII (Zod
  at the boundary / ValidationPipe internally on the submit DTO).
- [x] Gate 2 (post-design): re-checked. Deviations recorded below (idempotency mechanism; storage shape;
  route surface).

## Design notes

- **data-model.md:** `Submission` aggregate (status: submitted → grading → graded); answers as
  `{ questionId, response: (number|string)[] }[]`; file answers as a `fileAssetIds: string[]` referencing
  013 media assets; invariants "never graded before it exists", "answers immutable after submit", "one
  organization per submission", "attempts ≤ assessment limit"; event `SubmissionReceived` (also
  `GradeCalculated` when 019 records a grade). Prisma `submission` model with `tenantId` + tenant-aware
  indexes; `@@unique(tenant, assessment, learner, attemptNumber)` guarantees one submission per attempt.
- **contracts/:** REST — `POST /v1/assessments/:assessmentId/submissions` (submit an attempt),
  `GET /v1/assessments/:assessmentId/submissions/mine` (learner's own attempts),
  `GET /v1/assessments/:assessmentId/submissions` (grader list, course-owner scoped). Typed errors: 403
  not-enrolled / not-authorized, 409 attempt-limit-reached / assessment-closed / files-not-ready, 422
  answer-shape validation. (No `GET /v1/submissions/:id` or `/v1/submissions/mine` route was shipped —
  *inferred deviation from plan*.)
- **application:** `SubmissionsService.submit` validates enrollment + closed-state + file cleanliness +
  attempt count, builds the aggregate, persists it with its outbox event in one transaction, and audits;
  `listMine`, `listForGrading`; plus `rawById` / `applyGrade` consumed by 019 (load-then-grade enforces
  no-grade-before-exists). No HTTP/SQL/Redis in the service (Art. III).
- **infrastructure:** `PrismaSubmissionRepository` implements the port; `create`/`save` write the row and
  append domain events to the outbox in the same `$transaction`; `countAttempts` backs the attempt-limit
  check; the unique constraint backs single-capture (a lost race surfaces as `MaxAttemptsReachedError`).
- **presentation:** thin `SubmissionsController` under `/v1`; `JwtAuthGuard` + `@CurrentUser`; DTOs
  validated by the global ValidationPipe (`ArrayMaxSize` bounds on answers/files); submit rate-limited
  (30/60s).
- **frontend:** a submit/review surface over `@repo/api-client` via TanStack Query (collect answers,
  attach AV-cleared 013 files, submit-with-confirmation, late/refused states, "what I submitted" review);
  design-system styled, localized, timezone-correct, a11y. (Ships with the web/mobile experience slices.)
- **observability:** spans for submit/read; log fields submission id + tenant + assessment + attempt +
  status (no answer content/PII); SLO signals submit latency, late/refused rate, outbox dispatch lag.
- **quickstart.md:** enroll a learner, open an attempt against a 017 assessment, submit, observe the
  single-capture + attempt-limit behavior and the `SubmissionReceived` event ready for grading.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Single-capture enforced by the `@@unique(tenant,assessment,learner,attemptNumber)` constraint + attempt count, rather than a Redis `Idempotency-Key` dedup store | The DB unique constraint is the source of truth and is race-safe under deadline bursts (Art. VIII: Redis is never the source of truth); a lost insert race deterministically maps to "no attempt left" | A Redis-keyed dedup adds a second source of truth for an invariant the DB already guarantees |
| `answers` + `fileAssetIds` stored as JSON columns on `submission` (no `captured_answer`/`file_answer` tables) | Answers are read/written only as a whole per submission and are immutable after submit, so a child-table normalization buys no query or integrity benefit here | Separate tables add joins and migration surface without a query that needs them |
| Route surface is `/v1/assessments/:id/submissions[/mine]` only (no `GET /v1/submissions/:id`) | Submissions are always read in the assessment's context (learner's own, or grader for the assessment); a bare by-id read had no consumer | A standalone by-id route would need its own ownership scoping for no current caller |
