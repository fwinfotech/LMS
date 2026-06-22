# Requirements Quality Checklist: Web Board Editing — Inline Status Moves & Per-Column Quick-Add

**Purpose**: Unit-test the REQUIREMENTS for feature 028 (as-built) — are they complete, clear, consistent, measurable, and do they cover all scenarios and edge cases? This evaluates the spec's quality, not the code.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is a requirement defined for each task card rendering both inline move controls? [Completeness, Spec FR-001]
- [x] CHK002 Is the "exactly one adjacent status or none" safety property stated as a requirement, not only as a scenario? [Completeness, Spec FR-002]
- [x] CHK003 Are requirements defined for the disabled state of move controls at both board boundaries? [Completeness, Spec FR-004]
- [x] CHK004 Is the off-board / unknown-status case captured as a requirement (both controls disabled)? [Completeness, Spec FR-005]
- [x] CHK005 Is a requirement defined for the per-column quick-add input on declared columns? [Completeness, Spec FR-007]
- [x] CHK006 Is a requirement defined that quick-add routes through the offline-capable create path (not a raw create)? [Completeness, Spec FR-009]
- [x] CHK007 Are loading and error states required for the board (no blank-screen)? [Completeness, Spec FR-012]
- [x] CHK008 Are accessibility-label requirements defined for both move controls and the quick-add input? [Completeness, Spec FR-013]
- [ ] CHK009 Is the behavior when a move-update (PATCH) FAILS specified — does the card revert, retry, or surface an error? FR-006 only covers the success path. [Gap, Spec FR-006]
- [ ] CHK010 Is the behavior when a quick-add create succeeds online but the server rejects it (validation/authz error) specified — does the input restore the typed text or surface an error? FR-008 clears the field unconditionally on submit. [Gap, Spec FR-008]
- [ ] CHK011 Is concurrent / double-click behavior on a move control specified (rapid re-clicks before the PATCH resolves)? No requirement guards against issuing more than one move in flight. [Gap, Spec FR-006]
- [ ] CHK012 Is there a requirement on whether quick-add trims surrounding whitespace before the empty-check, so a whitespace-only title is treated as empty? FR-008 says "empty" without defining it. [Gap, Spec FR-008]

## Requirement Clarity

- [x] CHK013 Is "adjacent declared status" unambiguously defined by a single source of truth (the declared status order)? [Clarity, Spec FR-002, Key Entities]
- [x] CHK014 Is the move-target contract stated as a precise signature (`moveTarget(current, dir, statuses)` → status | null)? [Clarity, Spec FR-003]
- [x] CHK015 Is the exact write shape for a move specified (`PATCH /v1/nodes/{id}` with `{ properties: { status } }`)? [Clarity, Spec FR-006]
- [x] CHK016 Is the exact create shape for a quick-add specified (`type: 'Task'`, `properties: { title, status }`)? [Clarity, Spec FR-007, US2 Independent Test]
- [x] CHK017 Are the four declared statuses and their order explicitly enumerated? [Clarity, Spec Assumptions, Key Entities]
- [ ] CHK018 Is "the previous declared status" / "next declared status" wording in the acceptance scenarios consistent with the `dir: -1 | 1` direction encoding, so reviewers cannot misread which control maps to which direction? [Ambiguity, Spec US1 Acceptance #1–#2]
- [ ] CHK019 Is the accessible-label format fully specified for an off-board card (the quick-add label uses `<status>` — is that the raw key like `__unassigned__` or a human label)? FR-013 gives no rule for non-declared column labels. [Ambiguity, Spec FR-013]

## Requirement Consistency

- [x] CHK020 Do the FRs and the Edge Cases agree that an off-board card disables BOTH controls? [Consistency, Spec FR-005, Edge Cases]
- [x] CHK021 Do FR-010 (quick-add only on declared columns) and FR-011 (render every declared column when empty) agree with the Edge Cases for empty boards and unassigned columns? [Consistency, Spec FR-010, FR-011]
- [x] CHK022 Is the offline-exactly-once claim consistent between the create FR, the success criterion, and the assumptions? [Consistency, Spec FR-009, SC-005, Assumptions]
- [ ] CHK023 Is the deliberate asymmetry — moves use a direct PATCH (NOT offline-queued) while creates use the offline queue — stated as an explicit, non-conflicting requirement rather than left only in Assumptions? A reader of FR-006 vs FR-009 could expect both to be offline-capable. [Consistency, Spec FR-006, FR-009, Assumptions]

## Acceptance Criteria Quality

- [x] CHK024 Does each US1 acceptance scenario assert a single, observable outcome (one PATCH, correct status, no other write)? [Acceptance Criteria, Spec US1 Acceptance #1–#5]
- [x] CHK025 Does each US2 acceptance scenario assert an observable outcome (one POST with the column status, field cleared, empty rejected, offline replay)? [Acceptance Criteria, Spec US2 Acceptance #1–#4]
- [x] CHK026 Is each user story given an Independent Test that can be executed without the other story? [Acceptance Criteria, Spec US1/US2 Independent Test]
- [ ] CHK027 Does an acceptance scenario assert the "no other write is issued" property for quick-add (US2), mirroring the explicit "no other write" assertion present for moves (US1 #1)? [Gap, Spec US2 Acceptance]

## Scenario Coverage

- [x] CHK028 Are both primary flows (move a card, quick-add a card) covered by their own prioritized user story? [Coverage, Spec US1, US2]
- [x] CHK029 Is the empty-board flow covered as a first-class scenario (columns + quick-adds usable from zero)? [Coverage, Spec FR-011, SC-004, Edge Cases]
- [x] CHK030 Is the offline-then-reconnect flow for quick-add covered with an acceptance scenario? [Coverage, Spec US2 Acceptance #4, SC-005]
- [ ] CHK031 Is the behavior of an offline MOVE covered anywhere (the spec scopes offline only to creates) — i.e. is it explicit what happens to a status move attempted while offline? [Gap, Spec Assumptions]

## Edge Case Coverage

- [x] CHK032 Is the boundary-column edge case (leftmost ▶-only, rightmost ◀-only) explicitly enumerated? [Edge Case, Spec Edge Cases, FR-004]
- [x] CHK033 Is the off-board / unassigned-column edge case enumerated (not movable, no quick-add)? [Edge Case, Spec Edge Cases, FR-005, FR-010]
- [x] CHK034 Is the blank quick-add submit edge case enumerated as a no-op? [Edge Case, Spec Edge Cases, FR-008]
- [ ] CHK035 Is there a requirement bounding quick-add title length or rejecting overly long / control-character titles before dispatch? Only the empty case is specified. [Gap, Spec FR-008]
- [ ] CHK036 Is the case of a task whose `status` property is missing/undefined (vs a present-but-unknown value) covered, given Key Entities assumes `properties.status` is always one of the declared statuses? [Gap, Spec Key Entities, FR-005]

## Non-Functional Requirements

- [x] CHK037 Is the named safety invariant (BOARD-MOVE) and its guard articulated as required by the constitution's invariant-first rule? [NFR, Spec Assumptions, Constitution I]
- [x] CHK038 Is the no-blank-screen / error-banner discipline captured as a requirement (Constitution IX)? [NFR, Spec FR-012, Constitution IX]
- [x] CHK039 Is workspace-tenancy isolation addressed for the board's reads/writes (or justified as inherited from reused workspace-scoped hooks)? [NFR, Spec Assumptions, Constitution II]
- [x] CHK040 Is the clean-architecture requirement met by mandating the move logic live in a pure framework-agnostic function (Constitution X)? [NFR, Spec FR-003, Constitution X]
- [ ] CHK041 Is authorization specified — what role may move or create a task from the board, and what the UI does when the member lacks permission (server-authoritative per Constitution III)? The spec treats the member as always authorized. [Gap, Constitution III]

## Dependencies & Assumptions

- [x] CHK042 Is the dependency on the offline-capable SyncEngine (027) for quick-add stated as an assumption/dependency? [Assumption, Spec Assumptions, FR-009]
- [x] CHK043 Is the reuse of `buildKanban` (022) and the existing node hooks (021/023/027) declared so no new route/method/migration is implied? [Assumption, Spec Assumptions]
- [x] CHK044 Are the explicit out-of-scope items (drag-and-drop, configurable status set, richer task fields, mobile, offline moves) recorded as assumptions? [Assumption, Spec Assumptions]
- [ ] CHK045 Is the assumption that `TASK_STATUSES` is shared/identical between `buildKanban` columns and the board's move/quick-add logic stated as a dependency whose drift would break the feature? [Assumption, Spec Assumptions, Key Entities]

## Ambiguities & Conflicts

- [x] CHK046 Is the success criterion SC-002 (100% of moves resolve to exactly one column, 0% off the ends) stated as a measurable, falsifiable target? [Measurability, Spec SC-002]
- [ ] CHK047 Is SC-001's "in one click" measurable given a move is a single button activation but the resulting server effect is async — does "change a task's status" mean dispatched or confirmed by the server? [Ambiguity, Spec SC-001]
- [ ] CHK048 Are the success criteria for quick-add (SC-003, SC-005) free of implementation leakage that would make them untestable as outcomes (they reference the engine/feature 027 rather than an observable result)? [Ambiguity, Spec SC-003, SC-005]

## Notes

- Check items off as completed: `[x]`
- `[x]` = the as-built spec already satisfies the quality question. `[ ]` = a genuine gap/ambiguity the spec under-specifies (feeds the verify pass); the code may exist regardless.
- Items are numbered sequentially (CHK###) for easy reference.
