# Requirements Quality Checklist: Productivity — WIP Limits, Celebrations & Time-Tracking

**Purpose**: Unit-test the REQUIREMENTS themselves (spec.md, backed by plan.md/tasks.md) for completeness, clarity, consistency, measurability, and scenario/edge-case coverage before implementation begins. This is a requirements-quality gate, not an implementation test.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: This feature is PLANNED (not yet built). Items emphasize completeness, clarity, and measurability so the spec is implementation-ready. A checked item `[x]` means the spec already satisfies that quality question; an unchecked item `[ ]` surfaces a genuine gap/ambiguity/conflict for the verify pass.

## Requirement Completeness

- [x] CHK001 Are durability requirements defined for both the focus-session path and the manual-entry path so neither source loses acknowledged time? [Completeness, Spec FR-001, FR-004, FR-005]
- [x] CHK002 Is the heartbeat-persistence requirement stated with a worst-case lost-time bound rather than left open-ended? [Completeness, Spec FR-003, SC-002]
- [x] CHK003 Are requirements present for viewing both per-task total time and the underlying per-entry list (not just one)? [Completeness, Spec FR-006]
- [x] CHK004 Is the single-active-session policy specified as an explicit requirement with the start-while-active behavior (auto-stop + persist prior)? [Completeness, Spec FR-007, §Edge Cases]
- [x] CHK005 Are idempotency requirements defined for the unsafe TimeEntry create path covering retry and offline replay? [Completeness, Spec FR-008, SC-003]
- [x] CHK006 Are WIP-limit configuration requirements defined for the storage scope (per-workspace with optional per-user override) and the set of statuses that can be limited? [Completeness, Spec FR-013, §Assumptions]
- [x] CHK007 Are throughput-output requirements defined to a shape directly consumable by forecasting (epic 048) rather than left as an unstated integration? [Completeness, Spec FR-021]
- [x] CHK008 Is an audit requirement stated for TimeEntry create/edit and celebration-triggering completions? [Completeness, Spec FR-025]
- [ ] CHK009 Are requirements defined for editing or deleting an existing TimeEntry as first-class operations (only the append-only edge case mentions corrections; no FR covers an edit/delete API surface or its validation/auth)? [Gap, §Edge Cases]
- [ ] CHK010 Are requirements defined for pausing/resuming a focus session's persistence behavior — FR-004 lists pause/resume but no FR or SC states whether paused time is excluded from duration or whether a paused session still heartbeats? [Gap, Spec FR-004]
- [ ] CHK011 Are requirements defined for who may configure or change a WIP limit (authorization on the config write surface), as opposed to only who is counted? [Gap, Spec FR-013]
- [ ] CHK012 Are requirements defined for the period granularity options of throughput (day vs week) and how the window length is specified by the caller — Assumptions mention "day/week per request" but no FR/SC bounds the window or enumerates the granularities? [Gap, Spec FR-020, §Assumptions]

## Requirement Clarity

- [x] CHK012b Is "duration" quantified with measurable units and a non-negativity rule rather than left vague? [Clarity, Spec FR-001, FR-009]
- [x] CHK013 Is the heartbeat cadence quantified with a concrete default (≤ 60s) rather than an unspecified "periodically"? [Clarity, Spec FR-003, §Assumptions]
- [x] CHK014 Is the duration cap quantified (24h default) with a defined disposition (reject) for over-cap reports? [Clarity, Spec FR-009, §Edge Cases, §Assumptions]
- [x] CHK015 Is the WIP boundary semantics stated unambiguously (inclusive: at-limit silent, strictly-over warns)? [Clarity, Spec FR-015, FR-016, SC-005]
- [x] CHK016 Is the "no limit configured" condition defined precisely (absent OR zero OR negative all collapse to silent)? [Clarity, Spec FR-016, §Edge Cases]
- [ ] CHK017 Is "the in-progress status" defined concretely (which status value(s) qualify) rather than referencing a status the spec never enumerates? [Ambiguity, Spec FR-013, FR-014]
- [ ] CHK018 Is "the done state" / completion transition defined concretely (which status value constitutes done, and whether multiple terminal statuses count) for both celebrations and throughput? [Ambiguity, Spec FR-018, FR-020]
- [ ] CHK019 Is "owns and can see" defined unambiguously for WIP counting — does ownership mean assignee, creator (`created_by`), or both, given the spec uses "owns/assigned" interchangeably? [Ambiguity, Spec FR-014, §Assumptions]
- [ ] CHK020 Is the timezone source for throughput period bucketing pinned to a single authority (workspace vs user timezone) — the edge case says "workspace/user timezone" with a slash, leaving which one ambiguous? [Ambiguity, Spec FR-022, §Edge Cases]
- [ ] CHK021 Is "brief" celebration quantified (duration/dismissal behavior) rather than left subjective? [Ambiguity, Spec FR-018]

## Requirement Consistency

- [x] CHK022 Are the FR-level WIP boundary rule (FR-016) and the SC-level WIP boundary measure (SC-005) consistent on the inclusive/strictly-over semantics? [Consistency, Spec FR-016, SC-005]
- [x] CHK023 Is the idempotency requirement (FR-008) consistent with its success measure of exactly-one across 100% of replays (SC-003)? [Consistency, Spec FR-008, SC-003]
- [x] CHK024 Is the reopen-no-double-count rule consistent between the throughput requirement and its success measure? [Consistency, Spec FR-022, SC-008]
- [x] CHK025 Are the workspace/user isolation requirements consistent across reads, writes, aggregations, and WIP counts (no surface left unscoped)? [Consistency, Spec FR-010, FR-011, FR-014, SC-006]
- [ ] CHK026 Is the celebration re-fire rule consistent between FR-018 ("at most once per completion event") and the edge case allowing re-fire on a genuine new open→done — are "event" and "transition" used to mean the same unit? [Consistency, Spec FR-018, §Edge Cases]
- [ ] CHK027 Is the "active session is single-writer per user" edge-case claim consistent with the offline/idempotent-replay model, where a second client could replay a create — is there a stated reconciliation rule? [Consistency, §Edge Cases, Spec FR-007, FR-008]

## Acceptance Criteria Quality

- [x] CHK028 Are success criteria measurable and technology-agnostic (percentages, bounded seconds, exactly-one) rather than implementation-specific? [Acceptance Criteria, Spec SC-001..SC-010]
- [x] CHK029 Does each success criterion trace to at least one functional requirement (no orphan SCs)? [Acceptance Criteria, Spec SC-001..SC-010]
- [x] CHK030 Is the "never a 500 for bad input" criterion stated as a measurable 100%-of-malformed-cases outcome with a required envelope/error-code shape? [Acceptance Criteria, Spec SC-010, FR-009]
- [ ] CHK031 Does a measurable success criterion exist for the focus-session pause/resume duration-accounting behavior, or is FR-004's pause/resume untestable for lack of an SC? [Gap, Spec FR-004]
- [ ] CHK032 Is there an acceptance criterion for the celebration-coalescing rate limit beyond "at most one per batch" (e.g., what defines a batch boundary / window)? [Acceptance Criteria, Spec SC-007, FR-019, §Edge Cases]

## Scenario Coverage

- [x] CHK033 Do acceptance scenarios cover the primary durable-write happy path (start → stop → durable TimeEntry linked to task and author)? [Coverage, Spec US1 Scenario 1]
- [x] CHK034 Do scenarios cover the WIP over-limit, at-limit boundary, and no-limit-configured paths? [Coverage, Spec US2 Scenarios 1,2,4]
- [x] CHK035 Do scenarios cover both halves of Story 3 (single dismissible celebration AND real throughput consumed by forecasting)? [Coverage, Spec US3 Scenarios 1,3]
- [x] CHK036 Is the reactive-update path (WIP clears without page reload on status change) covered as a scenario? [Coverage, Spec US2 Scenario 3, FR-017]
- [ ] CHK037 Is there a scenario covering manual-entry validation specifically (manual create with an explicit duration vs start/end), distinct from the focus-session path? [Gap, Spec FR-005, US1]

## Edge Case Coverage

- [x] CHK038 Is the tab-close-mid-session case covered with a bounded data-loss guarantee tied to the heartbeat cadence? [Edge Case, Spec US1 Scenario 2, §Edge Cases, FR-003]
- [x] CHK039 Is the concurrent-timers case covered with a defined single-active-session resolution? [Edge Case, §Edge Cases, FR-007]
- [x] CHK040 Is the clock-skew / negative-duration / over-cap case covered with a defined clamp-or-reject rule? [Edge Case, Spec US1 Scenario 6, §Edge Cases, FR-009]
- [x] CHK041 Is the bulk-completion celebration-spam case covered with a coalescing rule? [Edge Case, §Edge Cases, FR-019, SC-007]
- [x] CHK042 Is the time-on-a-deleted-task case covered (entry survives as history, dangling link handled gracefully, no crash/leak)? [Edge Case, §Edge Cases]
- [x] CHK043 Is the empty-window throughput case covered (well-formed zero series, not an error)? [Edge Case, Spec US3 Scenario 5, FR-023, SC-009]
- [ ] CHK044 Is a scenario/edge case defined for two TimeEntry records that overlap in wall-clock time for the same user (e.g., manual entry overlapping a focus session) — is overlap allowed, summed, or rejected? [Gap, §Edge Cases]
- [ ] CHK045 Is an edge case defined for a manual entry dated in the future or far in the past relative to server time, beyond the end<start and 24h-cap checks? [Gap, Spec FR-009]

## Non-Functional Requirements

- [x] CHK046 Are multi-tenancy isolation requirements explicit for every TimeEntry/WIP/throughput surface (Constitution II)? [NFR, Spec FR-010, FR-014, SC-006]
- [x] CHK047 Are authorization/ownership requirements explicit, naming the server as sole authority and ownership over own entries / authorized tasks (Constitution III)? [NFR, Spec FR-011]
- [x] CHK048 Are idempotency/exactly-once requirements explicit for the unsafe TimeEntry write with a client-supplied key (Constitution VI)? [NFR, Spec FR-008, SC-003]
- [x] CHK049 Are append-only/temporal requirements explicit (corrections are new ops; audit not destructively overwritten) (Constitution V)? [NFR, Spec FR-012, FR-025]
- [x] CHK050 Are API/error-discipline requirements explicit (`{ data, meta }` envelope, machine-readable codes, never a 500 for bad input) (Constitution IX)? [NFR, Spec FR-009, SC-010]
- [x] CHK051 Are clean-architecture/shared-core requirements explicit so reusable logic lives in framework-agnostic packages, not duplicated per platform (Constitution X)? [NFR, Spec FR-024]
- [ ] CHK052 Are observability requirements (structured logging with request ids, a metrics surface) stated for the new write/aggregation surfaces, given the constitution makes observability non-optional for shippable services? [Gap, Constitution §Security/Operability]
- [ ] CHK053 Are abuse-control / rate-limiting requirements stated for the TimeEntry create surface (an unsafe write that could be flooded), distinct from celebration UI coalescing? [Gap, Constitution §Security/Operability, Spec FR-008]
- [ ] CHK054 Are performance/scale requirements for throughput aggregation bounded by a stated window/cardinality limit, given counts scale with logged sessions per user/day? [Gap, Spec FR-020]

## Dependencies & Assumptions

- [x] CHK055 Is the dependency on epic 048 (forecasting consumer of the throughput shape) stated explicitly as an assumption/boundary? [Dependency, §Assumptions, Spec FR-021]
- [x] CHK056 Is the dependency on epic 056 / epic 040 for `created_by` ownership and the graph/edge write surface stated rather than silently assumed? [Dependency, §Assumptions]
- [x] CHK057 Is the auth stand-in (`x-account-id`/`x-workspace-id`/`x-role`) assumption stated with the swap-in-behind-principal expectation? [Assumption, §Assumptions]
- [x] CHK058 Are the tunable defaults (single active session, ≤60s heartbeat, 24h cap, opt-in WIP) captured as explicit, named assumptions? [Assumption, §Assumptions]
- [ ] CHK059 Is the assumption that WIP limits live in workspace/account `properties` jsonb (not a graph node) validated against any requirement for auditing or history of limit changes? [Assumption, §Assumptions, §Key Entities]
- [ ] CHK060 Is the assumption "TimeEntry data augments but does not replace the completion count in v1" reconciled with FR-020's "optionally weighted/augmented" — is the v1 augmentation behavior actually a stated requirement or only an assumption? [Ambiguity, §Assumptions, Spec FR-020]

## Ambiguities & Conflicts

- [x] CHK061 Is the FocusSession-vs-TimeEntry relationship unambiguous (FocusSession is the transient precursor that materializes into a TimeEntry, not a separate durable node)? [Clarity, §Key Entities]
- [ ] CHK062 Does any conflict exist between "celebration shown only on a server-confirmed completion" (Assumptions) and the client-side coalescing across a bulk batch where confirmations may arrive at different times? [Conflict, §Assumptions, FR-019]
- [ ] CHK063 Is the term "owner" used consistently across the spec (TimeEntry `created_by` author vs Task assignee vs WIP "owns/assigned"), or does it conflate distinct concepts that need disambiguation? [Ambiguity, Spec FR-002, FR-014, §Key Entities]
- [ ] CHK064 Is it unambiguous whether throughput counts a completed task under its assignee, its `created_by`, or the workspace only — the deleted-task edge case says "counts it under the author," which may conflict with the per-user throughput scope elsewhere? [Conflict, §Edge Cases, Spec FR-020]

## Notes

- Check items off as completed: `[x]`
- Unchecked items with [Gap]/[Ambiguity]/[Conflict] markers feed the verify pass and should be resolved (or consciously deferred) before implementation.
- Items are numbered sequentially (CHK012b inserted to preserve global ordering after a late edit) for easy reference.
</content>
</invoke>
