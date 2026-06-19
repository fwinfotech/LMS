# Feature Specification: Academic Integrity

**Feature ID:** `045-academic-integrity`
**Status:** Draft
**Inputs:** `speckit-prompts/045-academic-integrity/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Give graded, certificate-bearing assessment a trust layer: let an instructor require attempt monitoring
and originality checking on an assessment, watch how an attempt is taken, score how original each typed
and uploaded answer is, and hand the grader a single integrity report — so a grade and any certificate
that follows it reflect work that was actually done, by the right person, on their own.

> **Context (why this slice exists):** This extends the assessment trust chain. Feature
> **017-assessments-quizzes** lets an instructor author and publish an assessment with attempt rules;
> **018-submissions** captures a learner's handed-in attempt — typed answers and **safety-scanned**
> file uploads (its own spec is explicit that file scanning is *malware safety, not originality*, and
> that the slice has **no integrity controls**); **019-grading-workflows** turns submissions into
> grades. Nothing in that chain watches *how* an attempt was taken or *whether the work is original*.
> This feature closes that gap by adding proctoring/attempt-monitoring and originality/similarity
> checking, surfaced to the grader as an integrity report before a grade is finalized. It reuses the
> swappable-provider-behind-a-port pattern established by **028-integrations-webhooks** (external
> connectors, scoped credentials, idempotent async work) so neither proctoring nor originality is tied
> to a single vendor.

## Clarifications

### Session 2026-06-20

- Q: May a learner see any part of their own integrity report? → A: **Learner-facing summary only, grader-only detail withheld** — the learner sees that monitoring/originality applied and a high-level outcome (e.g. "under review" / overall flag state) so they can contest, but never the matched-source detail, per-source breakdown, anomaly-signal evidence, or other learners' data (DPDP minimisation + grader integrity).
- Q: May monitoring be org-mandated with disclosure, or does it always require explicit per-learner opt-in? → A: **Always requires explicit per-learner consent for any personal-data capture (webcam/identity imagery); the org may mandate that an assessment is monitored, but a learner who declines consent cannot start the monitored attempt and is told why** — DPDP/minors fail-closed: an org policy never substitutes for the individual's consent to biometric capture (Art. VI).
- Q: Default stance when an originality/proctoring provider cannot complete a check? → A: **Fail-closed by default — the affected portion is marked incomplete and the submission is held from automatic grading pending human review; configurable per assessment to proceed-ungated for low-stakes** (default protects certificate-bearing grades; Art. II deny-on-missing).
- Q: Does the originality comparison corpus include same-organization prior submissions? → A: **Configurable per assessment; default is external public sources only, with same-organization peer-to-peer matching available as an opt-in and never any cross-organization comparison** (privacy-conservative default; opt-in peer matching stays strictly tenant-scoped, Art. IV).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want each handed-in submission's typed and uploaded answers checked
  for originality and the result attached to the submission, so that when I grade I can see whether the
  work looks copied before I commit a grade.
  - Acceptance (Given/When/Then):
    - **Given** an assessment with originality checking turned on, **When** a learner's submission is
      received, **Then** each typed answer and each safety-cleared file answer is checked for similarity
      against sources, and an integrity report carrying a per-answer similarity score and an overall risk
      level is attached to that submission — without delaying the learner's hand-in.
    - **Given** I open a submission to grade in one of my own courses, **When** I view it, **Then** I see
      its integrity report (per-answer similarity, matched-source summary, overall risk) before I finalize.
    - **Given** I am the learner who made the submission, **When** I view my own submission, **Then** I
      never see another learner's integrity report, and the grader-only detail of my own report (matched
      sources, per-source breakdown, anomaly-signal evidence) is not exposed to me — I see only a
      learner-facing summary (that monitoring/originality applied and a high-level outcome such as
      "under review") sufficient to contest a flag.

- **P2:** As an instructor, I want to require attempt monitoring on a high-stakes assessment and have any
  irregularities flagged on the attempt, so that I can tell a clean attempt from a suspicious one.
  - Acceptance (Given/When/Then):
    - **Given** an assessment that requires monitoring and a learner who has given the required consent,
      **When** the learner takes the attempt, **Then** the take surface is locked down and monitoring
      signals are captured for the duration of the attempt by the configured provider.
    - **Given** a monitored attempt produced irregular signals (e.g. the learner left the assessment, no
      face or multiple faces were seen, an identity could not be confirmed, or answers appeared in an
      abnormal pattern), **When** the attempt is handed in, **Then** those irregularities appear as
      human-readable anomaly flags on the attempt's integrity report.
    - **Given** an assessment requires monitoring and the learner has **not** given the required consent,
      **When** the learner tries to start the attempt, **Then** the monitored attempt does not proceed
      and the learner is told why. An organization may mandate that an assessment is monitored, but that
      mandate never substitutes for the individual learner's explicit consent to any personal-data
      (webcam/identity) capture; a learner who declines consent simply cannot start the monitored attempt.

- **P3:** As an instructor, I want to configure, per assessment, exactly which integrity controls apply
  and how strict they are, so that a low-stakes quiz and a certificate exam are treated differently.
  - Acceptance (Given/When/Then):
    - **Given** I author an assessment, **When** I set its integrity policy, **Then** I can choose whether
      monitoring is required, whether originality checking runs, the similarity level that counts as a
      flag, and whether a flagged result holds the submission from automatic grading until a human
      reviews the report.
    - **Given** a policy that holds flagged submissions, **When** a submission's report exceeds the
      configured similarity or anomaly level, **Then** the submission is not auto-graded and a grader must
      acknowledge the report before a grade can be finalized.

## Functional requirements

- **FR-001:** The system MUST let the owning instructor define an integrity policy on an assessment,
  covering at minimum: whether attempt monitoring is required, whether originality checking runs, the
  comparison corpus (external public sources only by default, with same-organization peer-to-peer
  matching as an opt-in per FR-015), the similarity level that counts as a flag, whether a flagged
  result holds the submission from automatic grading pending human review, and the provider-unavailable
  stance (fail-closed by default per FR-014).
- **FR-002:** The system MUST check each typed answer and each safety-cleared file answer of a received
  submission for originality when the assessment's policy enables it, producing a similarity score and a
  matched-source summary per checked answer.
- **FR-003:** The system MUST perform originality checking off the learner's hand-in path, so that
  enabling it never slows or blocks a learner's submission; the report is produced after the submission
  is received and updated when checking completes.
- **FR-004:** The system MUST attach exactly one integrity report to a submission, combining the
  per-answer originality results and the attempt's anomaly flags into an overall risk level, and MUST
  keep the report current as later signals arrive.
- **FR-005:** The system MUST obtain attempt-monitoring signals (e.g. lockdown of the take surface,
  periodic identity/presence capture, focus/away events) through a swappable provider, never depending
  on a single named vendor, and MUST reduce those signals to a small set of human-readable anomaly flags
  on the attempt (at minimum: left the assessment, no face or multiple faces, identity not confirmed,
  abnormal answer/timing pattern).
- **FR-006:** The system MUST obtain originality scoring through a swappable provider, never depending on
  a single named vendor, and MUST record the report even when a provider is slow, partial, or
  unavailable, marking checks that could not complete rather than silently dropping them.
- **FR-007:** The system MUST refuse to start a monitored attempt that captures a learner's personal data
  (such as webcam or identity imagery) unless the required consent for that capture is present, and MUST
  tell the learner why a monitored attempt cannot start when consent is absent.
- **FR-008:** The system MUST make the full integrity report (matched sources, per-source breakdown,
  anomaly-signal evidence) visible only to those authorized to grade the submission's course (the owning
  instructor or an organization administrator), and MUST NOT expose grader-only detail, or any other
  learner's report, to the learner being assessed. The learner being assessed MAY see only a
  learner-facing summary of their own report (that monitoring/originality applied and a high-level
  outcome such as "under review"), sufficient to contest a flag.
- **FR-009:** The system MUST, when the assessment's policy holds flagged submissions, prevent a flagged
  submission from being graded automatically and require an authorized grader to acknowledge the
  integrity report before a grade is finalized.
- **FR-010:** The system MUST keep every integrity policy, attempt monitoring record, originality result,
  and integrity report isolated to the organization that owns the assessment, with no cross-organization
  visibility.
- **FR-011:** The system MUST be safe to re-run: re-checking the same submission's originality, or
  re-deriving its report, MUST result in exactly one current report for that submission with no duplicate
  or conflicting results.
- **FR-012:** The system MUST record sensitive integrity actions — at minimum acknowledging a flagged
  report and overriding an integrity hold to finalize a grade — so they can later be reviewed.
- **FR-013:** The system MUST disclose to the learner, before a monitored or originality-checked attempt,
  that monitoring and/or originality checking apply to it, so that participation is informed.
- **FR-014:** The system MUST define behavior when a provider cannot complete a check: it MUST mark the
  affected portion of the report as incomplete and apply the assessment's configured stance. The default
  stance MUST be **fail-closed** — the submission is held from automatic grading pending human review of
  the incomplete report — and an assessment MAY be configured to proceed ungated for low-stakes cases.
  The system MUST NOT silently drop a check or auto-grade past a missing check under the default stance.
- **FR-015:** Originality checking MUST define its comparison corpus per assessment. The default corpus
  MUST be **external public sources only**; same-organization peer-to-peer matching against the owning
  organization's own prior learner submissions MAY be enabled as an opt-in on the assessment's integrity
  policy. Peer-to-peer matching MUST remain strictly within the owning organization and MUST NEVER
  compare against any other organization's submissions.

## Key entities (plain-language business concepts)

- **Integrity Policy:** the per-assessment configuration of trust controls — whether monitoring is
  required, whether originality checking runs, the comparison corpus (external-only by default, with
  opt-in same-organization peer matching), the similarity level that flags a submission, whether a
  flagged result holds grading for human review, and the provider-unavailable stance (fail-closed by
  default). Belongs to exactly one assessment.
- **Attempt Monitoring Record:** the trace of how one attempt was taken — the monitoring signals captured
  by the provider during the take — belonging to one attempt within one organization.
- **Anomaly Flag:** a single human-readable irregularity derived from monitoring signals (e.g. left the
  assessment, multiple faces, identity not confirmed, abnormal timing), attached to an attempt.
- **Originality Result:** the outcome of checking one answer (typed or file) for similarity — a score, a
  matched-source summary, and a completed/incomplete state — belonging to one submission.
- **Integrity Report:** the single combined view attached to one submission — its per-answer originality
  results plus its attempt's anomaly flags, summarized into an overall risk level — shown to the grader.
- **Integrity Provider (proctoring / originality):** an external system reached through a swappable
  adapter that supplies attempt monitoring or originality scoring; interchangeable without changing the
  policy, report, or grading behavior.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 100% of submissions to an assessment with originality checking enabled have an integrity
  report attached, with a similarity result for every typed and every safety-cleared file answer.
- **SC-002:** Enabling originality checking adds 0 delay to a learner's hand-in — the time to complete and
  confirm a submission is unchanged whether or not checking is enabled.
- **SC-003:** A grader can see a submission's full integrity report from the grading view in no more than
  1 step, before finalizing a grade.
- **SC-004:** 0 integrity reports, originality results, or anomaly flags are ever visible to, or
  attributable across, an organization other than the one that owns them, across the full test suite.
- **SC-005:** 0 grader-only integrity reports are exposed to the learner being assessed across the suite.
- **SC-006:** 100% of monitored attempts that lack the required consent are prevented from starting, and 0
  webcam/identity captures occur without the required consent recorded.
- **SC-007:** When the policy holds flagged submissions, 100% of submissions exceeding the configured
  similarity or anomaly level are kept from automatic grading until a grader acknowledges the report.
- **SC-008:** Re-running originality checking or report derivation for the same submission up to 5 times
  yields exactly 1 current report with no duplicate or conflicting results.

## Assumptions

- Assumes feature **017 (assessments & quizzes)** is delivered — provides the assessment, its owning
  instructor, and the attempt rules the integrity policy attaches to.
- Assumes feature **018 (submissions)** is delivered — provides the attempt, the captured typed answers,
  the safety-cleared file answers that are checked, and the received-submission announcement that triggers
  originality checking off the request path. (018 scans files for *safety, not originality*, and ships
  *no integrity controls* — this feature adds them.)
- Assumes feature **019 (grading workflows)** is delivered — provides the grader's view of a submission
  and the auto-grade step that an integrity hold gates, and the instructor-owns-course resource-scoped
  authorization with admin override.
- Assumes feature **028 (integrations & provider adapters)** is delivered — provides the
  swappable-provider-behind-a-port pattern (external connector, scoped credentials, idempotent async
  work) reused for proctoring and originality vendors.
- Assumes the consent foundation is delivered — webcam/identity capture and sending answer content to an
  external originality service are personal-data flows that must be consent-gated and disclosed.
- Product forks resolved (see Clarifications): biometric/webcam monitoring is permitted only with the
  individual learner's explicit consent, even where an organization mandates monitoring; the comparison
  corpus defaults to external public sources with same-organization peer matching as a per-assessment
  opt-in (never cross-organization); a learner sees only a learner-facing summary of their own report,
  never grader-only detail; and the provider-unavailable stance is fail-closed by default
  (per-assessment configurable to proceed ungated for low-stakes).

**Implements** INTEGRITY; **satisfies** Articles II, IV, V, VI, X.

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.
