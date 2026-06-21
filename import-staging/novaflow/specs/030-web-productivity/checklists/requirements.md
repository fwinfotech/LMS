# Requirements Quality Checklist: Web Productivity — My Day, Focus/Pomodoro, Wrap-up Journal

**Purpose**: Unit-test the REQUIREMENTS (not the code) for feature 030-web-productivity — are they complete, clear, consistent, measurable, and do they cover all scenarios and edge cases? This is an as-built spec; a `[ ]` here flags a requirement-quality gap even though the implementation already exists.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are requirements defined for all three composed blocks (My Day, Focus, Wrap-up) and their composition into one page? [Completeness, Spec FR-001]
- [x] CHK002 Is the default-landing behavior (`/` → `/myday`, nav ordering) specified as a requirement rather than implied? [Completeness, Spec FR-002]
- [x] CHK003 Are the four My Day buckets and the assignment rule (half-open UTC-day intervals) fully enumerated in the requirements? [Completeness, Spec FR-003, FR-004]
- [x] CHK004 Are loading-state and error-state requirements stated for the data-backed surface (My Day)? [Completeness, Spec FR-006, FR-019]
- [x] CHK005 Are the Pomodoro control verbs (start/pause/resume/skip/reset) each defined as required transitions? [Completeness, Spec FR-012]
- [x] CHK006 Are the journal operations (read, write, overwrite-in-place, list dates) each captured as requirements? [Completeness, Spec FR-014, FR-015, FR-016]
- [ ] CHK007 Is the journal date format/timezone basis (`YYYY-MM-DD`, UTC) stated as a normative requirement, not only in Key Entities/Assumptions? [Gap, Spec FR-014, FR-018]
- [ ] CHK008 Are requirements defined for how the member selects or navigates to a date other than today, given the journal claims per-date independence across many dates? [Gap, Spec FR-016, US3 AS-3]
- [ ] CHK009 Is there a requirement describing what `title` (or fallback) renders when a task node lacks a `title` property? [Gap, Spec FR-007, Key Entities ViewNode]
- [ ] CHK010 Are accessibility requirements (the `aria-label`s the tasks rely on, keyboard operability of timer controls) stated in the spec rather than only surfacing in tasks.md? [Gap, Spec FR-013, FR-018]
- [x] CHK011 Is the no-blank-screen guarantee stated as a cross-cutting requirement covering every surface in the feature? [Completeness, Spec FR-019, SC-005]

## Requirement Clarity

- [x] CHK012 Is the bucketing boundary disambiguated (half-open intervals: `< start` overdue, `[start,end)` today, `>= end` upcoming) so day-boundary tasks are unambiguous? [Clarity, Spec FR-004, Edge Cases]
- [x] CHK013 Is "unparseable due date" given a defined, testable outcome (treated as No date, never dropped)? [Clarity, Spec FR-004, Edge Cases]
- [x] CHK014 Are the Pomodoro defaults quantified (25 min focus / 5 min break, `DEFAULT_POMODORO`)? [Clarity, Spec FR-009]
- [x] CHK015 Is the `remaining` invariant range stated precisely (`[0, phase-duration]`) rather than as a vague "never wrong"? [Clarity, Spec FR-010, SC-003]
- [x] CHK016 Is the clock display format pinned (`MM:SS`, zero-padded) so it is unambiguous? [Clarity, Spec FR-013]
- [ ] CHK017 Is "the current day" / "current UTC day" defined consistently and unambiguously where each block uses it (My Day vs journal date key), or could a reader infer local time anywhere? [Ambiguity, Spec FR-004, FR-018, Assumptions]
- [ ] CHK018 Is the "saved" vs "unsaved" indicator behavior precise (what counts as a change, whether whitespace-only edits flip it, what happens after Save fails)? [Ambiguity, Spec FR-018, US3 AS-1/AS-5]
- [ ] CHK019 Is the empty-section placeholder defined as a specific, testable token (em-dash) consistently across requirements? [Clarity, Spec FR-007, Edge Cases]

## Requirement Consistency

- [x] CHK020 Is the single-source-of-truth for `myDay` (shared `@novaflow/view-blocks`, mobile re-exports) stated consistently across spec, plan, and tasks? [Consistency, Spec FR-005, Assumptions]
- [x] CHK021 Do the PARTITION statements in FR-003, the Edge Cases note, and SC-001 agree (every task in exactly one of four sections, none dropped/double-counted)? [Consistency, Spec FR-003, SC-001]
- [x] CHK022 Do the focus-count rules agree across FR-011, US2 AS-3/AS-4, and SC-003 (count once on focus→break only)? [Consistency, Spec FR-011, SC-003]
- [ ] CHK023 Is the journal scope consistent — FR-014/FR-017 and Assumptions say device-local/private, but is the word "private" defined the same everywhere (no server sync vs no on-device access control)? [Ambiguity, Spec FR-014, Assumptions]
- [x] CHK024 Are the named invariants (POMODORO, JOURNAL-PER-DATE) and the PARTITION property referenced consistently in spec Assumptions, plan, and tasks? [Consistency, Spec Assumptions, Plan §Named safety invariants]

## Acceptance Criteria Quality

- [x] CHK025 Are the My Day acceptance scenarios written in testable Given/When/Then form covering each bucket and the loading/error/empty paths? [Acceptance, Spec US1 AS-1..7]
- [x] CHK026 Are the Pomodoro acceptance scenarios verifiable from observable state (phase, status, remaining, count) rather than internal implementation? [Acceptance, Spec US2 AS-1..7]
- [x] CHK027 Does each user story carry an Independent Test that can validate it in isolation? [Acceptance, Spec US1/US2/US3 Independent Test]
- [x] CHK028 Are the success criteria measurable (100%/0% rates, in-range invariant) rather than qualitative? [Acceptance, Spec SC-001..SC-005]
- [ ] CHK029 Is SC-002 ("lands on a productivity surface on every app load") measurable as written, given no metric/event is defined to observe the landing rate post-ship? [Ambiguity, Spec SC-002]

## Scenario Coverage

- [x] CHK030 Do requirements cover all four My Day buckets including the tasks-with-no-due-date case? [Coverage, Spec FR-003, US1 AS-2..5]
- [x] CHK031 Do requirements cover the full Pomodoro lifecycle (idle start, focus→break, break→focus, pause/resume, skip, reset)? [Coverage, Spec FR-012, US2 AS-1..6]
- [x] CHK032 Do requirements cover journal persistence across reload and per-date independence? [Coverage, Spec FR-015, US3 AS-2..4]
- [ ] CHK033 Is the multi-tab / concurrent-edit case for the device-local journal addressed (two tabs editing the same date key, last-write semantics)? [Gap, Spec FR-015]
- [ ] CHK034 Is timer behavior across an inactive/background tab (where `setInterval` throttles, so wall-clock drift exceeds counted ticks) specified, or is drift explicitly accepted? [Gap, Spec FR-008, FR-010]

## Edge Case Coverage

- [x] CHK035 Is the day-boundary task (midnight UTC today/tomorrow) edge case specified with a deterministic outcome? [Edge, Spec Edge Cases, FR-004]
- [x] CHK036 Is the tick-while-idle/paused no-op edge case specified so remaining cannot change? [Edge, Spec Edge Cases, FR-012]
- [x] CHK037 Is the no-`localStorage` runtime fallback (in-memory store, degrade not crash) specified? [Edge, Spec Edge Cases, FR-017]
- [ ] CHK038 Is a Skip out of the break phase specified (FR-012/US2 AS-6 only describe skip counting when leaving focus — is skip-from-break behavior defined for completeness)? [Ambiguity, Spec FR-012, US2 AS-6]
- [ ] CHK039 Is the empty/whitespace-only or very large journal note handled by a requirement (storage limits, trimming, max length)? [Gap, Spec FR-014, FR-018]

## Non-Functional Requirements

- [x] CHK040 Does the spec state the privacy/locality non-functional requirement for the journal (device-local, not synced to server)? [NFR, Spec FR-014, FR-017, Assumptions]
- [x] CHK041 Is determinism a stated requirement for the pure logic (today injected as `todayMs`, tick supplied by React) enabling reproducible tests? [NFR, Spec FR-004, FR-008, Assumptions]
- [x] CHK042 Is the shared-core/thin-shell architectural constraint (pure, dependency-free bucketer in `view-blocks`) expressed as a requirement? [NFR, Spec FR-005; Constitution X]
- [x] CHK043 Is the never-blank-screen error-discipline NFR explicitly tied to every load/error path? [NFR, Spec FR-019, SC-005; Constitution IX]
- [x] CHK044 Are tenancy and authorization correctly scoped OUT (My Day reads via the existing workspace-keyed `useNodes` query; no new protected action) and is that scoping documented? [NFR, Spec Assumptions; Constitution II/III; Plan Constitution Check]
- [ ] CHK045 Are performance expectations for My Day with a large task list stated (O(n) is noted in plan, but no member-facing budget/threshold in the spec)? [Gap, Spec FR-003; Plan Performance Goals]

## Dependencies & Assumptions

- [x] CHK046 Is the dependency on the existing `useNodes('tasks')` query stated as an assumption rather than left implicit? [Assumption, Spec FR-006, Assumptions]
- [x] CHK047 Is the dependency on the runtime's local `KeyValueStore` (shared with the offline queue) documented as an assumption? [Assumption, Spec FR-017, Assumptions]
- [x] CHK048 Are explicit out-of-scope items stated (no Pomodoro persistence, no cross-device journal sync, no server route/migration)? [Assumption, Spec Assumptions]
- [ ] CHK049 Is the assumption that web graph task nodes are "structurally assignable" to `ViewNode` validated by a stated requirement, or is structural compatibility assumed without a guard? [Assumption, Spec Key Entities ViewNode]

## Ambiguities & Conflicts

- [x] CHK050 Is the mobile re-export explicitly a no-behavior-change assumption (resolving any apparent conflict between "promote" and "keep mobile stable")? [Consistency, Spec FR-005, Assumptions]
- [ ] CHK051 Does any requirement conflict arise between "journal survives reload" (FR-015) and "Pomodoro resets on reload" (Assumptions) for a member who expects the whole My Day page to persist — is the differing persistence model called out to the member? [Ambiguity, Spec FR-015, Assumptions]
- [ ] CHK052 Is "saved" indicator timing unambiguous relative to the underlying synchronous local write (instant vs delayed), so the acceptance criterion is not interpretation-dependent? [Ambiguity, Spec FR-018, US3 AS-1]

## Notes

- Items are checked `[x]` where the as-built spec already satisfies the requirement-quality question, and left `[ ]` where the spec under-specifies something (these feed the verify pass).
- This is an as-built feature: every `[ ]` flags a SPEC quality gap, not a missing implementation. The code may already handle the case; the point is the REQUIREMENT does not pin it down.
- Highest-impact gaps: CHK008/CHK033/CHK034 (journal multi-date navigation, multi-tab, timer background drift), CHK017/CHK023 (UTC vs local and the meaning of "private"), and CHK029 (SC-002 not measurable as written).
