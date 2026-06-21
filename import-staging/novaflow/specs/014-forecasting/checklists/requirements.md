# Requirements Quality Checklist: Monte Carlo Completion Forecasting

**Purpose**: Unit-test the REQUIREMENTS for feature 014-forecasting — verify the spec's requirements are complete, clear, consistent, measurable, and cover all scenarios/edge cases. This evaluates the requirements themselves, not the implementation.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is there a requirement for every exported function in the package's public surface (`monteCarloCompletion`, `percentile`, `cycleTimeStats`, `throughputAverage`)? [Completeness, Spec FR-001/FR-009/FR-010/FR-011]
- [x] CHK002 Are the failure modes for insufficient history and degenerate (all-zero) history each given an explicit requirement? [Completeness, Spec FR-005, FR-006]
- [x] CHK003 Is a termination/safety-bound requirement defined to guarantee bounded execution for any input? [Completeness, Spec FR-007]
- [x] CHK004 Is the default behavior for the optional `runs` and `random` parameters specified (default count, default RNG)? [Completeness, Spec FR-004, FR-003]
- [x] CHK005 Are the shape and meaning of every field in the returned `Forecast` (`p50`, `p85`, `runs`, `samplesUsed`, `distribution`) defined? [Completeness, Spec FR-001, §Key Entities]
- [ ] CHK006 Is the data type / value domain of `backlog` specified (integer vs. fractional, sign), beyond the implied "items remaining"? [Gap, Spec §Key Entities]
- [ ] CHK007 Are the allowed value ranges for individual `throughputSamples` entries specified (must be non-negative integers? are fractional or negative samples rejected or accepted)? [Gap, Spec FR-002]
- [ ] CHK008 Is the behavior defined when `runs` is supplied as zero, negative, or non-integer (does it default, clamp, throw, or proceed)? [Gap, Spec FR-004]
- [x] CHK009 Is the package's dependency boundary stated as a requirement (pure, no I/O, only `@novaflow/shared-kernel`)? [Completeness, Spec FR-012]
- [ ] CHK010 Is the structure of the `distribution` histogram specified precisely (key = period count, value = run count; whether zero-count periods are omitted or present)? [Ambiguity, Spec FR-001]

## Requirement Clarity

- [x] CHK011 Is the percentile algorithm specified unambiguously enough to compute by hand (nearest-rank, `rank = ceil(p*N)`, 1-based, clamped to `[1, N]`)? [Clarity, Spec FR-009]
- [x] CHK012 Is "reproducible" defined in measurable terms (identical inputs + seeded RNG yield identical `p50`/`p85`) rather than left as a vague adjective? [Clarity, Spec FR-003]
- [x] CHK013 Is the minimum-history threshold quantified with a concrete number (ten samples) rather than a vague "enough history"? [Clarity, Spec FR-005, §Assumptions]
- [x] CHK014 Is the safety bound quantified (`backlog + 1000` periods) rather than described qualitatively? [Clarity, Spec FR-007]
- [ ] CHK015 Is the meaning of a "period" defined within the requirements rather than only deferred to consumers as unit-agnostic — is that deferral itself stated as an explicit assumption a reviewer can rely on? [Clarity, Spec §Assumptions]
- [x] CHK016 Is the no-AI / no-ML constraint expressed as a checkable requirement (resample empirical history with replacement) rather than a slogan? [Clarity, Spec FR-002]
- [ ] CHK017 Is "no positive sample" precise about the boundary — does a sample equal to zero count as non-positive, and is a mix of zeros and at least one positive sample explicitly allowed? [Ambiguity, Spec FR-006]

## Requirement Consistency

- [x] CHK018 Do the functional requirements (FR-008) and success criteria (SC-003) state the `p85 >= p50` and monotonicity invariants consistently? [Consistency, Spec FR-008, SC-003]
- [x] CHK019 Is the default run count (1000) stated consistently across requirements, assumptions, and entities? [Consistency, Spec FR-004, §Assumptions, §Key Entities]
- [x] CHK020 Do the error-type requirements distinguish `ValidationFailedError` (history guards) from `RangeError` (percentile bounds) consistently across FRs and edge cases? [Consistency, Spec FR-005/FR-006/FR-009, §Edge Cases]
- [x] CHK021 Is the safety-invariant name (FORECAST) referenced consistently between the FRs, Assumptions, and the invariant test claim? [Consistency, Spec FR-008, §Assumptions]
- [ ] CHK022 Is there a stated rule for `samplesUsed` vs. the minimum-ten guard so they cannot contradict (e.g., `samplesUsed` is always `>= 10` because fewer throws)? [Consistency, Spec FR-001 vs FR-005]

## Acceptance Criteria Quality

- [x] CHK023 Are the acceptance scenarios for US1 expressed in measurable Given/When/Then form with concrete inputs and expected outputs? [Acceptance Criteria, Spec §US1 Scenarios]
- [x] CHK024 Do the success criteria express pass thresholds quantitatively (100% of valid calls, 100% reproducible) rather than as "should usually"? [Acceptance Criteria, Spec SC-001..SC-005]
- [x] CHK025 Is each functional requirement traceable to at least one acceptance scenario or success criterion? [Acceptance Criteria, Spec §US1/§US2 Scenarios, SC-001..SC-005]
- [ ] CHK026 Are the success criteria free of implementation leakage, or do they bind to internal mechanics (e.g., seeded RNG) in a way that should be expressed as observable behavior? [Ambiguity, Spec SC-002]
- [ ] CHK027 Is there an acceptance criterion covering the `runs`-actually-performed reporting (returned `runs` equals requested) distinct from the default-1000 case? [Gap, Spec FR-004, §US1 Scenario 5]

## Scenario Coverage

- [x] CHK028 Is the primary forecasting flow (backlog + >=10 samples + seeded RNG -> full `Forecast`) covered by a scenario? [Coverage, Spec §US1 Scenario 1]
- [x] CHK029 Is the supporting-analytics flow (cycle-time stats and throughput mean) covered by its own scenarios independent of the forecast? [Coverage, Spec §US2 Scenarios]
- [x] CHK030 Is the reproducibility scenario (same seed -> identical result twice) explicitly covered? [Coverage, Spec §US1 Scenario 2]
- [x] CHK031 Is the monotonicity scenario (larger backlog -> `p50` no smaller) explicitly covered? [Coverage, Spec §US1 Scenario 3]
- [ ] CHK032 Is the default-RNG path (no `random` supplied) covered by a scenario describing that results are correct-but-not-reproducible, rather than only noted as an assumption? [Gap, Spec §Assumptions]

## Edge Case Coverage

- [x] CHK033 Is the too-little-history edge case (<10 samples) specified with its expected error? [Edge Case, Spec §Edge Cases, FR-005]
- [x] CHK034 Is the degenerate all-zero-history edge case specified with its expected error and rationale (would loop forever)? [Edge Case, Spec §Edge Cases, FR-006]
- [x] CHK035 Are the percentile edge cases (empty array, out-of-range `p`, `NaN`) each specified with the expected `RangeError`? [Edge Case, Spec §Edge Cases, FR-009]
- [x] CHK036 Is the empty-input case for `throughputAverage` specified to return `0` (no division by zero / `NaN`)? [Edge Case, Spec §Edge Cases, FR-011]
- [x] CHK037 Is the zero/negative-backlog edge case specified (completes in zero periods, consistent with monotonicity)? [Edge Case, Spec §Edge Cases, FR-008]
- [ ] CHK038 Is the empty-input case for `cycleTimeStats([])` specified (does it return `count: 0`, or throw via the underlying `percentile` `RangeError`)? [Gap, Spec FR-010 vs FR-009]
- [ ] CHK039 Is the boundary case of exactly ten samples specified as accepted (the `>= 10` vs `> 10` boundary)? [Ambiguity, Spec FR-005]
- [ ] CHK040 Is behavior defined when `throughputSamples` or `cycleTimes` contains `NaN`/`Infinity` entries? [Gap, Spec FR-002, FR-010]

## Non-Functional Requirements

- [x] CHK041 Is a bounded-time / termination guarantee stated as a non-functional requirement for any input (via the positive-sample guard and safety bound)? [NFR, Spec FR-006, FR-007, plan §Performance]
- [x] CHK042 Is the error-discipline expectation captured — no path returns `NaN`/undefined, errors are typed/machine-readable (`ValidationFailedError` -> `VALIDATION_FAILED`/422)? [NFR, Spec FR-005/FR-006/FR-011, Constitution IX]
- [x] CHK043 Is the clean-architecture / purity constraint expressed as a requirement (framework-agnostic, no infrastructure, reusable by web + server)? [NFR, Spec FR-012, Constitution X]
- [x] CHK044 Is the determinism-via-injected-port requirement stated (RNG injected as `() => number`, no global state)? [NFR, Spec FR-003, Constitution X]
- [ ] CHK045 Are tenancy/authorization/append-only NFRs explicitly scoped OUT in the spec (not just the plan), so a reviewer of spec.md alone knows this pure package owns no workspace rows or protected actions? [Gap, Constitution II/III/V vs Spec]
- [ ] CHK046 Is a precision/numeric-stability expectation stated for percentile and mean computations on large arrays (e.g., integer vs float drift, ordering guarantees)? [Gap, Spec FR-009, FR-011]

## Dependencies & Assumptions

- [x] CHK047 Is the assumption that consumers own persistence/scheduling/presentation (the package is pure and synchronous) stated explicitly? [Assumption, Spec §Assumptions]
- [x] CHK048 Is the assumption documented that samples are resampled as-is — not weighted, decayed, or adjusted? [Assumption, Spec §Assumptions]
- [x] CHK049 Is the assumption documented that the minimum-history (10) and safety bound (`backlog + 1000`) are fixed, non-configurable constants? [Assumption, Spec §Assumptions, FR-007]
- [x] CHK050 Is the single external dependency (`@novaflow/shared-kernel` for `ValidationFailedError`) declared as a dependency/assumption? [Dependency, Spec FR-012]
- [ ] CHK051 Is the assumption that a caller-supplied `random` returns a float strictly in `[0, 1)` stated as a precondition with defined behavior if violated (e.g., a value of exactly 1.0)? [Ambiguity, Spec FR-003]

## Ambiguities & Conflicts

- [ ] CHK052 Is it unambiguous whether `samplesUsed` reports the count of all supplied samples or only the positive ones used in burn-down? [Ambiguity, Spec §Key Entities, FR-001]
- [x] CHK053 Are the two percentile thresholds for the forecast (p50/p85) and the three for cycle time (p50/p85/p95) clearly distinguished so a reviewer does not conflate the two surfaces? [Consistency, Spec FR-008 vs FR-010]
- [ ] CHK054 Is there a potential conflict between "monotonic in backlog under the same seed" (FR-008) and the default non-reproducible `Math.random` path — is monotonicity claimed only under a seeded RNG, and is that scope unambiguous? [Conflict, Spec FR-008 vs §Assumptions]

## Notes

- AS-BUILT: this feature is already implemented; every item above tests requirement QUALITY in spec.md, not the code. A `[ ]` marks a place where the spec under-specifies something even though the implementation exists.
- `[x]` = the spec already satisfies the quality question; `[ ]` = a genuine gap/ambiguity/conflict that should feed the verify pass.
</content>
</invoke>
