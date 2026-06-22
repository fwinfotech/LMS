# Requirements Quality Checklist: Workflow Engine — Sandboxed Code Steps with Hard Quotas

**Purpose**: Unit-test the REQUIREMENTS of feature 012-workflow-engine for completeness, clarity, consistency, measurability, and coverage — not the implementation. Each item asks whether the spec itself says enough, precisely enough, to be built and verified unambiguously.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are requirements defined for every quota dimension named in the feature input (wall-clock, external-call, egress, runs/min)? [Completeness, Spec FR-001/FR-003/FR-006/FR-011]
- [x] CHK002 Is the in-scope vs. out-of-scope boundary for CPU/memory/VM isolation explicitly stated as a requirement-level decision rather than left implicit? [Completeness, Spec §Assumptions, Edge Cases]
- [x] CHK003 Are requirements present for the successful (clean) run path, not only the failure paths? [Completeness, Spec FR-002, SC-006]
- [x] CHK004 Does the spec define the structured run-log fields a run MUST capture on every outcome? [Completeness, Spec FR-002, Key Entities/RunLog]
- [x] CHK005 Are the determinism seams (clock, fetcher, sleep) specified as required injectable inputs with stated defaults? [Completeness, Spec FR-009, Key Entities/RunnerDeps]
- [x] CHK006 Is the bounded capability surface handed to a code step (what it MAY and MAY NOT access) defined? [Completeness, Spec FR-010, Key Entities/StepContext]
- [ ] CHK007 Are requirements defined for whether/how concurrent runs sharing one runner instance interact (e.g., is the runner reentrant, are runs serialized)? [Gap]
- [ ] CHK008 Does the spec state the required observability surface (structured logging with request/run ids, metrics) the constitution mandates for shippable services, or explicitly scope it to the caller? [Gap, Constitution §Security/Operability]
- [ ] CHK009 Is there a requirement covering the relationship between the `RateLimiter` and `run()` (does `run()` consult the limiter, or is wiring entirely the caller's responsibility)? [Gap, Spec FR-011]

## Requirement Clarity

- [x] CHK010 Is the wall-clock budget input precisely named and typed (`Quotas.wallClockMs`, milliseconds) rather than a vague "timeout"? [Clarity, Spec FR-001, Key Entities/Quotas]
- [x] CHK011 Is "runaway" defined precisely enough to be testable (async/IO step that exceeds `wallClockMs`), distinct from a synchronous loop? [Clarity, Spec FR-001, Edge Cases]
- [x] CHK012 Is the egress match rule unambiguous about matching on URL `host` (host+port) rather than full URL or domain suffix? [Clarity, Spec FR-003, Edge Cases]
- [x] CHK013 Are the exact error messages for each failure mode specified verbatim (`wall-clock limit exceeded`, `egress not allowed for host`, `invalid egress URL`, `external call quota exceeded`)? [Clarity, Spec FR-001/FR-003/FR-005/FR-006]
- [x] CHK014 Are the three run statuses (`ok` / `quarantined` / `error`) enumerated as a closed set? [Clarity, Spec FR-008, Key Entities/RunLog]
- [ ] CHK015 Is "host" in the allow-list rule clarified for case-sensitivity, default ports, IDN/punycode, and userinfo/credentials in the URL? [Ambiguity, Spec FR-003]
- [ ] CHK016 Does the spec clarify whether `allowedDomains` entries are exact hosts only, and explicitly reject subdomain/wildcard matching, so authors aren't surprised? [Ambiguity, Spec FR-003, Edge Cases]
- [ ] CHK017 Is `durationMs` precision/source clarified beyond "from the injected clock" (monotonic vs. wall, integer vs. float, behaviour on a backwards clock)? [Ambiguity, Spec FR-002]

## Requirement Consistency

- [x] CHK018 Is the error-type reuse rule internally consistent — quota breaches → `QuotaExceededError` (429), egress blocks → `ForbiddenError` (403) — across all FRs that raise them? [Consistency, Spec FR-012, FR-006, FR-003]
- [x] CHK019 Is the "never rethrow to caller; every outcome is a RunLog" rule consistent with the wall-clock path, which internally uses a `QuotaExceededError` to signal timeout? [Consistency, Spec FR-001, FR-008, SC-006]
- [x] CHK020 Do the acceptance scenarios, success criteria, and FRs agree on the same observable fetcher-call counts for blocked (0) and allowed (1) egress? [Consistency, Spec FR-003/FR-004, SC-002, US2 scenarios]
- [ ] CHK021 Is the wall-clock outcome consistently classified — FR-001 maps a timeout to `status: 'quarantined'`, while FR-012 ties `QuotaExceededError` to "budget breaches"; is it clear a wall-clock breach is NOT classified as `error`? [Conflict, Spec FR-001 vs FR-012]
- [x] CHK022 Is the per-run isolation requirement consistent across its FR, success criterion, and invariant framing? [Consistency, Spec FR-007, SC-004, §Assumptions/SANDBOX-QUOTA]

## Acceptance Criteria Quality

- [x] CHK023 Are the success criteria measurable with concrete thresholds (100% of runaways quarantined, exactly N fetcher calls, 0 calls for blocked hosts)? [Measurability, Spec SC-001..SC-005]
- [x] CHK024 Does each P1/P2 user story include a concrete, independently runnable acceptance test definition? [Acceptance, Spec US1/US2/US3 Independent Test]
- [x] CHK025 Are acceptance scenarios written in observable Given/When/Then form tied to log fields and counters rather than internal code paths? [Acceptance, Spec US1/US2/US3 Acceptance Scenarios]
- [x] CHK026 Does SC-006 give a measurable "never rejects" guarantee covering all three terminal statuses? [Measurability, Spec SC-006]
- [ ] CHK027 Are the success criteria free of implementation leakage (e.g., naming `Promise.race`, class names) so they describe outcomes a black-box test could check? [Acceptance, Spec SC-001 references "SANDBOX-QUOTA invariant"; Ambiguity]

## Scenario Coverage

- [x] CHK028 Is the primary runaway-containment flow covered by an explicit scenario? [Coverage, Spec US1 Scenario 1, SC-001]
- [x] CHK029 Is the deny-by-default-egress flow (blocked then allowed) covered? [Coverage, Spec US2 Scenarios 1-2, SC-002]
- [x] CHK030 Is the external-call cap exhaustion and per-run reset flow covered? [Coverage, Spec US3 Scenarios 1-2, SC-003/SC-004]
- [x] CHK031 Is the rate-limiter admit/deny/recover-after-window flow covered? [Coverage, Spec US3 Scenario 3, SC-005]

## Edge Case Coverage

- [x] CHK032 Is the synchronous-infinite-loop limitation documented as an explicit out-of-scope edge case rather than silently unhandled? [Edge, Spec Edge Cases, §Assumptions]
- [x] CHK033 Are the boundary quotas covered — `maxExternalCalls: 0` and empty `allowedDomains: []`? [Edge, Spec Edge Cases]
- [x] CHK034 Is the invalid-URL parse-failure case specified to fail closed (ForbiddenError, fetcher not called)? [Edge, Spec FR-005, US2 Scenario 3]
- [x] CHK035 Is the "no fetcher injected" default-throws behaviour specified so an allow-listed call surfaces as an error, not a silent no-op? [Edge, Spec Edge Cases, Key Entities/RunnerDeps]
- [x] CHK036 Is the rate-limiter window-boundary reset condition (`>= windowMs`) specified precisely? [Edge, Spec Edge Cases, FR-011]
- [ ] CHK037 Are negative/zero/NaN/fractional quota inputs (`wallClockMs <= 0`, negative `maxExternalCalls`, non-integer values) specified, or input validation explicitly delegated? [Gap]
- [ ] CHK038 Is behaviour defined when a step both throws AND has already triggered a quota/egress error, or resolves after the wall-clock timeout already fired (late settlement of the abandoned promise)? [Gap]

## Non-Functional Requirements

- [x] CHK039 Is full determinism (no ambient reads of clock/network/timer) stated as a testable requirement? [NFR, Spec FR-009, Constitution Principle X]
- [x] CHK040 Is the architectural boundary (framework-agnostic domain package, dependency only on shared-kernel) stated as a requirement-level constraint? [NFR, Spec §Assumptions, Constitution Principle X]
- [x] CHK041 Is the deny-by-default safety posture (fetcher never invoked for blocked/invalid hosts) captured as a non-functional safety requirement, not just a happy-path FR? [NFR, Spec FR-003/FR-005, SC-002, Constitution Principle VII]
- [ ] CHK042 Are durability requirements for the rate-limit counter addressed — the constitution requires rate-limit counters use a shared/persistent store before being trusted beyond one instance; is the in-memory limitation stated as a requirement boundary? [NFR, Spec §Assumptions; Constitution §Operability — partially; verify it is a requirement not just a note]

## Dependencies & Assumptions

- [x] CHK043 Is the dependency on `@novaflow/shared-kernel` error types stated as the sole runtime dependency? [Dependencies, Spec §Assumptions, FR-012]
- [x] CHK044 Are the caller responsibilities deferred out of scope (admin allow-list UI/persistence, real auth, durable rate-limit store, isolated runtime) enumerated as explicit assumptions? [Assumptions, Spec §Assumptions]
- [x] CHK045 Is the named safety invariant (SANDBOX-QUOTA) and the principles it guards (VII, II) explicitly recorded? [Assumptions, Spec §Assumptions]
- [ ] CHK046 Does the spec state the assumed runtime/global availability (`URL`, `performance.now`, `setTimeout` on Node 20) as a dependency, or is that only in plan.md and unverifiable from the spec alone? [Assumption]

## Ambiguities & Conflicts

- [x] CHK047 Is the distinction between a "quarantined" runaway and an "error" failure unambiguous, so each failure mode maps to exactly one status? [Ambiguity-resolved, Spec FR-001/FR-008, US1 Scenario 3]
- [ ] CHK048 Does the spec resolve whether the external-call cap is checked before or after the egress check, since their ordering changes which error a step sees first when both would fire? [Ambiguity, Spec FR-003 vs FR-006]
- [ ] CHK049 Is it unambiguous whether `externalCalls` increments on a successful dispatch only, or also on a blocked/over-quota attempt — the counter's semantics drive SC-003's exactness claim? [Ambiguity, Spec FR-004 vs FR-006, SC-003]

## Notes

- This is an as-built spec; items test REQUIREMENT QUALITY, not code. A `[ ]` flags that the spec under-specifies something even though the implementation exists.
- Checked items ([x]) are requirement-quality questions the spec already satisfies; unchecked items ([ ]) surface a genuine gap/ambiguity/conflict for the verify pass.
- Highest-risk unchecked items: CHK021 (status classification of a wall-clock breach), CHK048/CHK049 (check ordering and counter semantics underpinning SC-003), CHK037/CHK038 (invalid-input and late-settlement edge cases), CHK042 (rate-limit durability as a stated requirement boundary).
