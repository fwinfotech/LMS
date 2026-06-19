# Implementation Plan: Academic Integrity

**Feature ID:** `045-academic-integrity`
**Inputs:** `speckit-prompts/045-academic-integrity/plan.md` · spec: `specs/045-academic-integrity/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Grader integrity-report panel + learner
  pre-attempt disclosure / lockdown UX land on React 19 with the grading/take web surfaces; this slice is
  backend-first — inferred.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), Redis/BullMQ (`@repo/jobs`
  transactional outbox via `appendToOutbox` + `OutboxDispatcher`, plus a BullMQ `integrity.originality`
  queue), `@nestjs/swagger`, `class-validator`/`class-transformer` (internal DTOs) and Zod (untrusted
  provider callbacks, Art. XVIII), `@repo/shared-kernel` (Clock, IdGenerator, AuditRecordPort,
  ForbiddenError/NotFoundError/InvalidStateTransitionError). Consumes 017 `AssessmentsService`
  (`getForAuthor` owner authz, `getForLearner` enrolled+published gate, questions/answers for the
  originality content), 018 `SubmissionsService` (`rawById` to read answers/files) + its
  `SubmissionReceived` outbox event, 019 `GradingService` (gains a guarded `IntegrityGatePort` call),
  consent `ConsentService.isGranted` (the `proctoring_capture`/`originality_external` gate), media
  `MediaAvailabilityAdapter` (AV-cleared file content), and 028's swappable-provider + scoped-credential
  pattern.
- **Storage:** PostgreSQL — new models `IntegrityPolicy` (1:1 assessment), `AttemptMonitoringRecord` (1:1
  attempt), `IntegrityReport` (1:1 submission) with `OriginalityResult` + `AnomalyFlag` children; all
  tenant-scoped with tenant-aware unique/read indexes. Standard Prisma writes; the originality job picks
  work via the existing outbox `FOR UPDATE SKIP LOCKED` relay. Two gated consent purposes added to the
  catalogue. Outbox table reused.
- **Testing:** Vitest — unit (`integrity.domain.test.ts`: `deriveRisk` thresholds, `deriveAnomalies`
  reduction, `clampPct`, fail-closed stance), integration (`integrity.integration.test.ts`: policy upsert
  + owner authz, idempotent report/result upsert under re-check, `SubmissionReceived`→originality enqueue,
  acknowledge/override audit), and invariants-gate (`integrity.invariant.test.ts`: consent-absent
  monitored-start refusal, fail-closed gates auto-grade, learner summary withholds grader-only detail,
  cross-tenant isolation, peer corpus never cross-org). Contract coverage via the shared OpenAPI emit +
  `@repo/api-client` regen.
- **Target Platform:** api (NestJS `modules/integrity`) + worker (the `SubmissionReceived` subscriber and
  the `integrity.originality` BullMQ consumer run in `apps/worker`).
- **Project Type:** SpecKit "Web application" — `apps/api` + `apps/worker` + `packages/*`; backend-first.
  Grader/learner integrity UI ships with the grading/take web surfaces.
- **Performance Goals:** policy read/write p95 < 250 ms; report read p95 < 250 ms; **originality adds 0 ms
  to hand-in** (SC-002 — checking is enqueued off the submit path, D1); report present after a check
  completes typically < a few seconds (async, not on any request path).
- **Constraints:** tenant isolation (IV) on every policy/record/result/flag/report query and on the peer
  corpus (FR-010/015); consent gate (VI) fail-closed for `proctoring_capture`/`originality_external`
  (FR-007); deny-on-missing fail-closed stance gating auto-grade (II/FR-014); resource-scoped authz (V) —
  grader = course owner/admin via 017 `getForAuthor`, learner = own submission; append-only hash-chained
  audit on acknowledge/override (II/IX, FR-012); idempotent re-derivation → one report (FR-011);
  `Idempotency-Key` on the non-idempotent POSTs (X); typed errors 403 consent/authz, 409 invalid-state,
  422 validation, 404 not-found (X); `/v1`; timestamps UTC (XV).
- **Scale/Scope:** thousands of assessments per org; deadline-window bursts of submissions each fanning
  out to one originality job per checkable answer (handled off-request by the queue); reports read at
  grading time, one per submission.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Domain invariants (`deriveRisk`, fail-closed gate,
  one-report-per-submission, consent-denied capture) live in the `modules/integrity` domain, free of
  NestJS/Prisma imports (Art. II/XII); use cases orchestrate ports and emit events, no HTTP/SQL/Redis in
  the service (Art. III); every record carries `tenant_id` and every query filters by it, peer corpus
  tenant-scoped (Art. IV); proctoring/originality behind swappable ports (Art. XII), provider callbacks
  Zod-validated (Art. XVIII); consent fail-closed for biometric capture (Art. VI); originality off the
  request path via the 018 outbox event + BullMQ with DLQ (Art. VII/XIV); single subscriber owns
  `SubmissionReceived` and no feature is called directly — 019 depends on `IntegrityGatePort` we supply
  (Art. XIV); typed errors + `/v1` + `Idempotency-Key` (Art. X); append-only audit (Art. II/IX).
- [x] Gate 2 (post-design): re-checked against the artifacts. The two safety invariants this slice touches
  — "protected personal-data flows denied when consent absent" (proctoring capture) and "deny-on-missing"
  (fail-closed auto-grade gate) — are covered by `integrity.invariant.test.ts` wired into
  `test:invariants:gate`. The grader-only/learner-summary split is enforced by separate read-model
  projections, not controller field-filtering (Art. V). Deviations/scope reductions recorded below — all
  are scope reductions, not constitution violations.

## Design notes

- **data-model.md:** `IntegrityPolicy` (per-assessment controls: monitoring/originality on, corpus,
  `flagSimilarityPct`, `holdFlagged`, `providerUnavailableStance`), `AttemptMonitoringRecord` (raw signals
  + consent flag + status), `IntegrityReport` (1:1 submission; `riskLevel`/`holdState`/`originalityState`,
  derived on save) with `OriginalityResult` (per-answer similarity + matched sources + state) and
  `AnomalyFlag` (closed `AnomalyKind`) children. VOs: `SimilarityScore`/`clampPct`, `RiskLevel`/`deriveRisk`,
  `AnomalyKind`/`deriveAnomalies`, `CorpusMode`, `ProviderStance`. Read models `IntegrityReportView`
  (grader) and `LearnerIntegritySummaryView` (learner). Invariants 1–7 incl. the two gated ones. Events
  `IntegrityReportRaised`, `IntegrityHoldCleared`; consumes `SubmissionReceived`. One migration adds four
  tables; two gated consent purposes added.
- **contracts/:** REST under `/v1` (see `contracts/routes.md`) — `PUT|GET
  /v1/assessments/:id/integrity-policy`, `POST /v1/assessments/:id/integrity/monitored-session`, `GET
  /v1/submissions/:id/integrity-report` (grader), `GET /v1/submissions/:id/integrity-summary` (learner),
  `POST .../integrity-report/acknowledge`, `POST .../integrity-report/override-hold`. Typed errors 403
  (consent/authz), 409 (invalid-state), 422 (validation), 404. `Idempotency-Key` on the POSTs. Internal
  ports `ProctoringProviderPort`, `OriginalityProviderPort`, `IntegrityGatePort` (supplied to 019),
  `PeerCorpusLookupPort`. OpenAPI 3.1; `@repo/api-client` regenerated.
- **application:** `IntegrityService` use cases — `setPolicy`/`getPolicy` (owner authz via 017
  `getForAuthor`), `startMonitoredAttempt` (consent gate + provider `startSession` + write monitoring
  record), `runOriginality(submissionId)` (loads answers via 018 `rawById` + AV-cleared files, calls
  `OriginalityProviderPort.score` per answer, upserts results, re-derives the report — the job handler's
  use case), `recordAttemptSignals` (provider callback → `deriveAnomalies` → re-derive),
  `getReportForGrader`/`getSummaryForLearner`, `acknowledgeReport`/`overrideHold` (audit). No
  HTTP/SQL/Redis in the service (Art. III).
- **infrastructure:** `PrismaIntegrityRepository` implementing the domain ports — tenant-scoped upserts
  for policy/report/results/flags (the `@@unique` keys back idempotent re-derivation, D2);
  `FakeProctoringProvider`/`FakeOriginalityProvider` default adapters bound by `PROCTORING_PROVIDER` /
  `ORIGINALITY_PROVIDER` tokens (production adapters via 028's outbound HTTP + scoped credentials);
  `IntegrityGateAdapter` implementing `IntegrityGatePort` (rebound into 019's module);
  `PrismaPeerCorpusLookup` (tenant-scoped). The `SubmissionReceived` subscriber + the `integrity.originality`
  BullMQ consumer live in `apps/worker`; exhausted retries → DLQ → record `incomplete` + apply stance.
- **presentation:** thin `IntegrityController` under `JwtAuthGuard` + `@CurrentUser()`; DTOs validated by
  the global `ValidationPipe` (`whitelist + forbidNonWhitelisted`); `Idempotency-Key` enforced on the POSTs;
  provider callback controller validates with Zod before the application layer.
- **frontend:** *(deferred to the grading/take web surfaces)* — a grader integrity-report panel (per-answer
  similarity, matched sources, anomaly flags, acknowledge/override) reached in one step from the grading
  view (SC-003), and a learner pre-attempt disclosure + lockdown/consent prompt + own-summary badge — over
  `@repo/api-client` via TanStack Query, design-system styled, localized, a11y, light/dark.
- **observability:** spans for policy write, monitored-session start, originality job run, report read;
  log fields tenant + submission + assessment + report id + risk + hold state (never answer content,
  matched-source text, or raw biometric signals — Art. V no PII in logs); SLO signals originality job
  success/failure + retry/DLQ counts, held-report rate, monitored-session start failures (consent-denied
  vs provider error), report-derivation latency (Art. XIII).
- **quickstart.md:** author a policy (originality on, hold flagged) → learner submits → watch the
  `SubmissionReceived`-driven originality job attach a report → grader sees the full report, learner sees
  only the summary → exceed threshold to hold auto-grade → acknowledge → grade; plus consent-denied
  monitored-start, tenant-isolation, and 5×-re-run-one-report negative/idempotency paths.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| `IntegrityPolicy` as a 1:1 side table, not columns on 017's `Assessment` | Policy is owned by this feature with its own lifecycle/audit; mutating 017's aggregate from another module splits ownership (the same reason 017 deferred attempts to 018) | Adding columns to 017's table forces a cross-module migration + couples two modules' write models |
| Originality driven by consuming 018's existing `SubmissionReceived`, no new producer | 018 already emits the event on submit; adding a consumer keeps checking off the hand-in path (SC-002) without touching the submit transaction | A new synchronous call in `submit` would put a slow vendor on the learner's critical path (violates SC-002, Art. VII) |
| 019's `autoGrade` gains exactly one `IntegrityGatePort` call; `manualGrade` ungated | The fail-closed hold must gate *automatic* grading (FR-009/014); manual grading is itself the human review the acknowledge step represents | Gating manual grade too would block the very review that clears the hold |
| Real proctoring/originality vendor adapters deferred; only ports + fakes built | Vendor selection is a binding, not a code change (Art. XII); fakes keep the suite network-free | Coding against a named vendor SDK couples the domain to one provider (violates FR-005/006) |
| Learner visibility via a dedicated `LearnerIntegritySummaryView` projection, not field-filtering one DTO | A projection that *cannot* express grader-only fields is the safer enforcement of SC-005 (0 leaks) | Controller field-filtering risks an accidental matched-source/raw-signal leak |
| Grader "request re-check" endpoint and learner appeal/contest workflow not built | The originality job is already idempotent (re-running yields one report, D2); the spec scopes only *visibility* of the summary, not the contest flow | Building a contest workflow with no spec'd behavior adds surface beyond this slice |
| Live websocket signal streaming deferred; pull/callback designed first | Post-attempt pull + Zod-validated callback covers FR-005 anomaly derivation without a realtime channel | A websocket lockdown channel is a frontend/transport concern beyond the integrity domain this slice owns |
