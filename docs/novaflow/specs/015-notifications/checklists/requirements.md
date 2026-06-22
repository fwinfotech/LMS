# Requirements Quality Checklist: Rule-Based Notification Engine

**Purpose**: Unit-test the REQUIREMENTS for feature 015-notifications — are they complete, clear, consistent, measurable, and do they cover every scenario and edge case? This evaluates the spec, not the shipped code; an unchecked box means the requirement text under-specifies something even though the engine is built.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are requirements defined for all three terminal actions (`deliver`, `batch`, `defer`)? [Completeness, Spec FR-001]
- [x] CHK002 Is the full decision precedence order stated as an explicit requirement rather than left implicit in the prose? [Completeness, Spec FR-013]
- [x] CHK003 Are requirements stated for each of the three UTC helpers (`isWithinQuietHours`, `nextOccurrenceOfHour`, `quietHoursEnd`)? [Completeness, Spec FR-006/FR-008/FR-009]
- [x] CHK004 Is the "no holding rule applies" fall-through (immediate deliver at event time) specified as its own requirement? [Completeness, Spec FR-010]
- [x] CHK005 Is the channel pass-through behavior captured as a requirement for every action, not just the deliver path? [Completeness, Spec FR-011]
- [ ] CHK006 Are input-validation requirements defined for malformed inputs (out-of-range `atHour`/`startHour`/`endHour` outside 0–23, a non-ISO `at` string, an unknown `importance`/`channel`)? SC-001 only promises "never throws on a *well-formed* input" and leaves malformed-input behavior unspecified. [Gap, Spec SC-001]
- [ ] CHK007 Is the behavior when BOTH `quietHours` and `digest` are configured and the event is `low`/`normal` but OUTSIDE quiet hours stated explicitly, beyond being inferable from precedence? [Gap, Spec FR-013]
- [ ] CHK008 Are requirements defined for the structure/format of `reasons[]` entries (machine-parseable codes vs. free-text), given FR-003 calls them "machine-and-human-readable" but only gives examples? [Ambiguity, Spec FR-003]
- [x] CHK009 Are the `Decision.at` semantics specified per action (now for bypass, digest hour for batch, window end for defer, event time for deliver)? [Completeness, Spec Decision entity]
- [ ] CHK010 Is the package's public export surface (which symbols are part of the contract vs. internal) defined as a requirement? FR-014 says "the decision function and its helpers" but does not enumerate the stable API. [Gap, Spec FR-014]

## Requirement Clarity

- [x] CHK011 Is "deterministic and side-effect-free" defined in measurable terms (identical inputs → deeply-equal output, no clock read, no mutation, no I/O) rather than as a slogan? [Clarity, Spec FR-002]
- [x] CHK012 Is the end-hour-exclusive convention stated unambiguously for quiet-hours windows? [Clarity, Spec FR-006]
- [x] CHK013 Is the distinction between `nextOccurrenceOfHour` ("strictly after `from`") and `quietHoursEnd` ("at or after `from`") made explicit so the off-by-one boundary is unambiguous? [Clarity, Spec FR-008/FR-009]
- [x] CHK014 Is "digest-eligible" defined by an exact importance set (`low`|`normal` only) rather than vaguely? [Clarity, Spec FR-007]
- [x] CHK015 Is the urgent-bypass opt-out condition (`urgentBypass` is "not `false`", so `undefined` still bypasses) stated precisely rather than as "bypass unless disabled"? [Clarity, Spec FR-004]
- [ ] CHK016 Is the term "next end-of-window instant" disambiguated for the case where the event UTC hour equals the `endHour` exactly (it is already outside, so no defer) vs. when it is at/after the end-hour instant but still inside? Scenarios 3 and 4 of US1 treat these subtly differently. [Ambiguity, Spec FR-005, US1 AS-3/AS-4]
- [x] CHK017 Is "all time computation in UTC" expressed concretely (via `getUTC*`/`Date.UTC`) rather than as a general aspiration? [Clarity, Spec FR-012]

## Requirement Consistency

- [x] CHK018 Is the precedence in FR-013 (urgent → defer → batch → deliver) consistent with the per-rule ordering claims in FR-004 ("evaluated before all other rules") and the Edge Cases section? [Consistency, Spec FR-013/FR-004]
- [x] CHK019 Do the "high importance is deferred but never batched" statements agree across FR-005, FR-007, and the Edge Cases list? [Consistency, Spec FR-005/FR-007]
- [x] CHK020 Are the importance and channel vocabularies (`low|normal|high|urgent`, `in_app|email|push`) stated identically in the Key Entities and Assumptions sections? [Consistency, Spec Key Entities / Assumptions]
- [x] CHK021 Is the degenerate window (`startHour === endHour` → `false`, covers nothing) described consistently in FR-006, the Edge Cases, and the QuietHours entity? [Consistency, Spec FR-006]
- [ ] CHK022 Do FR-002 ("MUST NOT mutate its inputs") and the entity descriptions agree on input immutability, given no requirement states what happens if a caller passes a frozen vs. shared object? [Assumption, Spec FR-002]

## Acceptance Criteria Quality

- [x] CHK023 Are the acceptance scenarios expressed with concrete Given/When/Then inputs and exact expected `Decision` values (action, channel, at) rather than vague outcomes? [Acceptance Criteria, Spec US1/US2/US3]
- [x] CHK024 Does each Success Criterion state a measurable target (e.g. "100% of cases", "exact next window-end instant") rather than a subjective quality? [Acceptance Criteria, Spec SC-001..SC-007]
- [x] CHK025 Is the determinism criterion backed by a concrete, named verification artifact (the NOTIFY invariant test) rather than left as an unverifiable claim? [Acceptance Criteria, Spec SC-002]
- [ ] CHK026 Does SC-007 ("full gate passes green") belong as a feature success criterion, or is it a process/CI assertion rather than a measurable product outcome? [Ambiguity, Spec SC-007]
- [x] CHK027 Are the boundary-hour acceptance cases (exactly at end hour, exactly at digest hour) covered by explicit scenarios rather than only general statements? [Acceptance Criteria, Spec US1 AS-3, US2 AS-3]

## Scenario Coverage

- [x] CHK028 Is there a requirement-level scenario for each precedence branch firing (urgent bypass, quiet-hours defer, digest batch, immediate deliver)? [Coverage, Spec US1/US2/US3]
- [x] CHK029 Is the "digest hour already passed today → roll to tomorrow" path covered by an explicit scenario? [Coverage, Spec US2 AS-3]
- [x] CHK030 Is the urgent-with-`urgentBypass:false` path (urgent loses its fast-path and is evaluated like any non-urgent event) covered as a scenario? [Coverage, Spec US3 AS-2]
- [ ] CHK031 Is the combined case — `urgentBypass:false` AND the urgent event lands inside quiet hours AND a digest is configured — covered by a scenario, so the reader knows whether it defers (it is `high`-equivalent, not digest-eligible)? [Gap, Spec US3 AS-2]
- [x] CHK032 Is the empty-rules (`{}`) scenario explicitly covered? [Coverage, Spec Edge Cases]

## Edge Case Coverage

- [x] CHK033 Are the wrap-around vs. same-day window edge cases (`{22,7}` vs `{1,5}`) and the exclusive end hour enumerated as edge cases? [Edge Cases, Spec Edge Cases / FR-006]
- [x] CHK034 Is the "deferral/batch target is never in the past" guarantee stated for both the quiet-hours and digest paths? [Edge Cases, Spec FR-008/FR-009, SC-003/SC-005]
- [ ] CHK035 Is the day/month/year roll-over edge for `nextOccurrenceOfHour`/`quietHoursEnd` (event at 23:xx batching to a digest hour the next calendar day, across month/year boundaries) called out, or only the within-day "today vs tomorrow" case? [Gap, Spec FR-008/FR-009]
- [ ] CHK036 Is there an edge-case requirement for an `at` timestamp that is not on an exact hour (minutes/seconds/millis present) — does deferral/batch normalize to `hh:00:00.000`, and is the event's sub-hour offset discarded as intended? [Ambiguity, Spec Edge Cases]
- [x] CHK037 Is the "urgent inside quiet hours is delivered at `now`, never reaching the quiet-hours branch" ordering edge explicitly documented? [Edge Cases, Spec Edge Cases]

## Non-Functional Requirements

- [x] CHK038 Is the purity / no-ambient-clock non-functional requirement (NOTIFY invariant, `now` injected) captured as a hard requirement with a named guarding invariant? [NFR, Spec Assumptions / SC-007, Constitution I]
- [x] CHK039 Is the clean/hexagonal-architecture constraint (framework-agnostic domain package, zero infra dependency, reusable by web and mobile) expressed as a requirement? [NFR, Spec FR-014, Constitution X]
- [x] CHK040 Does the spec correctly scope OUT the multi-tenancy (`workspace_id`) and authorization requirements as the consuming layer's responsibility, with that boundary stated rather than silently omitted? [NFR, Spec Assumptions, Constitution II/III]
- [x] CHK041 Is the durable-queue / persistent-store operability concern explicitly assigned to the delivery layer (out of scope here) rather than left ambiguous? [NFR, Spec Assumptions, Constitution operability]
- [x] CHK042 Is the explainability requirement (every Decision carries a non-empty `reasons[]`) treated as a hard requirement, consistent with the error-discipline article (no unexplained outcome)? [NFR, Spec FR-003, Constitution IX]
- [ ] CHK043 Is a performance/complexity expectation for `decide` stated in the spec (plan.md claims O(1), allocation-light), or does the spec leave performance entirely unspecified? [Gap, Spec — no performance SC]

## Dependencies & Assumptions

- [x] CHK044 Is the "decision core only, not delivery/persistence/scheduling" boundary stated as an explicit assumption so callers know their responsibilities? [Assumptions, Spec Assumptions]
- [x] CHK045 Is the "all times are UTC; per-recipient local-timezone resolution is the caller's concern" assumption documented as an out-of-scope item? [Assumptions, Spec Assumptions]
- [x] CHK046 Is the "no grouping/threading/dedup across events; batch = scheduled to the digest hour, not merged payloads" assumption stated to prevent a scope misread? [Assumptions, Spec Assumptions]
- [ ] CHK047 Is the declared-but-unused `@novaflow/shared-kernel` dependency acknowledged at the spec level, or only in plan.md, leaving a spec-vs-plan inconsistency about the package's real dependencies? [Assumption, Spec FR-014 vs Plan]

## Ambiguities & Conflicts

- [ ] CHK048 Is it unambiguous which timestamp `quietHoursEnd` returns when the event is exactly at the end-hour instant, given FR-006 says such an event is *outside* the window (no defer) while FR-009 accepts a candidate "at or after `from`" — could a reader infer a contradictory defer-to-self? [Conflict, Spec FR-006 vs FR-009]
- [ ] CHK049 Is the meaning of `digest.atHour === 0` (midnight) unambiguous for `nextOccurrenceOfHour`, or could "next occurrence strictly after `from`" be misread for an event already at 00:00? [Ambiguity, Spec FR-008]
- [x] CHK050 Is the conflict between "urgent bypass" and a configured quiet window resolved unambiguously by a stated precedence (urgent wins unless `urgentBypass:false`)? [Conflict resolved, Spec FR-004/FR-013]

## Notes

- Check items off as completed: `[x]`
- `[x]` = the spec already satisfies this requirement-quality question (this is an as-built spec and is largely well-formed).
- `[ ]` = a genuine gap, ambiguity, or conflict in the REQUIREMENTS that the verify pass should resolve, even though the code exists.
- Highest-risk open items: CHK006 (malformed-input behavior unspecified), CHK016/CHK048 (end-hour boundary ambiguity between FR-006 and FR-009), CHK036 (sub-hour timestamp normalization), CHK031 (combined urgent-bypass-off + quiet-hours + digest scenario).
