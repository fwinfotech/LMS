# Requirements Quality Checklist: Backend Analytics Service — Forecasting API, CFD & Aging-WIP

**Purpose**: Validate that the requirements for feature 048 are complete, clear, consistent, measurable, and cover all scenarios/edge cases — i.e. that the spec is implementation-ready before any code is written. This is "unit tests for the requirements", not tests of the implementation.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: This feature is PLANNED (not yet built). Emphasis is on completeness, clarity, and measurability so the spec is unambiguous to implement. Items marked `[x]` are already satisfied by the spec; items left `[ ]` surface a genuine gap, ambiguity, or conflict to resolve before/during the verify pass.

## Requirement Completeness

- [x] CHK001 Is a versioned, server-side analytics endpoint requirement defined with an explicit response envelope and error model? [Completeness, Spec FR-001]
- [x] CHK002 Are all "existing" metrics that must be preserved on the server (Monte-Carlo forecast, cycle-time percentiles, throughput) enumerated with their exact fields? [Completeness, Spec FR-002]
- [x] CHK003 Is the requirement that raw nodes never leave the server stated independently of the payload-size requirement? [Completeness, Spec FR-003, Edge "Large workspace"]
- [x] CHK004 Is the single shared analytics contract (request DTO + response DTO + metric types) required to be defined exactly once and consumed identically by server and clients? [Completeness, Spec FR-004, SC-004]
- [x] CHK005 Are the new metrics (CFD, aging-WIP) each given their own functional requirement with inputs and output shape? [Completeness, Spec FR-006, FR-007]
- [x] CHK006 Is an explicit authorization action (`analytics:read`) required so the capability is grantable independently of node mutation? [Completeness, Spec FR-015]
- [x] CHK007 Is the single-metric-vs-full-summary selection capability captured as a requirement? [Completeness, Spec FR-016]
- [x] CHK008 Are structured observability/logging requirements defined (request id, workspace context) with an explicit prohibition on logging raw node contents? [Completeness, Spec FR-014]
- [ ] CHK009 Is a requirement defined for what the `meta` half of the `{ data, meta }` envelope MUST contain (e.g. `now` used, period config echoed, computeDurationMs, schema/contract version)? The spec names the envelope but never specifies `meta` contents. [Gap, Spec FR-001]
- [ ] CHK010 Are requirements stated for how the CFD per-status counts are aggregated when a node carries a status not present in the configured band order at request time (insertion position / sort key)? Edge "Unknown/custom status" says bands appear in "a stable order" but does not define the ordering rule. [Gap, Spec FR-006, Edge "Unknown/custom status values"]
- [ ] CHK011 Is there a requirement covering authentication failure (no/invalid principal) distinctly from authorization failure (valid principal, insufficient role)? FR-008 conflates "authenticated principal" and "read authorization"; the 401-vs-403 distinction is not specified. [Gap, Spec FR-008]
- [ ] CHK012 Are versioning/compatibility requirements defined for the shared contract (how a breaking DTO change is signaled to already-deployed clients)? Multi-client reuse (FR-004) implies contract evolution but no compat rule is stated. [Gap, Spec FR-004]

## Requirement Clarity

- [x] CHK013 Is "deterministic and reproducible" given a precise definition (identical inputs incl. `now`, period config, and seed → byte-for-byte equal output)? [Clarity, Spec FR-012, SC-002, Acceptance US1#2]
- [x] CHK014 Is the "forecast unavailable" condition expressed with a concrete, machine-readable reason code rather than prose? [Clarity, Spec FR-010, Edge "Insufficient history"]
- [x] CHK015 Is the default "done" status value and default collection (`task`) explicitly stated and marked overridable? [Clarity, Assumptions "Default done status"]
- [ ] CHK016 Is the unit of "age" for aging-WIP nailed down to one documented unit rather than "a documented unit"? FR-007 / Acceptance US4#1 defer the unit to "documented" without stating it (ms? days?). [Ambiguity, Spec FR-007, Acceptance US4#1]
- [ ] CHK017 Is "insufficient history" quantified consistently? The Edge note and Acceptance US1#3 say "fewer than 10 throughput windows", but FR-010 says only "insufficient history / no positive throughput sample" — is the threshold exactly 10, or also gated on positive samples? [Ambiguity, Spec FR-010, Edge "Insufficient history", Acceptance US1#3]
- [ ] CHK018 Is "stable order" for CFD status bands defined deterministically (e.g. first-seen, configured order, then lexical for unknowns)? Without a tie-break rule, "stable" is under-specified for the determinism guarantee. [Ambiguity, Spec FR-006, Edge "Unknown/custom status values", FR-012]
- [ ] CHK019 Is "clamped or rejected" for pathological bucket parameters disambiguated per parameter (which inputs clamp silently vs. which return a validation error)? Edge "Pathological bucket parameters" offers both outcomes without a rule mapping input→behavior. [Ambiguity, Spec FR-011, Edge "Pathological bucket parameters"]
- [ ] CHK020 Is the CFD semantic precise — "cumulative count per status" vs. "count currently in each status per bucket"? Acceptance US3#1 says "cumulative count" but US3 narrative says "how many items sat in each status across time", and the Independent Test asserts "cumulative arrived count per band is non-decreasing", which only holds for an arrived/cumulative reading, not a point-in-time WIP reading. [Ambiguity, Spec FR-006, Acceptance US3#1, US3 Independent Test]

## Requirement Consistency

- [x] CHK021 Do the FRs, Success Criteria, and Acceptance Scenarios agree that no raw nodes appear in the response and payload size is node-count-independent? [Consistency, Spec FR-003, SC-003, Acceptance US1#1]
- [x] CHK022 Is the "single implementation of the math" requirement stated consistently across FRs and SCs (FR-004/FR-005 ↔ SC-004)? [Consistency, Spec FR-004, FR-005, SC-004]
- [x] CHK023 Are the exclusion rules for soft-deleted / unparseable / inverted-timestamp nodes applied consistently across all metrics (cycle-time, throughput, CFD, aging)? [Consistency, Spec FR-013, Edge "Unparseable / inverted timestamps", Edge "Deleted nodes"]
- [ ] CHK024 Is the "POST is a safe read, no Idempotency-Key" decision consistent with the constitution's idempotency principle, and is that justification captured in the spec (not only the plan)? The spec body never states the route is a safe read; the rationale lives only in plan.md/tasks.md. [Conflict, Spec §Requirements, Constitution VI]
- [ ] CHK025 Are the role threshold and the action consistent between spec and plan? The spec only names the `analytics:read` action (FR-015) but never states the minimum role; plan.md fixes `MIN_ROLE = 'member'`. The spec should assert the minimum-role requirement so it is testable from the spec alone. [Consistency, Spec FR-008, FR-015]
- [ ] CHK026 Is the web `InsightsView` re-point requirement (FR-005) consistent with the plan note that epic 049 supersedes that view? The spec presents the re-point as the durable end state; the plan calls it "interim". [Conflict, Spec FR-005, Acceptance US2#2]

## Acceptance Criteria Quality

- [x] CHK027 Are the US1 acceptance scenarios written as testable Given/When/Then with concrete assertable fields (p50/p85/samplesUsed/runs, p50/p85/p95/count)? [Acceptance, Acceptance US1#1–#5]
- [x] CHK028 Does each Success Criterion express a measurable, technology-agnostic outcome (e.g. 100% agreement, payload independent of node count, 0% HTTP 500)? [Acceptance, SC-002, SC-003, SC-006]
- [x] CHK029 Is there an acceptance scenario asserting cross-workspace isolation (workspace A request reflects no workspace B data)? [Acceptance, Acceptance US1#5, SC-007]
- [ ] CHK030 Does any acceptance criterion bound the "synchronous compute" latency for the targeted dataset sizes (e.g. p95 response time for a 50k-node workspace)? SC-003 bounds payload size but no SC/AC bounds compute time, leaving "synchronous in the request path" without a measurable ceiling. [Gap, Spec SC-003, Assumptions "Compute location"]
- [ ] CHK031 Is SC-005 ("a mobile/second client renders the same numbers with zero re-implementation") measurable given mobile UI is explicitly out of scope this epic? The criterion's verification path is unstated for a client that does not yet exist. [Ambiguity, Spec SC-005, Assumptions "Mobile UI build"]

## Scenario Coverage

- [x] CHK032 Is there requirement coverage for the primary happy path (authenticated member fetches full summary server-side)? [Coverage, Acceptance US1#1, SC-001]
- [x] CHK033 Is the standalone-contract-consumption scenario (import shared types/helpers with no app present) covered as an independent test requirement? [Coverage, US2 Independent Test, Acceptance US2#1]
- [x] CHK034 Are single-metric requests (fetch only what a client renders) covered as a scenario, not just a capability? [Coverage, Spec FR-016, Acceptance — US1 narrative]
- [ ] CHK035 Is there a scenario/requirement for an authenticated principal whose targeted `collection`/`type` is valid but yields zero matching nodes vs. an unknown/unsupported collection name (two distinct outcomes)? Edge "Empty graph" covers zero nodes; an unknown collection is only implied under FR-011 validation. [Gap, Spec FR-011, Edge "Empty graph"]

## Edge Case Coverage

- [x] CHK036 Are insufficient-history, empty-graph, unparseable/inverted-timestamp, soft-deleted, large-workspace, unknown-status, and cross-tenant edges each enumerated with a defined behavior? [Edge, Spec Edge Cases list, FR-010, FR-013]
- [x] CHK037 Is the time-zone / explicit-`now` edge addressed so bucket boundaries are reproducible (explicit `now`, else server clock)? [Edge, Spec Edge "Time zone / now", FR-007, FR-012]
- [x] CHK038 Is the pathological-bucket-parameter edge addressed to prevent unbounded allocation? [Edge, Spec Edge "Pathological bucket parameters", FR-011]
- [ ] CHK039 Is behavior defined when an in-progress node has a `created` timestamp in the future relative to `now` (negative age)? The aging edge handles "unparseable/inverted" but not a valid-but-future `created`. [Gap, Spec FR-007, Acceptance US4#3]
- [ ] CHK040 Is behavior defined when the requested CFD range exceeds the maximum bucket count even at a sane bucket size (e.g. years at weekly buckets)? The clamp is stated for bucket size/count but not for a range that implicitly explodes bucket count. [Gap, Spec FR-011, Edge "Pathological bucket parameters"]

## Non-Functional Requirements

- [x] CHK041 Is workspace isolation stated as a non-negotiable requirement scoped to the caller's `workspace_id`, with the workspace id taken from the principal (not the request body)? [Non-Functional, Spec FR-009, SC-007, Constitution II]
- [x] CHK042 Is the never-a-500-for-bad-input discipline expressed as a requirement with machine-readable codes? [Non-Functional, Spec FR-011, SC-006, Constitution IX]
- [x] CHK043 Is observability (structured request-scoped logging, no raw node contents) required as a non-functional constraint? [Non-Functional, Spec FR-014, Constitution Observability]
- [x] CHK044 Is the payload bounded (size independent of node count) stated as a measurable non-functional outcome? [Non-Functional, SC-003, FR-003]
- [ ] CHK045 Are rate-limiting / abuse-control requirements addressed for this compute-heavy read route, or explicitly scoped out with justification? The constitution requires abuse controls on heavy/public surfaces; the spec is silent for an authenticated-but-expensive synchronous compute. [Gap, Constitution Security/Operability, Spec FR-001]
- [ ] CHK046 Is a named safety-invariant requirement stated in the spec (not only the tasks) per the constitution's invariant-first rule (workspace-isolation / no-raw-node-leakage / single-source-of-math)? The invariants are named in tasks.md/plan.md but the spec never declares which invariant guards the feature. [Gap, Constitution I, Spec §Requirements]

## Dependencies & Assumptions

- [x] CHK047 Is the completion-timing approximation (status transitions derived from `created`/`updated`/`status`) explicitly documented as an assumption inherited by CFD and aging-WIP? [Assumption, Spec Assumptions "Completion timing approximation"]
- [x] CHK048 Is the reuse of existing `@novaflow/forecasting` pure functions (for parity) stated as an assumption/dependency? [Assumption, Spec Assumptions "Forecasting math reuse", FR-002]
- [x] CHK049 Is the auth-context dependency (existing principal-resolution stand-in; no dependency on the real-auth epic) recorded as an assumption? [Assumption, Spec Assumptions "Auth context", FR-008]
- [x] CHK050 Is the "no new tables / edges / persisted analytics nodes; synchronous compute" boundary recorded so out-of-scope async/cached pipelines are clearly excluded? [Assumption, Spec Assumptions "Compute location", "No new edges"]
- [ ] CHK051 Is the default CFD bucket size / range and default aging age-band set asserted as a requirement (testable defaults), not only mentioned as a convention in Assumptions? FR-006/FR-007 require the metrics but the concrete defaults live only in Assumptions ("weekly buckets; <1w/1–2w/2–4w/>4w"). [Ambiguity, Spec FR-006, FR-007, Assumptions "Period model"]

## Ambiguities & Conflicts

- [ ] CHK052 Is the seed/randomness contract unambiguous — what happens when no `seed` is supplied (server default vs. nondeterministic), given FR-012 promises determinism only when a seed is provided? [Ambiguity, Spec FR-012, Acceptance US1#2]
- [ ] CHK053 Is there a single authoritative definition of "in-progress / not-done" reconciled across metrics — aging-WIP "not done", backlog, and CFD "non-done bands" should derive from the same `doneStatus` rule with no divergent definition? [Ambiguity, Spec FR-007, Edge "Unknown/custom status values", Assumptions "Default done status"]
- [ ] CHK054 Is the relationship between `periods`/`periodMs` (throughput) and CFD `range`/`bucketMs` clarified so a caller knows whether throughput windows and CFD buckets are independent or must align? The spec defines both period models without stating their interaction. [Ambiguity, Spec FR-002, FR-006, Assumptions "Period model"]

## Notes

- Check items off as resolved: `[x]`.
- 80%+ of items carry a traceability reference (FR-/SC-/§/Edge/Assumption) or a `[Gap]`/`[Ambiguity]`/`[Conflict]` marker.
- Unchecked items are the actionable backlog for the verify pass: resolve in spec.md before implementation so the planned feature is unambiguous.
