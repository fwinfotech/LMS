# Requirements Quality Checklist: Living Critical Path (CPM) & Slip Risk

**Purpose**: Unit-test the *requirements* for feature 013-scheduling — confirm the spec is complete, clear, consistent, measurable, and covers every scenario/edge case before (and after) build. This evaluates the requirements themselves, not the code. The feature is as-built; an unchecked item flags where the spec under-specifies something even though the implementation exists.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are the three public entry points (`criticalPath`, `slipImpact`, `fromDependsOn`) each given a dedicated functional requirement defining inputs and outputs? [Completeness, Spec FR-001/FR-009/FR-011]
- [x] CHK002 Is the cycle-handling requirement (detect, throw, never loop) stated for `criticalPath` and explicitly inherited by `slipImpact`? [Completeness, Spec FR-006/FR-010]
- [ ] CHK003 Is the behavior of `slipImpact` defined when `taskId` is not a known task id (no-op, error, or treated as a new task)? [Gap, Spec FR-009]
- [ ] CHK004 Are input-validation requirements stated for malformed `Task` inputs (e.g. negative, zero, non-finite, or non-integer `duration`)? [Gap, Spec §Assumptions]
- [x] CHK005 Is the empty-network case (zero tasks) covered by an explicit requirement or edge-case entry? [Completeness, Spec §Edge Cases]
- [x] CHK006 Is the no-precedence / disconnected-task case covered with a defined expected result? [Completeness, Spec §Edge Cases, FR-004]
- [x] CHK007 Is the package's non-functional shape (pure, ESM, single barrel, sole dependency) captured as a requirement rather than left to the plan? [Completeness, Spec FR-012]
- [ ] CHK008 Is a requirement defined for a self-referential precedence (`predecessor === successor`) — is it a one-node cycle that errors, or ignored? [Gap, Spec FR-006]
- [ ] CHK009 Are duplicate precedences (the same predecessor→successor edge listed twice) addressed, or assumed harmless without statement? [Gap, Spec FR-007]

## Requirement Clarity

- [x] CHK010 Is "critical" defined with a precise, testable rule (slack === 0) rather than an informal phrase? [Clarity, Spec FR-005]
- [x] CHK011 Are `es`, `ef`, `ls`, `lf`, and `slack` each defined by an exact formula (`ef = es + duration`, `ls = lf - duration`, `slack = ls - es`)? [Clarity, Spec FR-003]
- [x] CHK012 Is the precedence direction semantics ("predecessor finishes before successor starts") stated unambiguously? [Clarity, Spec §Key Entities, §Assumptions]
- [x] CHK013 Is the `depends_on`→precedence inversion direction spelled out (`{from, to}` → `{predecessor: to, successor: from}`) so it cannot be implemented backwards? [Clarity, Spec FR-011, SC-004]
- [ ] CHK014 Is the ordering guarantee for the `critical` set ("topological order") deterministic — does the spec state how ties between equally-valid topological orders are broken? [Ambiguity, Spec FR-005]
- [x] CHK015 Is the sink-task default for latest-finish defined (defaults to project duration)? [Clarity, Spec FR-003]
- [ ] CHK016 Is the unit/dimension of `duration` and the schedule values defined precisely enough to be measurable (the spec says "unitless non-negative numbers" — is "non-negative" enforced or merely assumed)? [Ambiguity, Spec §Assumptions]

## Requirement Consistency

- [x] CHK017 Is `movedMilestone` defined identically across the requirement and acceptance scenario (`newDuration !== baselineDuration`)? [Consistency, Spec FR-009, US2 Scenario 3]
- [x] CHK018 Does the project-duration definition (max earliest-finish) agree with every worked example (A/B/C → 4)? [Consistency, Spec FR-004, US1 Scenario 1]
- [x] CHK019 Is the cycle error type consistent across `criticalPath` and `slipImpact` (`ValidationFailedError` / `VALIDATION_FAILED`)? [Consistency, Spec FR-006/FR-010, SC-003]
- [x] CHK020 Do the "ignore unknown-task precedence" requirement and the edge-case list describe the same silent-ignore behavior? [Consistency, Spec FR-007, §Edge Cases]
- [x] CHK021 Is the duplicate-id rule ("last-write-wins") stated consistently between the requirement and the edge-case list? [Consistency, Spec FR-008, §Edge Cases]

## Acceptance Criteria Quality

- [x] CHK022 Are the success criteria measurable with explicit pass thresholds (100% of tasks satisfy the formulas; 0% of cyclic inputs hang)? [Measurability, Spec SC-001/SC-003]
- [x] CHK023 Does each P1 user story carry an Independent Test that produces a concrete, checkable assertion (duration/slack/critical values, or a thrown error)? [Acceptance Criteria, Spec US1/US2 Independent Test]
- [x] CHK024 Is the headline slip-risk property expressed as a falsifiable criterion (critical slip moves milestone; in-slack slip does not)? [Acceptance Criteria, Spec SC-002]
- [x] CHK025 Is the gate criterion (typecheck/lint/build + Vitest unit & invariants green, named invariant included) stated as a concrete done-definition? [Acceptance Criteria, Spec SC-005]
- [ ] CHK026 Do the success criteria avoid leaking implementation detail (SC-001 references hand-computed expectations, but does any criterion bake in Kahn/forward-backward mechanics rather than observable outcomes)? [Acceptance Criteria, Spec SC-001, FR-002]

## Scenario Coverage

- [x] CHK027 Is there a scenario covering two parallel predecessors feeding one successor (the canonical fan-in)? [Coverage, Spec US1 Scenario 1]
- [x] CHK028 Is there a scenario verifying the per-task schedule invariants hold for every task, not just the critical ones? [Coverage, Spec US1 Scenario 2]
- [x] CHK029 Is the "no precedences" scenario covered with the multiple-max-duration-critical outcome stated? [Coverage, Spec US1 Scenario 3]
- [x] CHK030 Is the end-to-end `fromDependsOn`→`criticalPath` round-trip (edges fed straight into the engine) covered as a scenario? [Coverage, Spec US3 Scenario 2]
- [x] CHK031 Is both the milestone-moving and the non-moving `slipImpact` outcome covered (critical vs. in-slack)? [Coverage, Spec US2 Scenario 1/2]

## Edge Case Coverage

- [x] CHK032 Is the dependency-cycle edge case enumerated with the required outcome (throw, finite time)? [Edge Case, Spec §Edge Cases, SC-003]
- [x] CHK033 Is the "slip exactly equals slack" boundary defined as *not* moving the milestone (inclusive boundary)? [Edge Case, Spec §Edge Cases, US2 Scenario 2]
- [ ] CHK034 Is a slip that *reduces* a task's duration (newDuration < current) addressed — can shortening a non-bottleneck change the milestone, and is that expected? [Gap, Spec FR-009]
- [ ] CHK035 Is the precision/tolerance of the `newDuration !== baselineDuration` comparison specified for non-integer durations (floating-point equality risk)? [Gap, Spec FR-009, §Assumptions]
- [x] CHK036 Is the unknown-task-precedence edge case covered (ignored, no error)? [Edge Case, Spec §Edge Cases, FR-007]
- [x] CHK037 Is the duplicate-task-id edge case covered (last-write-wins, no crash)? [Edge Case, Spec §Edge Cases, FR-008]

## Non-Functional Requirements

- [x] CHK038 Is purity/non-destructiveness stated as a requirement (`slipImpact` does not mutate caller input; no I/O, no persistence)? [NFR, Spec FR-010/FR-012]
- [x] CHK039 Is a performance/termination expectation captured (linear-time computation; finite-time cycle detection / no hang)? [NFR, Spec SC-003, plan §Performance]
- [x] CHK040 Is the architectural-boundary requirement (no Fastify/pg/React/UI; sole dependency `@novaflow/shared-kernel`; reusable by web & mobile) stated? [NFR, Spec FR-012, §Assumptions; Constitution X]
- [x] CHK041 Is the API-error discipline requirement satisfied — bad input (cycle) yields a typed machine-readable code, never a thrown string or 500? [NFR, Spec FR-006; Constitution IX]
- [x] CHK042 Is the named safety-invariant requirement (CRITICAL-PATH) explicitly declared so the feature meets Article I? [NFR, Spec §Assumptions, SC-002; Constitution I]
- [ ] CHK043 Are the multi-tenancy / authorization / append-only constitution dimensions explicitly scoped *out* with justification, so the absence of `workspace_id`/RBAC requirements is intentional not omitted? [Assumption, Spec §Assumptions; Constitution II/III/V]

## Dependencies & Assumptions

- [x] CHK044 Is the assumption that calendar/working-day/resource-leveling math is out of scope stated explicitly? [Assumption, Spec §Assumptions]
- [x] CHK045 Is the assumption that only finish-to-start precedence (no start-to-start, lag/lead) is supported documented? [Assumption, Spec §Assumptions]
- [x] CHK046 Is the dependency on a future caller (scheduling route / dashboard / live `depends_on` edges via `GET /v1/edges`) recorded so `slipImpact` having no production caller is a known, accepted state? [Assumption, Spec §Assumptions]
- [x] CHK047 Is the assumption that the caller supplies tasks/precedences/edges in-memory (the package fetches nothing) made explicit? [Assumption, Spec §Assumptions]

## Ambiguities & Conflicts

- [ ] CHK048 Does the spec resolve whether "non-negative" durations are validated or merely assumed — i.e. is passing a negative duration an undefined behavior gap or a stated error? [Ambiguity, Spec §Assumptions, FR-001]
- [ ] CHK049 Is there any ambiguity in "critical set emitted in topological order" when multiple valid orders exist, and does any consumer depend on a stable order? [Ambiguity, Spec FR-005]
- [x] CHK050 Is the relationship between US2's `newDuration` (output field) and the `newDuration` (input argument) name collision disambiguated so it cannot be misread? [Clarity, Spec FR-009]
