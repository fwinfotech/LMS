# Requirements Quality Checklist: Multi-hop NovaQL & Graph Analytics Rollups

**Purpose**: Unit-test the *requirements themselves* (spec.md, supported by plan.md/tasks.md) for this
PLANNED feature — checking completeness, clarity, consistency, measurability, and scenario/edge-case
coverage so the spec is implementation-ready before any code is written. This checklist evaluates the
quality of the requirements, not the behavior of an implementation.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are requirements defined for both new primitive capabilities (recursive transitive traversal, reverse-direction traversal) and traverse-then-aggregate over each operator (count, sum, group by)? [Completeness, Spec FR-001, FR-002, FR-005]
- [ ] CHK002 Are write/mutation requirements stated for the new Sprint node type and Task `part_of` Sprint membership edges, or is the spec silent on how Sprints and their membership are authored? [Gap, Spec FR-023, FR-028]
- [ ] CHK003 Is a requirement defined for the fate of the legacy stored `Goal.progress` field once progress becomes derived (deprecated, hidden, kept-writable, backfilled)? [Gap, Spec FR-012, §Key Entities]
- [ ] CHK004 Are pagination/result-size requirements defined for unbounded result sets (large workload boards, deep traversals returning many nodes)? [Gap, Spec FR-018, FR-010]
- [ ] CHK005 Are observability requirements (structured logging with request ids, a metrics surface for query cost/latency) stated for the new read surfaces, as the constitution requires for shippable services? [Gap, Constitution §Security/Operability]
- [ ] CHK006 Is the contributing-node explainability payload for Goal progress specified at field level (which ids, complete vs total, ordering), beyond "identifies the contributing descendant nodes"? [Completeness, Spec FR-016]
- [ ] CHK007 Is the burndown's data-source granularity and gap-filling defined (what a "remaining-work point" is, snapshot cadence, missing-day handling, and behavior for a future/zero-length/already-ended sprint window) beyond "ordered series across the sprint window"? [Gap, Spec FR-025, US4 Scenario 4]

## Requirement Clarity

- [ ] CHK008 Is the system default maximum traversal depth quantified in a normative requirement rather than only asserted as an Assumption (FR-003 says "documented"; the value 32 appears only in §Assumptions/plan)? [Clarity, Spec FR-003, §Assumptions]
- [ ] CHK009 Is the "visited-node cap" given a concrete, measurable value in the requirements (FR-009/SC-010 reference a cap but no number is stated)? [Ambiguity, Spec FR-009, SC-010]
- [ ] CHK010 Is the term "leaf" and the completion rule (`status = done`) stated as normative requirements (with the eligible statuses enumerated) rather than living only in §Assumptions? [Clarity, Spec FR-013, §Assumptions]
- [ ] CHK011 Does FR-021 (person-with-no-work) resolve to one chosen behavior rather than offering "appear with 0, or be omitted" as open alternatives? [Ambiguity, Spec FR-021]
- [ ] CHK012 Does FR-020 (missing `estimate`) resolve to one rule rather than leaving "contribute 0 / still counted, or excluded" undecided? [Ambiguity, Spec FR-020, §Edge Cases]
- [ ] CHK013 Is the multi-hop NovaQL surface syntax (reverse, recursion, depth-bound notation) specified, or deferred entirely to "the chosen syntax" in tasks, leaving the requirement under-specified? [Clarity, Spec FR-001..FR-003, Tasks T008/T013]
- [x] CHK014 Is the default traversal direction for existing single-hop queries explicitly stated to remain forward (backward-compatibility intent is clear)? [Clarity, Spec §Edge Cases, §Assumptions]
- [ ] CHK015 Is "remaining-estimate sum" defined precisely (sum over not-done members) so FR-024 is computable without interpretation? [Clarity, Spec FR-024]
- [ ] CHK016 Are the P50/P85 "finish K of N" outputs defined with units and meaning (K = items finished by sprint end vs by a date) so FR-026 is unambiguous? [Ambiguity, Spec FR-026]

## Requirement Consistency

- [x] CHK017 Are the workspace-isolation requirement (FR-006) and the cross-workspace edge-leakage edge case mutually consistent (both require isolation across every hop)? [Consistency, Spec FR-006, §Edge Cases]
- [x] CHK018 Is the cycle-safety requirement consistent across the primitive (FR-004) and the Goal roll-up (FR-017), both requiring termination + count-once? [Consistency, Spec FR-004, FR-017]
- [ ] CHK019 Is the soft-delete exclusion rule confirmed to apply across all consumers (Goal roll-up, workload board, sprint membership), or stated only for the primitive? [Consistency, Spec FR-007]
- [ ] CHK020 Does the RBAC requirement (FR-030, "must not reveal nodes the principal could not read") reconcile with aggregates — is it specified how a sum/count behaves when contributing nodes are unreadable (exclude silently vs error vs partial)? [Conflict, Spec FR-030, FR-019]
- [x] CHK021 Is the read-only/append-only requirement (FR-031) consistent with the constitution's append-only invariant and stated for all derived values? [Consistency, Spec FR-031, Constitution Art. V]

## Acceptance Criteria Quality

- [x] CHK022 Are the success criteria measurable (percentages, counts, 0-discrepancy assertions) rather than vague quality statements? [Measurability, Spec SC-001..SC-010]
- [ ] CHK023 Is there a measurable performance/latency success criterion in the spec itself (the plan states p95 < 250 ms, but no SC captures it)? [Gap, Spec §Success Criteria, plan §Performance Goals]
- [x] CHK024 Does each user story carry an Independent Test that is objectively checkable against a seeded fixture? [Acceptance Criteria Quality, Spec US1-US4 Independent Test]
- [ ] CHK025 Is the "insufficient throughput history" forecast outcome backed by a measurable criterion (a flagged result with defined fields), or only described qualitatively? [Acceptance Criteria Quality, Spec FR-029]
- [x] CHK026 Is the no-500-on-bad-input guarantee tied to a measurable criterion (typed code, line/col, 0×500 across the corpus)? [Measurability, Spec SC-004, FR-008]

## Scenario Coverage

- [x] CHK027 Do acceptance scenarios cover depth-bounded traversal (explicit `depth(2)` excludes deeper nodes) and nested-goal propagation (a leaf change updating every ancestor on next read)? [Coverage, Spec US1 Scenario 4, US2 Scenario 2]
- [x] CHK028 Do scenarios cover team-scoped workload aggregation and sprint membership-change reflecting on the next read without manual recalc? [Coverage, Spec US3 Scenario 4, US4 Scenario 5]
- [ ] CHK029 Is there a scenario covering concurrent edits during a multi-step roll-up (the Edge Case names "consistent snapshot" but no FR specifies the isolation/consistency level)? [Gap, Spec §Edge Cases, FR-012]
- [ ] CHK030 Is there a scenario/requirement covering an authorization-filtered roll-up (a principal who can read the Goal but not all descendants), making FR-030's behavior observable? [Gap, Spec FR-030]

## Edge Case Coverage

- [x] CHK031 Are cycle and diamond-fan-in edge cases enumerated (incl. self-`part_of`), with the empty-result identity-value case and the non-numeric-field validation case specified? [Edge Case Coverage, Spec §Edge Cases, FR-004, FR-008]
- [x] CHK032 Is the unbounded/very-deep-graph case guarded by a documented depth/visited cap returning a limit error rather than a hang? [Edge Case Coverage, Spec §Edge Cases, FR-009]
- [ ] CHK033 Is behavior defined for an aggregate `group by` over a missing/null group-key field, distinct from the missing-`estimate` rule? [Gap, Spec FR-005, §Edge Cases]
- [ ] CHK034 Is behavior defined when a referenced Sprint/Goal id does not exist or is itself soft-deleted (404 vs typed error vs empty roll-up) on the new GET routes? [Gap, Spec FR-023, FR-012; Tasks T052]

## Non-Functional Requirements

- [ ] CHK035 Is a quantified performance/cost-bound requirement captured in the spec (not only the plan), tying the cost guard to a measurable latency/scan target? [Gap, Spec FR-009, plan §Performance Goals]
- [x] CHK036 Are tenancy isolation, node/edge RBAC, and append-only read-only computation each captured as non-functional requirements (not merely assumed)? [Non-Functional, Spec FR-006, FR-030, FR-031]
- [ ] CHK037 Is injection-safety / parameter-binding stated as a requirement on the extended NovaQL grammar (the plan asserts "never string-interpolated" but no FR captures it)? [Gap, Spec §Requirements, plan §Constraints]
- [x] CHK038 Is determinism/reproducibility specified as a non-functional requirement for both query results and Monte-Carlo forecasts? [Non-Functional, Spec FR-011, FR-027, SC-008]

## Dependencies & Assumptions

- [x] CHK039 Are the dependency on feature 040 (edge read-by-type-and-direction), reuse of `monteCarloCompletion`, and the additive-only Sprint node type all documented? [Dependencies, Spec §Assumptions, FR-023, FR-026]
- [ ] CHK040 Is the "no materialized cache in v1" assumption reconciled with the performance requirement — is read-time recomputation acceptable at the stated scale, or an unflagged risk? [Assumption, Spec §Assumptions, plan §Performance Goals]
- [ ] CHK041 Is the assumption that burndown can be derived from the append-only temporal record validated — does the requirement confirm the history carries per-Task status/estimate over time at the needed resolution? [Assumption, Spec FR-025, §Assumptions]
- [ ] CHK042 Is the "auth remains the existing principal-resolution path" assumption reconciled with the constitution note that the dev-header stand-in must be swappable, or is that obligation explicitly out of scope? [Assumption, Spec §Assumptions, Constitution §Security]

## Ambiguities & Conflicts

- [ ] CHK043 Does the spec resolve whether reverse + recursive can combine with depth bounds and aggregates in arbitrary order, or are only the demonstrated combinations supported (grammar-scope ambiguity)? [Ambiguity, Spec FR-001, FR-002, FR-005]
- [ ] CHK044 Is the relationship between `part_of` and `child_of` for Goal roll-up disambiguated (which is walked, in which direction, and how coexistence avoids double-counting)? [Ambiguity, Spec FR-012, FR-013]
- [ ] CHK045 Is the conflict between "exclude soft-deleted nodes by default" (FR-007) and a derived Goal-progress denominator resolved — does removing a soft-deleted leaf change a previously-reported percentage, and is that intended? [Conflict, Spec FR-007, FR-013]

## Notes

- PLANNED feature: emphasis is on completeness, clarity, and measurability so the spec is
  implementation-ready before build. Unchecked `[ ]` items mark genuine gaps/ambiguities/conflicts to
  resolve (ideally via `/speckit-clarify`) and feed the verify pass.
- Checked `[x]` items reflect quality questions the current spec already satisfies; they are not a
  blanket pass — each was assessed individually against spec.md.
- Recurring themes worth a focused resolution pass: (1) several documented rules live only in
  §Assumptions and should be promoted to normative FRs (depth value, leaf/completion rule,
  missing-estimate, no-work behavior); (2) RBAC-filtered aggregation semantics (CHK020/CHK030) are the
  highest-risk under-specified area; (3) no performance/latency criterion exists in the spec itself.
