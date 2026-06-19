# Research: Academic Integrity

**Feature ID:** `045-academic-integrity`

Brief record of the key decisions made designing the slice, and the alternatives weighed. Several
entries note where the design deliberately narrows the source prompt's scope, or resolves a fork the
spec's `## Clarifications` already fixed (those decisions are honored, not re-litigated). This feature is
a **new module** (`modules/integrity`) that extends 017 (assessments), reads 018 (`SubmissionReceived`
outbox event), gates 019 (auto-grade), and reuses the swappable-provider-behind-a-port pattern from 028.

## Decisions

### D1 — Originality runs off the hand-in path, driven by `SubmissionReceived`
Originality checking must add **0 delay** to the learner's hand-in (SC-002, FR-003). **Chosen:** the
integrity module is the single-owner subscriber of 018's existing `SubmissionReceived` outbox event
(emitted by `Submission.submit()` and relayed by the worker's `OutboxDispatcher`); the subscriber
enqueues an originality check job per checkable answer onto a BullMQ queue. The learner's submit
transaction is untouched. **Alternative:** call the originality provider synchronously inside
`SubmissionsService.submit`. **Why:** a synchronous provider call would put a slow/partial external
vendor on the learner's critical path, violating SC-002 and Art. VII (long-running work must not block API
requests). The outbox→subscriber→queue chain is exactly-once-effective and retry-safe (Art. VII/XIV), and
018 already publishes the event we need — we add a consumer, not a new producer. (FR-003)

### D2 — Exactly one `IntegrityReport` per submission, derived idempotently
FR-004/FR-011 require exactly one current report per submission, stable under re-runs (SC-008: 5 re-runs →
1 report). **Chosen:** `IntegrityReport` keyed by a tenant-aware `@@unique(tenant_id, submission_id)`; the
repository upserts the report and each `OriginalityResult` keyed by
`@@unique(tenant_id, submission_id, answer_ref)`, so re-checking an answer overwrites in place. The
overall risk level is **derived (computed) from the current results + anomaly flags on each save**, never
accumulated. **Alternative:** append a new report row per check pass and read "latest". **Why:** the
unique-key upsert is the race-safe single-source-of-truth (mirrors 018's `@@unique` idempotency and 016's
swallowed-P2002 pattern, Art. VIII: no second source of truth); "latest of many" needs a tie-break and
leaves duplicate/conflicting rows (fails SC-008). Deriving risk on save keeps the report current as later
signals (a late-arriving anomaly flag) land (FR-004).

### D3 — Providers behind ports; swappable; never vendor-coupled
FR-005/FR-006 require both proctoring and originality to be obtainable through a swappable provider with
no single-vendor dependency. **Chosen:** two domain ports — `ProctoringProviderPort` (start a monitored
session, fetch/receive captured signals for an attempt) and `OriginalityProviderPort` (score one answer's
text/file against a corpus, returning a similarity score + matched-source summary + completed/incomplete
state) — each resolved by a DI token (`PROCTORING_PROVIDER`, `ORIGINALITY_PROVIDER`), with a default
fake adapter for tests, mirroring 028's `OutboundHttpPort`/`CredentialVerifierPort` and media's
`MalwareScanPort`. **Alternative:** code directly against a named vendor SDK (Turnitin/Proctorio).
**Why:** Art. XII (infra behind ports; domain imports no third-party infra) and the spec's explicit reuse
of 028's connector pattern. Vendor selection becomes a config/adapter binding, not a code change.
Untrusted provider callbacks (webhooks) are Zod-validated at the boundary (Art. XVIII), like 028.

### D4 — Fail-closed by default when a provider cannot complete (Clarification + FR-014)
The spec fixes this: **fail-closed by default**, configurable to proceed-ungated per assessment for
low-stakes. **Chosen:** when an originality or proctoring check ends `incomplete` (provider slow, partial,
unavailable, or job exhausted its retries to the DLQ), the result/flag is recorded as `incomplete`
(never silently dropped, FR-006), and `IntegrityPolicy.providerUnavailableStance` decides: `fail_closed`
(default) sets the report's `holdState = held` so 019's auto-grade is gated pending human review;
`proceed_ungated` leaves the submission auto-gradable. **Alternative:** default to proceed so grading is
never blocked. **Why:** Art. II "deny-on-missing" and the spec's certificate-protection rationale — a
missing originality check must not let work auto-grade past it. The default protects certificate-bearing
grades; low-stakes quizzes opt into proceeding.

### D5 — Auto-grade is gated by an integrity hold via a port 019 already calls (no direct cross-call)
FR-009: a flagged/held submission must not auto-grade until a grader acknowledges. **Chosen:** introduce
an `IntegrityGatePort` (token `INTEGRITY_GATE`) with `assertGradable(tenantId, submissionId)`; this
feature supplies `IntegrityGateAdapter`, and 019's `GradingService.autoGrade` calls it before
`applyGrade`, throwing `IntegrityHoldError` (→ 409) when the report is `held`. The dependency is
**inverted** — grading depends on the port; integrity supplies the adapter (exactly how 016 supplies
012's `CompletionPort`). **Alternative:** integrity reaches into grading, or grading imports the integrity
service. **Why:** Art. XIV forbids producing features calling other features directly; Art. XII keeps the
dependency pointing inward. `manualGrade` is **not** gated (a human is already in the loop and the
acknowledge step is the human review). (inferred: 019 gains one guarded call; its existing behavior is
otherwise unchanged.)

### D6 — Consent gate fail-closed for biometric capture; org mandate never substitutes (Clarification + FR-007)
The spec fixes this: monitoring that captures personal data (webcam/identity imagery) **always** requires
the individual learner's explicit consent; an org may mandate monitoring but cannot substitute for that
consent — a learner who declines cannot start the monitored attempt and is told why. **Chosen:** add a
gated consent purpose `proctoring_capture` (and `originality_external` for sending answer content to an
external originality service) to the consent catalogue's gated set; `IntegrityService.startMonitoredAttempt`
calls `ConsentService.isGranted(tenantId, learnerId, 'proctoring_capture')` and throws
`ProctoringConsentRequiredError` (→ 403, machine code `consent.proctoring_required`) when absent — exactly
the deny-on-missing pattern the `consent-gate.guard`/`requires-consent.decorator` already encode.
**Alternative:** treat an org "monitoring mandatory" flag as sufficient basis. **Why:** Art. VI (deny
protected personal-data flows when consent is absent) and the safety invariant "protected personal-data
flows are denied when consent is absent" covered by `test:invariants:gate`. (SC-006: 0 captures without
consent.) Disclosure (FR-013) is satisfied by surfacing the active controls on the take/pre-attempt view.

### D7 — Comparison corpus: external public by default, opt-in same-org peer, never cross-org (Clarification + FR-015)
The spec fixes this. **Chosen:** `IntegrityPolicy.corpus` ∈ `external_only` (default) | `external_plus_peer`;
when `external_plus_peer`, the `OriginalityProviderPort.score` call is passed a **tenant-scoped** peer
corpus reference, and the peer-submission lookup that feeds it filters strictly by `tenant_id`. There is no
code path that passes another tenant's submissions to a check. **Alternative:** a single global corpus.
**Why:** Art. IV — peer matching stays inside the owning org; cross-org comparison is structurally
impossible because every corpus query carries `tenant_id`. (SC-004: 0 cross-org attribution.)

### D8 — Anomaly flags are a derived, human-readable reduction of raw monitoring signals
FR-005 requires reducing provider signals to a small fixed set of human-readable flags. **Chosen:** the
domain defines a closed `AnomalyKind` enum (`left_assessment`, `no_face`, `multiple_faces`,
`identity_unconfirmed`, `abnormal_pattern`) and a pure `deriveAnomalies(signals)` reducer; raw signals are
stored on the `AttemptMonitoringRecord`, flags are derived rows on the report. **Alternative:** store
vendor-specific signal codes raw and surface them to the grader. **Why:** graders need a vendor-neutral,
human-readable view (FR-005); a closed enum keeps the grader UI and the risk derivation stable across
provider swaps (D3). Raw signals are retained (grader-only evidence, FR-008) but not the primary surface.

### D9 — Two report visibilities: grader-only full detail vs learner-facing summary (Clarification + FR-008)
The spec fixes this: graders see the full report (matched sources, per-source breakdown, anomaly evidence);
the assessed learner sees **only** a learner-facing summary (that monitoring/originality applied + a
high-level outcome like "under review"), never grader-only detail or any other learner's report.
**Chosen:** two read models off the one aggregate — `IntegrityReportView` (full, course-owner/admin authz
via 019's `getForAuthor`) and `LearnerIntegritySummaryView` (`{ monitored, originalityChecked, outcome:
clear|under_review|flagged }`, own-submission authz only). The summary projection never carries
`matchedSources`, per-source breakdown, raw signals, or learner identifiers other than the requester's.
**Alternative:** one DTO field-filtered at the controller. **Why:** field-filtering in the controller
risks an accidental leak (Art. V/SC-005: 0 grader-only detail to the learner); a dedicated projection that
*cannot* express the withheld fields is the safer enforcement. Resource-scoped authz lives in the
application layer (Art. V).

### D10 — Policy is embedded on the assessment context, owned here as a 1:1 child
FR-001: the owning instructor defines an integrity policy per assessment. **Chosen:** a dedicated
`IntegrityPolicy` model with `@@unique(tenant_id, assessment_id)` (1:1 with the assessment), authored
through `IntegrityService` with course-owner authz delegated to 017's `getForAuthor` (which already
enforces owner/admin). Absent a policy, defaults apply (no monitoring, no originality, fail-closed if ever
enabled). **Alternative:** add columns onto 017's `Assessment` model. **Why:** integrity policy is owned
by this feature and has its own lifecycle/audit; mutating 017's aggregate from another module would split
ownership (the same reason 017 deferred attempts to 018). A separate 1:1 table keeps the boundary clean
and avoids a cross-module migration on 017's table. (inferred)

### D11 — Sensitive integrity actions write append-only audit records
FR-012: acknowledging a flagged report and overriding an integrity hold must be reviewable. **Chosen:**
both actions go through the existing `AuditRecordPort` (`integrity.report.acknowledged`,
`integrity.hold.overridden`), append-only and hash-chained like 017/018/019 already do. **Alternative:** a
bespoke integrity audit log. **Why:** Art. II/IX — one append-only, hash-chained audit trail; reuse the
platform `AuditRecordPort` the other assessment-chain modules use.

## Open follow-ups (carried, not blocking)
- A real production proctoring/originality vendor adapter (Turnitin/Proctorio/Honorlock); only fake +
  port are designed here, vendor selection is a binding (D3).
- Live in-attempt streaming of monitoring signals (websocket) vs. post-attempt pull/callback — designed as
  pull/callback first; live lockdown UX detail is a frontend follow-up (D8, FR-005).
- An originality-similarity threshold *per question* rather than per assessment (D10) if instructors ask.
- A grader "request re-check" action that re-enqueues an originality job (the job is already idempotent
  per D2; only the trigger endpoint is deferred).
- A learner appeal/contest workflow beyond *seeing* the summary outcome (the spec scopes only visibility
  of the summary "sufficient to contest", not the contest flow itself).
