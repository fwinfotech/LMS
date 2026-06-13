Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build a `submissions` module organized by business capability (Art. XII): a `Submission` aggregate with
an explicit lifecycle, a `SubmitAssessment` use case carrying an `Idempotency-Key` and enforcing the
sacrosanct "a submission cannot be graded before it exists" invariant (Art. II), file answers backed by
the 013 media module (accepted only when AV-cleared), and a `SubmissionReceived` domain event emitted via
the outbox for grading (019) and notifications (021) to own downstream. Reads the assessment definition,
attempt rules, time limit, and timezone-aware due date from 017; confines submission to enrolled learners
via 015's access port; consent-gates personal-data capture via 009.

Constitution Check (Gate 1 — pre-Phase 0): confirms compliance with Art. II (no-grade-before-submission
invariant in the domain + covered by `test:invariants:gate`; submission immutability after submit; one
organization per submission), Art. III (use cases validate preconditions, wrap the tx, emit the event, and
contain no HTTP/SQL/Redis), Art. IV (every submission and answer carries `tenant_id`, is tenant-filtered,
no cross-tenant path), Art. V (resource-scoped checks — learner submits only their own enrolled attempt;
instructor/admin read only their own course's submissions), Art. VI (consent-gate personal-data capture),
Art. VII/XIV (idempotent submit; `SubmissionReceived` via the transactional outbox with a single
subscriber owner; no direct call into grading/notifications), Art. X (typed errors 403/409/422;
`Idempotency-Key` on submit; pagination + `/v1`), Art. XI (OpenAPI-first), Art. XV (due/late evaluated
in the learner's timezone), Art. XVIII (Zod at any external boundary; ValidationPipe internally), Art.
XIII (submit latency + duplicate-suppressed + late/refused signals). Re-run the identical check at Gate 2
(post-Phase 1) and record any deviation in Complexity Tracking.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); submission/review UI is React 19 / RN New Arch.
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis (Idempotency-Key dedup + locks),
  BullMQ + transactional outbox (for `SubmissionReceived`), @nestjs/swagger; the 013 media port (for
  AV-cleared file answers), the 017 assessment port (definition, attempt rules, due date), the 015
  enrollment/access port; `@repo/ui-web`/`@repo/ui-native` + TanStack Query v5 for the submit UI.
- Storage: PostgreSQL — `submission`, `captured_answer`, `file_answer` (reference to media asset), and an
  `attempt_index`/uniqueness model; raw SQL only for hot submission lookups and any per-attempt uniqueness
  enforcement; answer payloads stored in Postgres, file bytes stay in object storage via 013.
- Testing: Vitest — unit (submission lifecycle state machine, no-grade-before-exists guard, per-question
  answer-capture validation, on-time-vs-late timezone evaluation), integration (Prisma repos, attempt
  uniqueness under contention, media-port file-answer acceptance only when clean, outbox emission),
  contract (OpenAPI + regenerated `@repo/api-client`), async (submit idempotency/dedup under retry,
  `SubmissionReceived` exactly-once-effective delivery), plus the Art. II invariant test
  ("submission exists before grading") wired into `test:invariants:gate`.
- Target Platform: api (submit + read submissions) + worker (outbox dispatch of `SubmissionReceived`).
- Project Type: SpecKit "Web application" structure — `apps/api` + `apps/worker` + `packages/*`; this is a
  backend-first feature that ships a submit/review UI component into `@repo/ui-web`/`@repo/ui-native` (the
  4-app monorepo extension), adding no new app shell of its own.
- Performance Goals: p95 submit (typed answers) < 800 ms; duplicate-submit suppression adds < 50 ms;
  `SubmissionReceived` enqueued within the submit transaction (no extra request-path latency).
- Constraints: tenant isolation (IV) on every submission/answer; consent gate (VI) on personal-data
  capture; append-only audit (II/IX) on submit/void/late; `Idempotency-Key` (X) on submit; submission
  immutability after submit (Art. II); due/late computed in the learner's timezone (Art. XV);
  pagination + `/v1` (X); file answers accepted only when AV-cleared (013).
- Scale/Scope: peak burst submissions at deadline windows (thousands/minute/tenant); prior attempts
  retained as history; resubmission/late policy and per-question-type capture behind [NEEDS CLARIFICATION].

Design notes:
- data-model.md: `Submission` aggregate (lifecycle: Draft/Open attempt → Submitted → Late | Voided) +
  VOs `AttemptNumber`, `SubmittedAt` (timezone-aware), `SubmissionState`; `CapturedAnswer` (typed per
  question kind) and `FileAnswer` (references a 013 media asset) entities; invariants "never graded before
  Submitted", "answers immutable after Submitted", "one organization per submission", "attempts ≤ assessment
  limit"; event `SubmissionReceived` via outbox. Prisma models with `tenant_id` + tenant-aware indexes; a
  uniqueness constraint guaranteeing one submission per attempt; soft-delete default; reuse 002 conventions
  (no new migrations-extra).
- contracts/: REST in OpenAPI 3.1 — `POST /v1/assessments/:id/submissions` (submit an attempt,
  Idempotency-Key), `GET /v1/submissions/:id` (state + captured answers), `GET /v1/assessments/:id/submissions`
  (paginated/filtered list, scoped by role), and a learner `GET /v1/submissions/mine`. Typed errors: 403
  consent / not-enrolled / not-authorized, 409 invalid-state-transition (resubmit beyond limit, submit after
  due/time-limit when disallowed, alter after Submitted), 422 answer-shape validation; regenerate
  `@repo/api-client`.
- application: use cases `SubmitAssessment`, `GetSubmission`, `ListSubmissions`; `SubmitAssessment`
  validates enrollment (015) + attempt rules + due/time-limit (017) + file-answer cleanliness (013), writes
  submission + answers and the outbox event in one transaction, and is idempotent; no HTTP/SQL/Redis in use
  cases (Art. III).
- infrastructure: Prisma repos implementing domain ports; adapters consuming the 017 assessment port, the
  015 enrollment/access port, and the 013 media port; outbox writer for `SubmissionReceived`; Redis only for
  Idempotency-Key dedup and the per-attempt submit lock (never source of truth, Art. VIII); raw-SQL hot
  lookups; no queue handlers owned here beyond outbox dispatch.
- presentation: thin controllers; DTOs validated by the global ValidationPipe; tenant-scope + ownership +
  enrollment guards; `Idempotency-Key` required on the submit POST; rate-limit the submit route; never log
  answer content or PII.
- frontend: a submission/review component in `@repo/ui-web` + `@repo/ui-native` (collect answers from the
  take-quiz surface, attach AV-cleared files via 013, submit-with-confirmation, idempotent retry, late/
  refused states, "what I submitted" review) over `@repo/api-client` via TanStack Query; design-system
  styled; localized; timezone-correct due display; a11y (keyboard, SR-announced submit result, reduced-motion).
- observability: spans for submit/read; log fields submission id + tenant + assessment + attempt + state
  (no answer content/PII); SLO signals submit latency, duplicate-suppressed rate, late/refused rate, outbox
  dispatch lag.
- quickstart.md: enroll a learner, open an attempt against a 017 assessment, attach an AV-cleared 013 file,
  submit twice with the same Idempotency-Key to prove single capture, then observe the `SubmissionReceived`
  event ready for grading end-to-end.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check at both gates.
