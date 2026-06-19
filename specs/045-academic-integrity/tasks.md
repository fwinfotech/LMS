# Tasks: Academic Integrity

**Feature ID:** `045-academic-integrity` · plan: `specs/045-academic-integrity/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/integrity` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `integrity.tokens.ts` (`INTEGRITY_REPOSITORY`,
  `PEER_CORPUS_LOOKUP`, `PROCTORING_PROVIDER`, `ORIGINALITY_PROVIDER`, `INTEGRITY_GATE`). [INTEGRITY]
- [ ] T002 [setup] Add `INTEGRITY_PROCTORING_PROVIDER` / `INTEGRITY_ORIGINALITY_PROVIDER` (default `fake`)
  to the env schema + `apps/worker` config; declare the BullMQ `integrity.originality` queue (retry + DLQ)
  in the worker queue registry. [INTEGRITY]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `IntegrityPolicy` (`@@unique([tenantId, assessmentId])`),
  `AttemptMonitoringRecord` (`@@unique([tenantId, submissionId])`, `@@index([tenantId, assessmentId,
  learnerId])`), `IntegrityReport` (`@@unique([tenantId, submissionId])`, `@@index([tenantId,
  assessmentId])`), `OriginalityResult` (`@@unique([tenantId, submissionId, answerRef])`,
  `@@index([tenantId, reportId])`), `AnomalyFlag` (`@@index([tenantId, reportId])`) per data-model.md;
  one migration adds the four+child tables (no change to 017/018 tables); update the test-harness TRUNCATE
  list. [INTEGRITY]
- [ ] T011 [test] Schema/invariant test in `integrity.invariant.test.ts`: `@@unique(tenantId,
  submissionId)` enforces one report per submission, `@@unique(tenantId, submissionId, answerRef)` enforces
  one result per answer, and cross-tenant reads return 0 rows. [INTEGRITY]
- [ ] T012 [schema] Add gated consent purposes `proctoring_capture` and `originality_external` to the
  consent catalogue gated set (extend `DEFAULT_PURPOSES`); seed per tenant via the existing `ensureSeeded`
  path. [INTEGRITY]
- [ ] T013 [test] Test: `proctoring_capture` / `originality_external` are present in the gated purpose set
  after `ensureSeeded` for a fresh tenant. [INTEGRITY]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value objects in `domain/`: `SimilarityScore.clampPct(n) = min(100, max(0, round(n)))`;
  `RiskLevel` enum + pure `deriveRisk(results, flags, policy)` (`high` if any `similarityPct >=
  flagSimilarityPct` or any blocking `AnomalyKind`; `incomplete` results under `fail_closed` raise risk to
  >= `medium`; `clear` only when all results `complete` + below threshold + no flags); `CorpusMode`
  (`external_only | external_plus_peer`); `ProviderStance` (`fail_closed | proceed_ungated`). [INTEGRITY]
- [ ] T021 [test] `integrity.domain.test.ts`: `clampPct` bounds/rounds to `[0,100]`; `deriveRisk` threshold
  ladder, blocking-flag escalation, fail-closed incomplete → `medium`, and `clear` only when all complete +
  below threshold + no flags. [INTEGRITY]
- [ ] T022 [domain] `AnomalyKind` closed enum (`left_assessment | no_face | multiple_faces |
  identity_unconfirmed | abnormal_pattern`) + pure `deriveAnomalies(rawSignals): AnomalyFlag[]` reducing
  vendor signals to that set. [INTEGRITY]
- [ ] T023 [test] `integrity.domain.test.ts`: `deriveAnomalies` maps representative signal sets to the
  closed flag set and yields no flag for clean signals. [INTEGRITY]
- [ ] T024 [domain] Domain ports + typed errors: `IntegrityRepository`, `PeerCorpusLookupPort`,
  `ProctoringProviderPort` (`startSession`, `fetchSignals`), `OriginalityProviderPort` (`score(...) →
  { similarityPct, matchedSources, state }`), `IntegrityGatePort` (`assertGradable`); errors
  `ProctoringConsentRequiredError` (403, `consent.proctoring_required`), `MonitoringNotRequiredError` (409),
  `SessionAlreadyStartedError` (409), `NotHeldError` (409), `IntegrityHoldError` (409, `integrity.held`),
  `IntegrityForbiddenError` (403), `IntegrityReportNotFoundError` (404). [INTEGRITY]
- [ ] T025 [test] Unit test: each typed error carries the documented machine code + HTTP status mapping.
  [INTEGRITY]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `IntegrityService.setPolicy` / `getPolicy` — owner authz via 017 `getForAuthor`; upsert
  the 1:1 policy; `getPolicy` returns stored policy or defaults; Clock + IdGenerator injected. [INTEGRITY]
- [ ] T031 [test] Use-case test: `setPolicy` upserts (replace, not append) and refuses a non-owner with
  `IntegrityForbiddenError`; `getPolicy` returns defaults when none set. [INTEGRITY]
- [ ] T032 [app] `IntegrityService.startMonitoredAttempt` — `getForLearner` enrolled+published gate; refuse
  with `MonitoringNotRequiredError` when policy does not require monitoring; consent gate via
  `ConsentService.isGranted(tenantId, learnerId, 'proctoring_capture')` → `ProctoringConsentRequiredError`
  when absent; call `ProctoringProviderPort.startSession`; write `AttemptMonitoringRecord`
  (`consentRecorded = true`); return `{ sessionRef, lockdown, controls }`. [INTEGRITY]
- [ ] T033 [test] Use-case test: consent-absent start throws `ProctoringConsentRequiredError` and writes no
  monitoring record / no provider session; consent-present start writes the record and returns the session
  handle; `monitoringRequired: false` policy throws `MonitoringNotRequiredError`. [INTEGRITY]
- [ ] T034 [app] `IntegrityService.runOriginality(submissionId)` (the job handler use case) — load answers
  via 018 `SubmissionsService.rawById` + AV-cleared file content via `MediaAvailabilityAdapter`; per
  checkable answer call `OriginalityProviderPort.score({ tenantId, content, answerRef, corpus,
  peerCorpusRef? })` (peer ref from `PeerCorpusLookupPort` only when `corpus === external_plus_peer`);
  upsert each `OriginalityResult` (record `incomplete`, never drop); re-derive the report via `deriveRisk`;
  apply `providerUnavailableStance` (`fail_closed` + any `incomplete` → `holdState = held`); emit
  `IntegrityReportRaised` when the report first reaches `held`. [INTEGRITY]
- [ ] T035 [test] Use-case test: full-content scoring produces one result per answer + a derived report;
  `incomplete` provider result is persisted (not dropped) and under `fail_closed` sets `held`;
  `external_plus_peer` passes a tenant-scoped peer ref; re-running 5× yields one report + one result per
  `answerRef` (SC-008). [INTEGRITY]
- [ ] T036 [app] `IntegrityService.recordAttemptSignals(input)` (provider callback use case) — `deriveAnomalies`
  over raw signals, upsert `AnomalyFlag` rows + set monitoring record `status`, re-derive the report;
  mark `incomplete` monitoring as `incomplete` and apply stance. [INTEGRITY]
- [ ] T037 [test] Use-case test: irregular signals reduce to the expected anomaly flags + re-derive risk;
  an `incomplete` monitoring outcome under `fail_closed` holds the report. [INTEGRITY]
- [ ] T038 [app] `IntegrityService.getReportForGrader` (`IntegrityReportView`, owner/admin authz via 017
  `getForAuthor`) and `getSummaryForLearner` (`LearnerIntegritySummaryView` `{ monitored,
  originalityChecked, outcome }`, own-submission authz) — projections built so the learner view structurally
  cannot carry matched sources, per-source breakdown, raw signals, or other learners' data. [INTEGRITY]
- [ ] T039 [test] Use-case test: grader view exposes full detail to owner/admin and 403s the learner;
  learner summary returns only `{ monitored, originalityChecked, outcome }` and 403s a non-owner; reads
  under a different tenant 404. [INTEGRITY]
- [ ] T03A [app] `IntegrityService.acknowledgeReport` (`held → acknowledged`, re-ack no-op, audit
  `integrity.report.acknowledged`, emit `IntegrityHoldCleared`) and `overrideHold` (require non-blank
  `reason`, audit `integrity.hold.overridden`, emit `IntegrityHoldCleared`) — owner/admin authz;
  `NotHeldError` when not `held` (acknowledge). [INTEGRITY]
- [ ] T03B [test] Use-case test: acknowledge moves hold + writes exactly one audit record + emits
  `IntegrityHoldCleared`; re-ack is a no-op (no duplicate audit); override requires `reason` (422 on blank);
  both refuse a non-owner. [INTEGRITY]
- [ ] T03C [app] `IntegrityGateAdapter.assertGradable(tenantId, submissionId)` (implements
  `IntegrityGatePort`) — throws `IntegrityHoldError` when the report `holdState === held`, or (stance
  `fail_closed`) when any check is `incomplete`; passes when `none`/`acknowledged`. [INTEGRITY]
- [ ] T03D [test] Use-case test: `assertGradable` refuses a `held` report and a `fail_closed` incomplete
  report, and passes a `none`/`acknowledged` report. [INTEGRITY]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaIntegrityRepository` implementing `IntegrityRepository` — tenant-scoped upserts
  for policy / report / results / flags / monitoring record keyed off the `@@unique` indexes (race-safe
  idempotent re-derivation, swallow P2002 like 016); `appendToOutbox` for `IntegrityReportRaised` /
  `IntegrityHoldCleared` in the same tx as the report write. [INTEGRITY]
- [ ] T041 [test] `integrity.integration.test.ts` against local Postgres: policy upsert is replace-in-place;
  report/result upsert under re-check yields one report + one result per `answerRef`; outbox row written on
  first `held` only; cross-tenant query returns nothing. [INTEGRITY]
- [ ] T042 [infra] `PrismaPeerCorpusLookup` implementing `PeerCorpusLookupPort` — returns a tenant-scoped
  reference to the owning org's prior submissions; every query filters by `tenantId` (structurally cannot
  return another tenant's data). [INTEGRITY]
- [ ] T043 [test] Integration test: peer corpus lookup returns only same-tenant submissions; a different
  tenant's submissions are never in the corpus (FR-015/SC-004). [INTEGRITY]
- [ ] T044 [infra] `FakeProctoringProvider` (`startSession` → opaque `sessionRef`, `fetchSignals`) and
  `FakeOriginalityProvider` (`score` → deterministic `{ similarityPct, matchedSources, state }`, supports a
  forced `incomplete`) bound by the `PROCTORING_PROVIDER` / `ORIGINALITY_PROVIDER` tokens (production
  adapters via 028's outbound-HTTP + scoped credentials, deferred). [INTEGRITY]
- [ ] T045 [test] Integration test: fake providers return well-formed handles/scores and the forced
  `incomplete` path surfaces as an `incomplete` result. [INTEGRITY]
- [ ] T046 [infra] `apps/worker` `SubmissionReceived` subscriber (single owner) — enqueues one
  `integrity.originality` BullMQ job per checkable answer; the queue consumer calls
  `IntegrityService.runOriginality`; exhausted retries → DLQ → record the result `incomplete` + apply the
  policy stance. [INTEGRITY]
- [ ] T047 [test] Integration test: a dispatched `SubmissionReceived` enqueues an originality job that
  attaches the report; an exhausted-retry job records `incomplete` and applies the stance (job is
  retry-safe/idempotent across re-runs). [INTEGRITY]

## Phase 6 — Presentation
- [ ] T050 [api] `IntegrityController` under `JwtAuthGuard` + `@CurrentUser()`, OpenAPI tag `integrity`:
  `PUT|GET /v1/assessments/:assessmentId/integrity-policy`; `POST
  /v1/assessments/:assessmentId/integrity/monitored-session` (`Idempotency-Key` required, 201);
  `GET /v1/submissions/:submissionId/integrity-report` (grader);
  `GET /v1/submissions/:submissionId/integrity-summary` (learner);
  `POST /v1/submissions/:submissionId/integrity-report/acknowledge` (`Idempotency-Key`);
  `POST /v1/submissions/:submissionId/integrity-report/override-hold` (`Idempotency-Key`); class-validator
  DTOs under the global `ValidationPipe` (`whitelist + forbidNonWhitelisted`); typed-error → status mapping
  (403/404/409/422). [INTEGRITY]
- [ ] T051 [test] Contract/e2e coverage via the shared OpenAPI emit + integration tests driving each route:
  policy PUT/GET, monitored-session 201/403-consent/409, report 200/403/404, summary 200/403, acknowledge
  200/409-not-held, override 200/422-blank-reason. [INTEGRITY]
- [ ] T052 [api] Provider-callback controller — Zod-validates the untrusted proctoring webhook payload at
  the boundary (Art. XVIII) before delegating to `recordAttemptSignals`. [INTEGRITY]
- [ ] T053 [test] Test: a malformed/foreign callback payload is rejected by Zod before reaching the
  application layer; a valid payload records signals. [INTEGRITY]
- [ ] T054 [api] Regenerate `@repo/api-client` from the updated OpenAPI 3.1 doc (new `integrity` routes +
  schemas). [INTEGRITY]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `IntegrityModule` imports `AuthModule`, 017 `AssessmentsModule`, 018 `SubmissionsModule`,
  `ConsentModule`, `MediaModule`; provides `IntegrityService` / `IntegrityGateAdapter` /
  `PrismaIntegrityRepository` / `PrismaPeerCorpusLookup` and binds `INTEGRITY_REPOSITORY`,
  `PEER_CORPUS_LOOKUP`, `PROCTORING_PROVIDER`, `ORIGINALITY_PROVIDER`; exports `IntegrityService` +
  `IntegrityGateAdapter`. [INTEGRITY]
- [ ] T061 [wire] Rebind 019's `INTEGRITY_GATE` token to `IntegrityGateAdapter` so
  `GradingService.autoGrade` calls `assertGradable` before `applyGrade` (dependency inverted; `manualGrade`
  ungated). [INTEGRITY]
- [ ] T062 [test] Integration test: with no hold, 019 `auto-grade` proceeds; with a `held` report it returns
  `409 integrity.held` until acknowledged — confirming the gate is bound via `IntegrityGatePort`.
  [INTEGRITY]
- [ ] T063 [wire] Register the `apps/worker` `SubmissionReceived` integrity subscriber + the
  `integrity.originality` queue consumer in the worker module so the relay dispatches to them. [INTEGRITY]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 CONSENT-GATED-CAPTURE: a monitored attempt that captures personal data cannot start unless
  `proctoring_capture` consent is granted — `startMonitoredAttempt` throws `ProctoringConsentRequiredError`
  and no provider session / monitoring record is created; an org mandate never substitutes (FR-007/SC-006,
  Art. VI). [INTEGRITY]
- [ ] INV-2 FAIL-CLOSED-GATES-AUTO-GRADE: under stance `fail_closed`, when any check is `incomplete` or the
  report is `held`, `IntegrityGateAdapter.assertGradable` refuses (`IntegrityHoldError`) — no auto-grade
  past a missing/flagged check (FR-009/014, Art. II deny-on-missing). [INTEGRITY]
- [ ] INV-3 LEARNER-SUMMARY-WITHHOLDS-DETAIL: the `LearnerIntegritySummaryView` projection structurally
  omits matched sources, per-source breakdown, raw signals, and any other learner's data; the learner is
  403'd on the grader report route (FR-008/SC-005). [INTEGRITY]
- [ ] INV-4 ONE-REPORT-PER-SUBMISSION: re-running originality / report derivation up to 5× yields exactly
  one `IntegrityReport` and one `OriginalityResult` per `answerRef`, no duplicate/conflicting rows (backed
  by the `@@unique` indexes) (FR-004/011/SC-008). [INTEGRITY]
- [ ] INV-5 TENANT-ISOLATION: every policy, monitoring record, result, flag, and report carries `tenantId`
  and filters by it; a cross-org read returns nothing and the peer corpus never matches another org's
  submissions (FR-010/015/SC-004, Art. IV). [INTEGRITY]
