# Requirements Quality Checklist: View Blocks — Pure Kanban / Table / Timeline / Calendar View-Models + Inter-Block Selection

**Purpose**: Unit-test the *requirements* for feature 022-view-blocks — are they complete, clear, consistent, measurable, and do they cover every scenario and edge case? This audits the spec text (supported by plan.md/tasks.md), NOT the shipped code. An unchecked box marks a place where the spec under-specifies something even though the package is already built.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is a requirement defined for the framework-agnostic, dependency-free, DOM-free boundary of the package? [Completeness, Spec FR-001]
- [x] CHK002 Is the minimal input contract (`ViewNode = { id, type, properties }`) specified as a requirement, including its structural compatibility with `GraphNode`? [Completeness, Spec FR-002]
- [x] CHK003 Are requirements defined for all four builders (Kanban, Table, Timeline, Calendar) rather than only the headline cases? [Completeness, Spec FR-003..FR-009]
- [x] CHK004 Is the immutable `SelectionModel` and its full operation set (`with`/`without`/`toggle`/`withMany`/`cleared`/`prune`) specified? [Completeness, Spec FR-011..FR-013]
- [x] CHK005 Is the packaging/export requirement (ESM, `.d.ts`, barrel re-exports) captured as a functional requirement? [Completeness, Spec FR-014]
- [ ] CHK006 Is the behavior of `readComparable` (used for sorting) specified as a requirement, or does it appear only in tasks.md (T002) without a corresponding FR or success criterion? [Gap, Spec FR-006]
- [ ] CHK007 Is the `KanbanColumn.label` derivation for *discovered* (unknown-value) columns specified — what string the appended column's label takes — given only the `Unassigned` label is stated as overridable? [Gap, Spec FR-003]
- [ ] CHK008 Are requirements stated for how a node with BOTH a start and end date but no `unscheduled`/marker condition is rendered when `startField` is absent vs present (the "zero-length marker" rule's trigger conditions)? [Completeness, Spec FR-007]
- [ ] CHK009 Is there a requirement for `SelectionModel`'s read surface (`has`, `size`, `ids`) — these appear in tasks.md (T013) but no FR or SC defines them? [Gap, Spec §Key Entities]
- [x] CHK010 Are empty-input requirements defined for every transform (zero nodes still produces valid view-models)? [Completeness, Spec §Edge Cases]

## Requirement Clarity

- [x] CHK011 Is the PARTITION property defined precisely enough to test ("union of every bucket equals the input set, once each")? [Clarity, Spec FR-004/FR-008/FR-009, SC-001]
- [x] CHK012 Is the BOUNDS property quantified with measurable bounds (`offset ∈ [0,1]`, `offset + length ≤ 1`)? [Clarity, Spec FR-007, SC-002]
- [x] CHK013 Is "stable and total" sorting defined with concrete tie-break and ordering rules (equal keys keep input order; `undefined` last regardless of direction)? [Clarity, Spec FR-006, SC-004]
- [x] CHK014 Is the date-acceptance contract explicit about accepted formats (ISO string, epoch-ms) and the non-NaN fallback (`undefined`)? [Clarity, Spec FR-010]
- [ ] CHK015 Is "first-seen append order" for unknown Kanban columns clear about WHAT defines first-seen (input array order vs grouped iteration order), so two callers get a deterministic, repeatable ordering? [Ambiguity, Spec §Assumptions]
- [ ] CHK016 Is the `CalendarDay.date` format `'YYYY-MM-DD'` specified to be the UTC date string, and is zero-padding for single-digit months/days stated? [Clarity, Spec FR-009]
- [ ] CHK017 Is "display string" for table cells defined unambiguously — how `null`, `undefined`, boolean, and object property values are coerced to a string? [Ambiguity, Spec FR-005]
- [x] CHK018 Is the referential no-op rule stated precisely (same *instance* returned when membership would not change)? [Clarity, Spec FR-012]

## Requirement Consistency

- [x] CHK019 Are the bucket names consistent between scenarios, FRs, and edge cases (`Unassigned`/`UNASSIGNED`, `unscheduled`, `outside`, `undated`)? [Consistency, Spec FR-003/FR-008/FR-009]
- [ ] CHK020 Is the Kanban trailing-column terminology consistent — the spec uses both the `Unassigned` *label* and the `UNASSIGNED` *sentinel/key*; is the distinction between display label and column key stated so they are not conflated? [Consistency, Spec FR-003 vs §Key Entities]
- [x] CHK021 Is `SortSpec` named/shaped consistently across the scenario (`{ field, dir }`) and Key Entities (`{ field, dir: 'asc'|'desc' }`)? [Consistency, Spec US1 Scenario 2 vs §Key Entities]
- [x] CHK022 Do the success criteria (SC-001..SC-006) each map to at least one functional requirement without contradiction? [Consistency, Spec §Success Criteria]
- [ ] CHK023 Is the scope of PARTITION consistent — SC-001 names "Kanban, Calendar, and Timeline" but Table also claims a permutation guarantee (FR-006); is Table's exclusion from the named PARTITION invariant intentional and stated? [Consistency, Spec SC-001 vs FR-006]

## Acceptance Criteria Quality

- [x] CHK024 Does each user story have Given/When/Then acceptance scenarios with concrete inputs and observable outcomes? [Acceptance Criteria, Spec US1/US2 Acceptance Scenarios]
- [x] CHK025 Are the success criteria measurable and technology-agnostic (counts, percentages, invariants) rather than implementation assertions? [Acceptance Criteria, Spec SC-001..SC-006]
- [ ] CHK026 Is SC-006 ("imports zero runtime dependencies") expressed as a requirement on the spec rather than as a verification recipe pointing at `package.json` internals? [Acceptance Criteria, Spec SC-006]
- [x] CHK027 Does each acceptance scenario tie back to a functional requirement (traceable to FR-003..FR-013)? [Acceptance Criteria, Spec US1/US2]
- [ ] CHK028 Is there an acceptance criterion for the `withMany` operation, which is required (FR-011, tasks T013/T015) but absent from the US2 acceptance scenarios? [Gap, Spec US2 Acceptance Scenarios]

## Scenario Coverage

- [x] CHK029 Is the "every node appears exactly once" trust property covered by an independent test description for US1? [Scenario Coverage, Spec US1 Independent Test]
- [x] CHK030 Is the immutability / no-op / prune behavior covered by an independent test description for US2? [Scenario Coverage, Spec US2 Independent Test]
- [ ] CHK031 Is the cross-block highlight outcome (select a card → same node highlighted as row and bar) covered by any acceptance criterion, or only stated as motivation while the spec assumes the wiring lives in a later feature? [Scenario Coverage, Spec US2 narrative vs §Assumptions]

## Edge Case Coverage

- [x] CHK032 Is the zero/negative timeline span case specified (no divide-by-zero; `offset=0,length=0`)? [Edge Case, Spec FR-007, §Edge Cases]
- [x] CHK033 Is the reversed start/end normalization (`lo=min`, `hi=max`) specified so a bar never has negative length? [Edge Case, Spec §Edge Cases]
- [x] CHK034 Is leap-year February (29 vs 28) and timezone stability (UTC) covered as an edge case requirement? [Edge Case, Spec FR-009, SC-003, §Edge Cases]
- [x] CHK035 Is the unknown-group-value case (status outside declared columns) covered? [Edge Case, Spec §Edge Cases, FR-003]
- [x] CHK036 Is the unparseable / non-string / non-number date case covered (`readDate` → `undefined`, bucketed not mispositioned)? [Edge Case, Spec FR-010, §Edge Cases]
- [ ] CHK037 Is the case of duplicate node `id`s in the input array specified — does PARTITION count by id or by node, and what happens if two nodes share an id? [Gap, Spec FR-004]
- [ ] CHK038 Is the behavior for a node whose `properties` value at `groupBy`/`dateField` is an empty string vs missing vs `null` distinguished (all → Unassigned/undated, or different)? [Ambiguity, Spec FR-003/FR-010]

## Non-Functional Requirements

- [x] CHK039 Is the purity / no-DOM / no-I/O / no-network non-functional constraint stated as a requirement? [Non-Functional, Spec FR-001, §Assumptions]
- [x] CHK040 Is determinism stated as a requirement (UTC date math so results do not vary by host timezone)? [Non-Functional, Spec FR-009, SC-003, §Assumptions]
- [ ] CHK041 Is a performance/complexity expectation captured in the spec (e.g. O(n) bucketing, O(n log n) sort), or does it live only in plan.md with no spec-level success criterion? [Gap, Spec §Success Criteria]
- [x] CHK042 Is the multi-tenancy / authorization boundary explicitly delegated out of scope (caller passes workspace-scoped nodes; no `workspace_id`/RBAC here) per Constitution II/III? [Non-Functional, Spec §Assumptions]
- [x] CHK043 Is the named safety-invariant requirement (PARTITION + BOUNDS) recorded, satisfying Constitution Principle I "every feature proves at least one safety property"? [Non-Functional, Spec §Assumptions, SC-001/SC-002]

## Dependencies & Assumptions

- [x] CHK044 Is the assumption that callers supply already-workspace-scoped node arrays documented? [Assumption, Spec §Assumptions]
- [x] CHK045 Is the assumption that the Kanban status/edge-type vocabulary is owned by the caller, not this package, documented? [Assumption, Spec §Assumptions]
- [x] CHK046 Is the downstream-consumer dependency (web 023, mobile 029 consume these transforms) stated so the reuse contract is clear? [Dependency, Spec FR-001, §User Story 1 Why this priority]
- [x] CHK047 Is the scope boundary that `SelectionModel` ships without any view importing it (wiring deferred to a later feature) stated to avoid an implied-but-unbuilt expectation? [Assumption, Spec §Assumptions]

## Ambiguities & Conflicts

- [ ] CHK048 Does the spec resolve whether `readString` empty-string handling matches `readDate`/group handling, or is "missing/null → undefined" silent on empty strings — a latent ambiguity that affects which bucket a node lands in? [Ambiguity, Spec FR-005/FR-010]
- [ ] CHK049 Is there a conflict between FR-006's claim that the Table row set is "a permutation of the input" and SC-001 scoping the no-loss guarantee to only Kanban/Calendar/Timeline — should the Table guarantee be promoted to a measurable success criterion? [Conflict, Spec FR-006 vs SC-001]
- [ ] CHK050 Is the `ColumnDef` shape unambiguous across the spec — Key Entities uses `{ key, header, field? }` while FR-005 references a column's `field` "defaulting to its `key`"; is `header` vs `label` and the `field→key` default stated consistently? [Ambiguity, Spec FR-005 vs §Key Entities]

## Notes

- Check items off as completed: `[x]`
- `[x]` = the spec already satisfies this requirement-quality question; `[ ]` = a genuine gap, ambiguity, or conflict in the requirements to feed the verify pass.
- This is an as-built spec; an unchecked box does NOT mean the code is wrong — it means the requirement text under-specifies the behavior the code happens to implement.
- Highest-impact gaps to triage first: CHK006 (`readComparable` unspecified), CHK037 (duplicate-id semantics for PARTITION), CHK049/CHK023 (Table permutation guarantee not promoted to a success criterion), CHK015 (unknown-column ordering determinism).
