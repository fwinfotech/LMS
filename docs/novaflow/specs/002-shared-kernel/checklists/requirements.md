# Requirements Quality Checklist: Shared Kernel — Pure Building Blocks Every Layer Inherits

**Purpose**: Unit-test the REQUIREMENTS for the shared kernel — verify that spec.md (supported by plan.md/tasks.md) is complete, clear, consistent, measurable, and covers all scenarios/edge cases. This evaluates requirement quality, not the shipped code. An unchecked box means the spec under-specifies something even though the feature is already built.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are requirements defined for every primitive the feature owns (id, errors, result, clock, lamport/LWW, envelope)? [Completeness, Spec FR-001..FR-015]
- [x] CHK002 Is the injectability of `now`/`random` for `uuidv7` stated as a requirement, not just an example? [Completeness, Spec FR-002]
- [x] CHK003 Is the `ParseError` position-carrying requirement (`line`/`column` surfaced in `details`) specified? [Completeness, Spec FR-007]
- [x] CHK004 Is the purity / zero-runtime-dependency constraint captured as a requirement rather than an aspiration? [Completeness, Spec FR-015, Assumptions]
- [x] CHK005 Is the single-barrel public surface (`src/index.ts`) stated as a requirement? [Completeness, Spec FR-015]
- [ ] CHK006 Is the `INTERNAL` error code's `httpStatus` defined? The code appears in the ErrorCode entity and FR-006 prose but is omitted from the FR-006 `code`→`httpStatus` map. [Gap, Spec FR-006, Key Entities ErrorCode]
- [ ] CHK007 Is the structure/required keys of `Meta` specified, or is it intentionally an open record? `Meta` is named as an entity but no requirement constrains its contents. [Gap, Spec FR-014, Key Entities Meta]
- [ ] CHK008 Is the `LamportClock` `start?` parameter's default and valid range specified as a requirement? FR-011 names it but does not state its default or constraints. [Gap, Spec FR-011]
- [ ] CHK009 Are requirements stated for `resolveLww`'s handling of duplicate/identical timestamps within a non-empty set (beyond the empty-set case)? [Gap, Spec FR-013]

## Requirement Clarity

- [x] CHK010 Is "time-sortable" given a precise, testable definition (lexicographic sort matches mint order)? [Clarity, Spec FR-003, SC-003]
- [x] CHK011 Is the canonical UUID pattern that `isUuid` accepts defined unambiguously (version nibble `7`, variant `8`–`b`)? [Clarity, Spec FR-001, FR-004]
- [x] CHK012 Is the total order of `compareLamport` stated unambiguously (higher `lamport`, then `clientId`, `0` only on full equality)? [Clarity, Spec FR-012]
- [x] CHK013 Is "order-independent" defined concretely (identical winner across all permutations of arrival)? [Clarity, Spec FR-013, SC-001]
- [ ] CHK014 Is the tie-break direction on `clientId` specified (lexicographically higher vs lower wins)? FR-012 says "ties broken by clientId" without direction; SC-001 example implies higher wins but the requirement itself is silent. [Ambiguity, Spec FR-012]
- [ ] CHK015 Is the `random` contract precise about its range and what happens at the boundary `random() === 1` or values outside `[0,1)`? [Ambiguity, Spec FR-002]
- [ ] CHK016 Is the meaning of `unwrap` "throws the error" specified for `Err` values that are not `Error` instances (e.g., a thrown string)? [Ambiguity, Spec FR-009, Edge Cases]

## Requirement Consistency

- [x] CHK017 Do the FR-006 code→status pairs match the Acceptance Scenarios and the Key Entities ErrorCode union? [Consistency, Spec FR-006, US2 Scenario 1, Key Entities]
- [x] CHK018 Is the envelope shape in FR-014 consistent with the constitution's `{ data, meta }` / `{ error, meta }` mandate? [Consistency, Spec FR-014, Constitution IX]
- [ ] CHK019 Is the ErrorCode list consistent across the spec? `CONSENT_REQUIRED` and `INVALID_STATE_TRANSITION` appear in FR-006 and the entity union but are omitted from US2's acceptance scenarios — is that intentional partial coverage? [Consistency, Spec FR-006, US2 Scenarios, Key Entities]
- [x] CHK020 Does the server-seq tiebreak boundary stay consistent (defined downstream in `@novaflow/crdt`, not here)? [Consistency, Spec Assumptions, Constitution IV]
- [x] CHK021 Are the `details`-omission rules consistent between `ParseError` (always present) and `errorEnvelope` (omitted when absent)? [Consistency, Spec FR-007, FR-014, Edge Cases]

## Acceptance Criteria Quality

- [x] CHK022 Are acceptance scenarios written in testable Given/When/Then form for every user story? [Acceptance Criteria, Spec US1–US5]
- [x] CHK023 Does each P1 user story have an Independent Test that can validate it in isolation? [Acceptance Criteria, Spec US1–US3 Independent Test]
- [ ] CHK024 Does any acceptance criterion exist for `Clock`/`fixedClock` equivalence of `Date`/string/number inputs, or only an Independent Test narrative? US5 Scenario 3 covers it, but is there an FR-level acceptance bar for malformed input to `fixedClock`? [Gap, Spec FR-010, US5]
- [x] CHK025 Are the success criteria measurable (5000 distinct ids, 24/24 permutations, 100% code→status pairs)? [Acceptance Criteria, Spec SC-001..SC-006]

## Scenario Coverage

- [x] CHK026 Is the primary happy path covered for each of the six primitives? [Coverage, Spec US1–US5 Acceptance Scenarios]
- [x] CHK027 Is the convergence (multi-replica, out-of-order arrival) scenario covered for LWW? [Coverage, Spec US3 Scenario 1, SC-001]
- [x] CHK028 Is the cross-consumer scenario (every package imports the kernel) captured as a measurable outcome? [Coverage, Spec SC-005]
- [ ] CHK029 Is there a requirement or scenario covering how consumers should map the kernel's codes to HTTP at the boundary, or is that explicitly out of scope here? The Assumptions say the HTTP filter is a later feature — is the handoff contract specified? [Gap, Spec Assumptions, FR-008]

## Edge Case Coverage

- [x] CHK030 Are extreme/fractional `now` inputs to `uuidv7` addressed (floored, low 48 bits)? [Edge Case, Spec Edge Cases]
- [x] CHK031 Is non-string input to `isUuid` covered as never-throwing? [Edge Case, Spec FR-004, Edge Cases]
- [x] CHK032 Is `ParseError` at position `0,0` (start of input) covered without coercion? [Edge Case, Spec Edge Cases]
- [x] CHK033 Is the empty-write-set `resolveLww` case covered (returns `undefined`)? [Edge Case, Spec FR-013, Edge Cases]
- [x] CHK034 Is a stale `observe` (remote below current counter) covered (counter does not rewind)? [Edge Case, Spec Edge Cases]
- [ ] CHK035 Is the collision behavior of `uuidv7` under a low-entropy / fixed `random` (e.g., two ids in the same millisecond) specified beyond the 5000-uniqueness practical bar? [Gap, Spec Assumptions, SC-003]

## Non-Functional Requirements

- [x] CHK036 Is the zero-infrastructure / no-I/O non-functional constraint stated and testable (zero runtime deps, 13 consumers)? [NFR, Spec FR-015, SC-005, Constitution X]
- [x] CHK037 Is the named safety invariant (CONVERGENCE, order-independence) declared with its proving test and constitution tie? [NFR, Spec Assumptions, SC-001, Constitution IV]
- [x] CHK038 Are determinism-under-test requirements (injectable time/randomness, injectable clock) specified? [NFR, Spec FR-002, FR-010]
- [ ] CHK039 Are observability requirements considered or explicitly waived for this pure library (no logging/metrics surface)? The spec is silent; is that a deliberate scope exclusion? [Assumption, Constitution Observability]

## Dependencies & Assumptions

- [x] CHK040 Is the assumption that the kernel is the dependency-graph leaf (depends on no `@novaflow/*` package) stated? [Assumptions, Spec Assumptions, Plan Technical Context]
- [x] CHK041 Is the hand-rolled (non-crypto) `uuidv7` assumption and its security limitation documented? [Assumptions, Spec Assumptions]
- [x] CHK042 Is the boundary assumption that envelope builders and code→status mapping are consumed (not enforced) here documented? [Assumptions, Spec Assumptions]

## Ambiguities & Conflicts

- [ ] CHK043 Is there an unresolved conflict between the Key Entities ErrorCode union (which includes `INTERNAL`) and FR-006's status map (which omits `INTERNAL`'s status)? [Conflict, Spec FR-006, Key Entities ErrorCode]
- [ ] CHK044 Is the `Result` default error type `E = Error` reconciled with `unwrap` throwing arbitrary `Err` payloads (a non-Error `E`)? [Ambiguity, Spec FR-009]

## Notes

- Check items off as completed: `[x]`
- Unchecked items surface genuine [Gap]/[Ambiguity]/[Conflict]/[Assumption] findings for the verify pass.
- Items are numbered sequentially (CHK###) for easy reference.
