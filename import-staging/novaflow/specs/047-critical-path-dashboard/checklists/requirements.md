# Requirements Quality Checklist: Critical-Path & Scheduling Dashboard

**Purpose**: Unit-test the REQUIREMENTS for feature 047 (not the implementation) — assess whether the spec is complete, clear, consistent, measurable, and implementation-ready before any code is written. This feature is PLANNED (not built), so completeness/clarity/measurability are emphasized.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is a read-only scheduling endpoint requirement defined with its scope (project/root) and engine reuse stated? [Completeness, Spec FR-001]
- [x] CHK002 Is the mapping from `depends_on` edges to CPM precedences (`to` precedes `from`) explicitly specified? [Completeness, Spec FR-002]
- [x] CHK003 Are all schedule output fields (project duration, ordered critical-path ids, per-task ES/EF/LS/LF/slack) enumerated as requirements? [Completeness, Spec FR-004]
- [x] CHK004 Is a requirement defined for cycle detection returning a machine-readable error code rather than a 500? [Completeness, Spec FR-006]
- [x] CHK005 Is a what-if endpoint requirement defined including its inputs, outputs, and no-persistence constraint? [Completeness, Spec FR-009]
- [ ] CHK006 Is the `scope` parameter's identity, format, and resolution defined — e.g. what a "project scope" id is, how a project is delimited within a workspace graph (project node? subgraph membership edge?), and how a task is determined to belong to a given scope? [Gap, Spec FR-001 / Assumptions §Scope selection]
- [ ] CHK007 Is the at-risk threshold's unit, configuration mechanism, and authority defined — who sets it (per-workspace? per-request query param? server constant?), where it is stored, and its allowed range? [Gap, Spec FR-005 / Assumptions §At-risk threshold]
- [ ] CHK008 Is a requirement defined for the `meta` portion of the `{ data, meta }` envelope for schedule responses (what meta fields, e.g. compute timing, scope echo, threshold used, are included)? [Gap, Spec FR-006]
- [ ] CHK009 Are observability requirements (structured logging with request ids, a metrics surface for the schedule/what-if endpoints) stated, as the constitution requires for shippable services? [Gap, Constitution §Security/Operability]
- [ ] CHK010 Is the source attribute name and type for task duration specified at the requirements level (the spec says "stored attributes"; plan/tasks say `properties.estimate`) so the contract is unambiguous without reading the plan? [Gap, Spec FR-003]

## Requirement Clarity

- [x] CHK002b Is the precedence semantics ("`from depends_on to` means `to` must finish before `from` starts") stated unambiguously? [Clarity, Spec §User Scenarios / FR-002]
- [x] CHK011 Is the default duration for a task with no duration attribute quantified (0 working days) rather than left vague? [Clarity, Spec FR-003 / Edge Cases]
- [x] CHK012 Are the three slip-risk classes defined with exact slack boundaries (`critical` slack=0; `at-risk` 0<slack≤threshold; `safe` slack>threshold)? [Clarity, Spec FR-005]
- [ ] CHK013 Is the at-risk threshold default a fixed requirement or only an Assumption? The Assumptions section says "chosen default: 1 working day" — is this binding on FR-005 or open to change, and is the boundary inclusivity (slack exactly = threshold ⇒ at-risk) stated normatively in a requirement rather than only in a task? [Ambiguity, Spec FR-005 / Assumptions §At-risk threshold]
- [ ] CHK014 Is "milestone moved" defined precisely — does it mean new project duration strictly greater than baseline, or any change (could a slip ever reduce duration)? The what-if FR uses the phrase without a numeric definition. [Ambiguity, Spec FR-009 / US3 AS-1/AS-2]
- [ ] CHK015 Is the term "project" given a single consistent definition? FR-001 says "a project (or root scope)", Key Entities says "project/root scope supplied by the caller", and Assumptions says "if none is given ... all task nodes ... in the workspace" — is the default-to-whole-workspace behavior a normative requirement? [Ambiguity, Spec FR-001 / Key Entities / Assumptions §Scope selection]
- [ ] CHK016 Is "near the critical path" (US2 narrative) reconciled with the discrete `at-risk` band, so there is no implied continuous proximity metric beyond the threshold rule? [Clarity, Spec §US2 / FR-005]
- [ ] CHK017 Is "a typical instance" (the SC-003 performance baseline) quantified or referenced to a defined hardware/profile, so the latency criterion is testable? [Ambiguity, Spec SC-003]

## Requirement Consistency

- [x] CHK018 Are the workspace-isolation requirement (FR-007) and its success criterion (SC-005) consistent in scope (every read: tasks, durations, edges)? [Consistency, Spec FR-007 / SC-005]
- [x] CHK019 Is the no-write/no-mutation requirement (FR-015) consistent with the what-if no-persistence requirement (FR-009) and the append-only criterion (SC-007)? [Consistency, Spec FR-009 / FR-015 / SC-007]
- [x] CHK020 Is the cycle-error requirement (FR-006) consistent with its success criterion (SC-004) and the cyclic-dependencies edge case (never a 500)? [Consistency, Spec FR-006 / SC-004 / Edge Cases]
- [ ] CHK021 Is the what-if HTTP method consistent with the API discipline? The plan uses `POST /v1/schedule/whatif` as a "pure read", while Principle IX/VI tie `Idempotency-Key` to unsafe writes — is the requirement that a POST-as-read carries no `Idempotency-Key` stated in the spec itself (it appears only in plan/tasks)? [Conflict, Spec FR-009 / Constitution §VI/IX]
- [ ] CHK022 Are the error codes consistent across requirements for the same failure? FR-006 names a cycle error; FR-010 names what-if validation errors; the plan introduces `VALIDATION_FAILED`/`DEPENDENCY_CYCLE`/`NOT_FOUND` — is the unknown-task-id case fixed to one code (NOT_FOUND vs VALIDATION_FAILED), since tasks list both? [Conflict, Spec FR-010 / plan §IX]

## Acceptance Criteria Quality

- [x] CHK023 Are the US1 acceptance scenarios numeric and verifiable (A(2d)→B(3d)→C(1d) + A→D(1d)→C ⇒ duration 6, critical [A,B,C])? [Acceptance Criteria, Spec §US1 AS-1]
- [x] CHK024 Does each success criterion express a measurable target (100% match, <1s, 0 misclassifications, 0 persisted mutations)? [Acceptance Criteria, Spec SC-001..SC-008]
- [x] CHK025 Is SC-006 (slip-risk matches slack with 0 misclassifications) tied to a verifiable engine output? [Acceptance Criteria, Spec SC-006]
- [ ] CHK026 Is SC-002 ("identify the critical path ... within 10 seconds of the screen loading") expressed as a testable requirement, given it mixes human task-completion time with screen load and has no defined measurement method? [Ambiguity, Spec SC-002]
- [ ] CHK027 Do the success criteria cover the dashboard slip-risk filter (FR-012) and the used-default-duration surfacing (FR-003) — i.e. is there a measurable outcome for every functional requirement, or are some FRs unmeasured? [Gap, Spec FR-003 / FR-012 / SC-001..SC-008]

## Scenario Coverage

- [x] CHK028 Is a workspace-isolation scenario specified (request schedule for W ⇒ only W's tasks/edges contribute)? [Coverage, Spec §US1 AS-4]
- [x] CHK029 Is an authorization-denial scenario specified (role lacking read access ⇒ machine-readable authz error, no data)? [Coverage, Spec §US1 AS-5 / FR-008]
- [x] CHK030 Is a what-if no-write scenario specified (stored duration unchanged, no audit/CRDT write)? [Coverage, Spec §US3 AS-3]
- [ ] CHK031 Is a scenario defined for a what-if duration equal to the current duration (no-op slip) and for a slip that decreases below current duration, so boundary what-if behavior is covered? [Gap, Spec §US3]
- [ ] CHK032 Is the used-default-duration UI/response surfacing covered by an acceptance scenario (the dashboard "MUST indicate the task was treated as zero-duration"), not only stated as an edge-case requirement? [Gap, Spec FR-003 / Edge Cases §Missing duration]

## Edge Case Coverage

- [x] CHK033 Is the cyclic-dependency edge case (incl. self-dependency) specified with required behavior (typed cycle error, never 500)? [Edge Cases, Spec §Edge Cases / FR-006]
- [x] CHK034 Is the empty-project edge case specified (duration 0, empty critical path, zero-state render not error)? [Edge Cases, Spec §Edge Cases / FR-013]
- [x] CHK035 Is the unknown/foreign-task edge-reference edge case specified (ignored in computation; cross-workspace never read)? [Edge Cases, Spec §Edge Cases / FR-007]
- [x] CHK036 Is the duplicate-edge edge case specified (no double-count, result unchanged)? [Edge Cases, Spec §Edge Cases]
- [x] CHK037 Is the large-graph edge case bounded by a latency budget or clear error, never silent truncation? [Edge Cases, Spec §Edge Cases / SC-003]
- [ ] CHK038 Is behavior specified for a negative or non-numeric stored duration on a task node (FR-003 only covers a missing duration; FR-010 covers what-if input, not stored data)? [Gap, Spec FR-003 / Edge Cases]
- [ ] CHK039 Is behavior specified for a `depends_on` edge whose endpoint node is soft-deleted, or a task node that is soft-deleted, so deleted entities cannot distort the schedule? [Gap, Spec §Edge Cases / Key Entities]
- [ ] CHK040 Is behavior specified for a what-if `taskId` that exists in the workspace but lies outside the requested `scope`, distinct from a task id that does not exist at all? [Gap, Spec FR-010 / §US3 AS-4]

## Non-Functional Requirements

- [x] CHK041 Is a tenancy-isolation non-functional requirement stated and tied to an invariant-style criterion (0 foreign nodes/edges)? [NFR, Spec FR-007 / SC-005]
- [x] CHK042 Is an authorization requirement stated with the server as sole authority and a machine-readable denial? [NFR, Spec FR-008]
- [x] CHK043 Is an append-only / no-write requirement stated for both schedule and what-if reads? [NFR, Spec FR-015 / SC-007]
- [x] CHK044 Is determinism stated as a requirement (identical graph + durations ⇒ identical schedule)? [NFR, Spec FR-015 / SC-001]
- [x] CHK045 Is the error/{data,meta} envelope discipline required for the scheduling endpoints? [NFR, Spec FR-006 / FR-016]
- [x] CHK046 Is the hexagonal/shared-core requirement stated (scheduling domain + shared view logic reused by web and mobile; thin React/RN)? [NFR, Spec FR-014]
- [x] CHK047 Is a client-side workspace-switch cache-purge requirement stated (Principle II mirror)? [NFR, Spec FR-016]
- [ ] CHK048 Is a rate-limiting / abuse-control requirement stated for the schedule and what-if endpoints, given the what-if is an on-demand compute over potentially large graphs (DoS surface), or is it justified as out of scope? [Gap, Constitution §Security/Operability / Spec FR-009]

## Dependencies & Assumptions

- [x] CHK049 Is the dependency on epic 040 (`GET /v1/edges` / edge read port) explicitly declared? [Dependencies, Spec Assumptions §Dependency on epic 040]
- [x] CHK050 Is the engine-reuse assumption explicit (reuse `criticalPath`/`slipImpact`/`fromDependsOn`, do not reimplement)? [Assumptions, Spec Assumptions §Engine reuse / FR-014]
- [x] CHK051 Is the out-of-scope boundary stated (no graph mutations; calendar/working-day conventions deferred; durations are abstract day counts)? [Assumptions, Spec Assumptions §Read-only / §Task type & duration]
- [ ] CHK052 Is the assumption that the schedule read maps to an existing `node:read` permission validated — i.e. is there a requirement that no NEW permission/role is needed, and that a partial-read role (can read some tasks but not others) yields a correct vs. denied schedule? [Assumption, Spec FR-008 / Assumptions §Auth boundary]
- [ ] CHK053 Is the assumed behavior when no `scope` is supplied (compute over the whole authorized workspace) confirmed as intended product behavior rather than an implementation convenience that could surprise a large-tenant caller? [Assumption, Spec Assumptions §Scope selection]

## Ambiguities & Conflicts

- [ ] CHK054 Is the relationship between US2's per-task slip-risk flag and a flag "on the task itself" (shown elsewhere) defined — is surfacing on non-dashboard task views in scope, or only on the dashboard (FR-012 only covers the dashboard)? [Ambiguity, Spec §US2 / FR-012]
- [ ] CHK055 Is there a single authoritative definition of how a task's `duration` relates to its earliest/latest finish when the default 0 is applied (a zero-duration task on the critical path) so the EF=ES degenerate case is unambiguous? [Ambiguity, Spec FR-003 / FR-004 / Edge Cases]
- [ ] CHK056 Are concurrency/consistency expectations stated for a schedule computed while the underlying graph is being edited (is a point-in-time read acceptable, or must the schedule reflect a consistent snapshot)? [Gap, Spec FR-015 / §Edge Cases]

## Notes

- Check items off as completed: `[x]`
- `[x]` = the spec already satisfies the requirement-quality question. `[ ]` = a genuine gap, ambiguity, or conflict to resolve before implementation (feeds the verify pass).
- Items are numbered sequentially (CHK001+). >=80% carry a real FR-/SC-/§ trace or a [Gap]/[Ambiguity]/[Conflict]/[Assumption] marker.
- This is a PLANNED feature: unchecked items should be resolved into the spec so it is implementation-ready.
