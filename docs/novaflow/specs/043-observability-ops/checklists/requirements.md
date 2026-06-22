# Requirements Quality Checklist: Observability, Rate Limiting & Deploy/Ops

**Purpose**: Unit-test the REQUIREMENTS for feature 043-observability-ops — verify the spec is
complete, clear, consistent, measurable, and covers all scenarios/edge cases before implementation
begins. This checklist evaluates the requirements themselves, not the (as-yet-unbuilt) implementation.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: This is a PLANNED feature. Emphasis is on completeness, clarity, and measurability so the
spec is implementation-ready. An unchecked box `[ ]` flags a genuine gap/ambiguity/conflict to resolve;
a checked box `[x]` marks a quality question the spec already satisfies.

## Requirement Completeness

- [x] CHK001 Are requirements defined for replacing the disabled logger and ad-hoc `console.log` with structured JSON logging? [Completeness, Spec FR-001]
- [x] CHK002 Is the minimum content of a request-completion log line fully enumerated (request id, method, route, status, latency)? [Completeness, Spec FR-003]
- [x] CHK003 Are requirements stated for both minting and reusing a caller-supplied correlation id? [Completeness, Spec FR-002]
- [x] CHK004 Is the required minimum metric set enumerated (request totals by route/method/status class, latency distribution, error count by code, process health)? [Completeness, Spec FR-010]
- [x] CHK005 Are requirements defined for the 429 over-limit path (envelope shape, code, Retry-After, rate-limit headers)? [Completeness, Spec FR-015, FR-016]
- [x] CHK006 Are deploy/ops artifacts (Dockerfile, compose, `.env.example`, CI) each given an explicit requirement? [Completeness, Spec FR-021, FR-022, FR-024, FR-025]
- [x] CHK007 Is graceful shutdown (stop accepting, drain in-flight, close pool, bounded time) specified as a requirement? [Completeness, Spec FR-027]
- [ ] CHK008 Is the request-id response header NAMED (or a naming convention required), rather than only "a response header"? [Gap, Spec FR-004]
- [ ] CHK009 Is the metrics endpoint PATH specified as a requirement (the spec defers it to an assumption "stable path"), or is path stability itself a testable requirement? [Ambiguity, Spec FR-009 / Assumption "Metrics endpoint path and protection"]
- [ ] CHK010 Are requirements defined for what happens when `METRICS_ENABLED` is false — does `/metrics` return 404, 403, or not register at all? [Gap, Spec FR-012]
- [ ] CHK011 Are requirements stated for log emission on requests that do NOT complete normally (connection reset, client abort, timeout) so "exactly one log line" is unambiguous for non-completing requests? [Gap, Spec FR-003, Edge "Logging must not become a failure mode"]
- [x] CHK012 Is the requirement that all new configuration flow through a single validated config boundary captured? [Completeness, Spec FR-028]

## Requirement Clarity

- [ ] CHK013 Is "a format a standard scraper can consume" quantified to a named exposition format (e.g. Prometheus text) in a requirement, rather than only in the Assumptions section? [Clarity, Spec FR-009 / Assumption "Logging/metrics stack"]
- [ ] CHK014 Is "bounded startup time" given a measurable value (seconds) in the requirement or success criterion? [Clarity, Spec FR-022, SC (none) / US3 Acceptance #2]
- [ ] CHK015 Is "within a bounded time" for graceful shutdown quantified with a default/maximum (plan implies 10s; spec leaves it unquantified)? [Clarity, Spec FR-027, SC-008]
- [ ] CHK016 Is "a safe default that does not impede normal interactive use" for the rate-limit threshold defined with a concrete number (plan suggests 300 req/min; spec does not commit)? [Clarity, Spec FR-017]
- [ ] CHK017 Is "generously bucketed by" the limiter (the non-exempt alternative for health probes) defined precisely enough to test, or is exemption the single required behavior? [Ambiguity, Spec FR-018, US2 Acceptance #4]
- [ ] CHK018 Is the threshold for "oversized" / "excessively long" correlation headers quantified (a max length / charset) so sanitisation is testable? [Clarity, Spec FR-008, Edge "Oversized or hostile correlation header"]
- [x] CHK019 Is "status class" defined unambiguously (e.g. 2xx/4xx/5xx grouping) for metric labelling? [Clarity, Spec FR-010]
- [ ] CHK020 Are "standard rate-limit headers" named (e.g. RateLimit-Limit / -Remaining / -Reset, or X- variants) so the contract is unambiguous? [Clarity, Spec FR-016, US2 Acceptance #1]
- [x] CHK021 Is "no secrets, auth tokens, or full request/response bodies" specific enough to drive a redaction allow/deny list? [Clarity, Spec FR-005, FR-011]

## Requirement Consistency

- [x] CHK022 Is the 429 path consistently required to reuse the existing `{ error, meta }` envelope and `RATE_LIMITED` code across FR, acceptance scenarios, and the named invariant? [Consistency, Spec FR-015, US2 Acceptance #2, Assumption "Single safety invariant"]
- [x] CHK023 Does the request-id requirement reconcile FR-004 (header + error meta) with SC-002 (retrievable in 100% of error cases) without contradiction? [Consistency, Spec FR-004, SC-002]
- [x] CHK024 Is the per-instance limiter limitation stated consistently in FR-020, the Edge Cases, the Key Entities, and the Assumptions (no claim of distributed behavior elsewhere)? [Consistency, Spec FR-020, Edge "Single-instance counter scope", Assumption]
- [x] CHK025 Is the CI hard-gate definition (typecheck/lint/build + unit/integration/invariants) consistent between FR-025 and SC-007 and the constitution's gate? [Consistency, Spec FR-025, SC-007]
- [ ] CHK026 Do FR-005 (workspace id present on log lines "when a principal is resolved") and the anonymous-caller rate-limiting edge case consistently describe what identity is logged for principal-less requests? [Consistency, Spec FR-005, FR-014, Edge "Anonymous callers"]
- [x] CHK027 Is the `.env.example` variable list consistent between FR-024 and US3 Acceptance #3 (database, port, CORS, log level, rate-limit threshold/window, metrics exposure)? [Consistency, Spec FR-024, US3 Acceptance #3]

## Acceptance Criteria Quality

- [x] CHK028 Are the success criteria measurable and technology-agnostic (e.g. "100% of handled requests produce exactly one structured line")? [Measurability, Spec SC-001, SC-004]
- [ ] CHK029 Is SC-006 ("zero variables read by the server absent from `.env.example`") backed by a requirement defining HOW the audit enumerates "variables the server reads"? [Measurability, Spec SC-006, FR-028]
- [ ] CHK030 Does SC-008 ("zero dropped in-flight responses") specify the observation method / load condition under which "zero dropped" is asserted? [Measurability, Spec SC-008]
- [x] CHK031 Is each user story given a self-contained Independent Test that does not depend on the other stories? [Acceptance Criteria Quality, Spec US1/US2/US3 Independent Test]
- [x] CHK032 Do acceptance scenarios use testable Given/When/Then form with concrete observable outcomes? [Acceptance Criteria Quality, Spec US1 Acceptance #1-6]

## Scenario Coverage

- [x] CHK033 Is the healthy / not-found / bad-input request mix covered so logging+metrics are exercised across status classes? [Scenario Coverage, Spec US1 Independent Test, US1 Acceptance #1]
- [x] CHK034 Is the throttle-event visibility scenario (429 appears in logs AND metrics) covered, linking US2 back to US1's surface? [Scenario Coverage, Spec FR-019, US2 Acceptance #5]
- [x] CHK035 Is the two-distinct-callers scenario (one throttled, the other unaffected) covered to prove per-caller keying? [Scenario Coverage, Spec FR-014, US2 Acceptance #3, SC-004]
- [x] CHK036 Is the clean-checkout-to-healthy-running-service scenario covered end to end (build image, compose up, migrate, health) using only `.env.example`? [Scenario Coverage, Spec US3 Independent Test, SC-005]
- [ ] CHK037 Is a scenario defined for a caller-supplied correlation id flowing end to end (reused in logs AND echoed in the response header) as a single trace? [Gap, Spec FR-002, US1 Acceptance #3]

## Edge Case Coverage

- [x] CHK038 Is the missing-correlation-header edge case (mint fresh, never error) specified? [Edge Case Coverage, Spec FR-002, Edge "Missing correlation header"]
- [x] CHK039 Is the hostile/oversized correlation-header edge case (reject/sanitise, no log injection) specified? [Edge Case Coverage, Spec FR-008, Edge "Oversized or hostile correlation header"]
- [x] CHK040 Is the logging-must-not-fail-the-request edge case captured as a requirement and a named invariant? [Edge Case Coverage, Spec FR-007, Edge "Logging must not become a failure mode"]
- [x] CHK041 Is the anonymous/principal-less flood edge case (keyed by network identity, stays bounded) covered? [Edge Case Coverage, Spec FR-014, Edge "Anonymous callers and rate limiting"]
- [ ] CHK042 Is the window-boundary quota-doubling edge case stated as a verifiable requirement (consistent window accounting at the reset boundary), or only as an aspiration? [Ambiguity, Spec Edge "Clock/window boundaries"]
- [x] CHK043 Is the DB-not-ready-on-startup edge case (retry/wait, never crash-loop) and the failed-migration edge case (fail loudly, never serve half-migrated) covered? [Edge Case Coverage, Spec FR-023, Edge "Migrations on compose startup"]
- [x] CHK044 Is the `.env.example` drift edge case named as a defect this epic's verification must catch? [Edge Case Coverage, Spec SC-006, Edge "`.env.example` drift"]
- [ ] CHK045 Is there a requirement for a metrics-sink/slow-sink failure (distinct from logging) so FR-007's "metrics recording" branch is independently covered? [Gap, Spec FR-007, Edge "Logging must not become a failure mode"]

## Non-Functional Requirements

- [x] CHK046 Is the tenant-isolation NFR (no cross-workspace data in logs/metrics; aggregate-only metrics) stated as a supporting invariant per constitution Art. II? [Non-Functional, Spec FR-011, Assumption "Single safety invariant", Constitution II]
- [x] CHK047 Is the error-discipline NFR (never a 500 for over-limit; reuse `{ error, meta }`) captured per constitution Art. IX? [Non-Functional, Spec FR-015, Constitution IX]
- [x] CHK048 Is the named safety invariant for the trust spine explicitly declared per constitution Art. I (429 always carries RATE_LIMITED; observability never alters outcomes)? [Non-Functional, Spec Assumption "Single safety invariant", Constitution I]
- [ ] CHK049 Is an upper bound on per-request observability overhead (latency/memory) specified, so "must not become a failure mode" has a performance ceiling, not only a correctness one? [Gap, Spec FR-007]
- [x] CHK050 Is the durability NFR addressed by EXPLICITLY scoping the in-process counter as a baseline with a named follow-up, rather than silently violating the constitution's "durable state is durable" rule? [Non-Functional, Spec FR-020, Constitution "durable state is durable"]
- [x] CHK051 Is configurability of log level, rate-limit threshold/window, and metrics exposure required via env, not code? [Non-Functional, Spec FR-006, FR-012, FR-017]

## Dependencies & Assumptions

- [x] CHK052 Is the reuse of existing `RateLimitedError`/`RATE_LIMITED`/error handler stated as an explicit assumption (no new error shape)? [Assumption, Spec Assumption "Reuse of existing error machinery"]
- [x] CHK053 Is the dependency on the existing principal-resolution point (dev header stand-in, swappable for real auth) declared so the limiter key stays correct when auth lands? [Assumption, Spec Assumption "Auth is still the dev header stand-in", Constitution III]
- [x] CHK054 Is the out-of-scope list explicit (distributed limiter, OTel tracing, log shipping, K8s/Helm, alerting/dashboards)? [Assumption, Spec Assumption "Out of scope"]
- [ ] CHK055 Is the CI provider dependency (GitHub Actions) flagged as an assumption with provider-agnostic gate commands, and is the `TEST_DATABASE_URL` provisioning behavior a firm requirement vs. an assumption? [Assumption, Spec Assumption "CI provider", FR-026]
- [ ] CHK056 Is the assumption that network/ingress-layer scrape restriction is the deployment's responsibility (not the app's, beyond enable/disable) reconciled with FR-012 so the app's responsibility boundary is unambiguous? [Ambiguity, Spec Assumption "Metrics endpoint path and protection", FR-012]

## Ambiguities & Conflicts

- [ ] CHK057 Is it unambiguous whether `/metrics` and `/v1/health` sit OUTSIDE the rate limiter, the `{ data, meta }`/`/v1` versioning, or both — the plan asserts operational endpoints, but the spec only exempts `/v1/health`, not `/metrics`? [Ambiguity, Spec FR-018, Plan "Constitution Check IX"]
- [ ] CHK058 Is there a potential conflict between FR-003 ("exactly one request-completion log line per request") and any startup/error/non-request log lines that could be miscounted by SC-001's "100% ... exactly one"? [Conflict, Spec FR-003, SC-001]
- [ ] CHK059 Is the caller-key definition for the limiter unambiguous when BOTH a principal and network identity are present (which takes precedence, and is the network identity trustworthy behind a proxy)? [Ambiguity, Spec FR-014, Edge "Anonymous callers"]
- [x] CHK060 Is it unambiguous that this epic adds no graph nodes/edges, no DB tables, and no new migrations (so reviewers do not expect schema changes)? [Clarity, Spec Key Entities note, Plan "Storage"]

## Notes

- Items left `[ ]` (CHK008-011, 013-018, 020, 026, 029, 030, 037, 042, 045, 049, 055-059) are the genuine gaps/ambiguities/conflicts to resolve or consciously accept before implementation; they feed the verify pass.
- Several quantitative defaults (shutdown timeout, rate-limit default, startup bound) live only in plan.md, not spec.md — promoting them into spec requirements/SCs would make the spec self-sufficiently measurable.
- This feature is PLANNED; closing the clarity/measurability gaps above makes it implementation-ready against the constitution's hard gate.
