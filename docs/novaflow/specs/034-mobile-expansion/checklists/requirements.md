# Requirements Quality Checklist: Mobile Expansion — Optimistic Offline Rendering & Multi-Screen Shell

**Purpose**: Unit-test the REQUIREMENTS for feature 034-mobile-expansion — verify they are complete, clear, consistent, measurable, and cover the relevant scenarios and edge cases before (and now: as-built, after) implementation. This audits the spec, not the code.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is a requirement defined for exposing the queued (not-yet-synced) mutations through the api-client so optimistic state can be rendered? [Completeness, Spec FR-001]
- [x] CHK002 Are requirements defined for the full create→sync lifecycle of an optimistic task (render pending, then collapse to one confirmed card)? [Completeness, Spec FR-006, FR-008]
- [x] CHK003 Is the filtering scope of the optimistic selector (Task `createNode` only; exclude `createEdge` and non-Task creates) specified as a requirement? [Completeness, Spec FR-003]
- [x] CHK004 Is the fallback behavior for a queued create lacking an explicit `id` specified? [Completeness, Spec FR-004]
- [x] CHK005 Is the offline-read failure behavior (keep last server snapshot, still render pending) specified as a requirement rather than only in Edge Cases? [Completeness, Spec FR-017]
- [x] CHK006 Are requirements defined for the three-screen shell (My Day, Board, Capture) and tab navigation? [Completeness, Spec FR-011, FR-012, FR-013, FR-014]
- [x] CHK007 Is the empty-state behavior (no server tasks, no pending) covered by a requirement or acceptance scenario? [Completeness, Spec §Edge Cases, US2 AS for empty sections]
- [ ] CHK008 Are requirements defined for how a queued mutation's render is removed/refreshed after the server confirms it on the device (the subscribe→refresh→re-read loop) beyond the header re-render in FR-016? [Gap, Spec FR-015, FR-016]
- [ ] CHK009 Is the behavior for a `commitOp` (doc edit) mutation present in the queue specified, or only `createNode`/`createEdge`? The selector filters Task creates, but the spec does not state what happens to queued `commitOp` entries in the rendered list. [Gap, Spec FR-003, §Assumptions]
- [ ] CHK010 Are requirements defined for failure of the capture write itself (e.g. `SyncEngine.createTask` throws) — does the input still clear, is an error surfaced? [Gap, Spec FR-014]

## Requirement Clarity

- [x] CHK011 Is "client-minted id" defined consistently as both the node id and the offline-queue Idempotency-Key? [Clarity, Spec FR-006, §Assumptions]
- [x] CHK012 Is "server wins" precisely scoped as a whole-record win by id (not a field-level merge)? [Clarity, Spec FR-006, §Assumptions]
- [x] CHK013 Is the meaning of the `pending` flag (true=unsynced, false=server-confirmed) unambiguous across FRs and entities? [Clarity, Spec FR-006, FR-007, FR-010]
- [x] CHK014 Is the stable ordering rule ("server tasks first, optimistic appended after") stated precisely enough to be testable? [Clarity, Spec FR-007]
- [ ] CHK015 Is "renders immediately / instantly" quantified with a measurable bound (e.g. within one render frame / before any network call), or left as a qualitative term? [Ambiguity, Spec SC-001, FR-008]
- [ ] CHK016 Is the "pending marker" specified concretely enough (what it is, where it appears) to be acceptance-tested, or only described as "a marker"? [Ambiguity, Spec FR-015, US2 AS5]
- [ ] CHK017 Is the Capture task's default due value ("due now") defined precisely (exact timestamp semantics, timezone) for deterministic My Day bucketing? [Ambiguity, Spec FR-014, FR-012]
- [x] CHK018 Are the four My Day buckets (Overdue / Today / Upcoming / No date) and the four Board statuses (`open`, `in_progress`, `blocked`, `done`) enumerated explicitly? [Clarity, Spec FR-012, FR-013]

## Requirement Consistency

- [x] CHK019 Do the FRs, Acceptance Scenarios, and Success Criteria agree that a confirmed task shows EXACTLY ONCE (not duplicated as pending+confirmed)? [Consistency, Spec FR-006, US1 AS2, SC-002]
- [x] CHK020 Is the "Task-only" optimistic scope stated consistently in FR-003, the Edge Cases, the Assumptions, and SC-003? [Consistency, Spec FR-003, SC-003, §Assumptions]
- [x] CHK021 Is the id-fallback-to-queue-key rule consistent between FR-004 and the Edge Cases entry? [Consistency, Spec FR-004, §Edge Cases]
- [x] CHK022 Is the offline-no-blank-screen guarantee consistent across FR-017, SC-006, and the Edge Cases "Offline refresh" entry? [Consistency, Spec FR-017, SC-006]
- [x] CHK023 Does the spec consistently classify the `native/` shell as carrying "no new logic / presentation only" wherever it appears? [Consistency, Spec FR-018, SC-005, US2 rationale]
- [ ] CHK024 SC-005 claims the merge code runs "green on every gate," yet FR-018 excludes the shell from the gate — is it clear which artifact each gate claim refers to so the two do not appear contradictory? [Ambiguity, Spec SC-005, FR-018]

## Acceptance Criteria Quality

- [x] CHK025 Are the US1 acceptance scenarios written in measurable Given/When/Then form with concrete ids (`k1`, `s1`)? [Acceptance Criteria, Spec US1 AS1-AS5]
- [x] CHK026 Is the OPTIMISTIC-DEDUP invariant tied to a specific, countable proof (5 named assertions) rather than a vague "is tested"? [Acceptance Criteria, Spec SC-002, §Assumptions]
- [x] CHK027 Are Success Criteria expressed as measurable outcomes (100% / 0% / "three screens up from one") rather than implementation steps? [Acceptance Criteria, Spec SC-001..SC-006]
- [ ] CHK028 Does any Success Criterion or acceptance scenario reference internal symbols (`mergeTasks`, `optimisticTasks`, `App.tsx`) in a way that ties the requirement to implementation rather than observable behavior? [Ambiguity, Spec SC-005, US1 Independent Test]
- [ ] CHK029 Is there a measurable acceptance criterion for the header pending-count behavior ("N pending" amber / "synced" green), or is it only an FR/scenario without a success metric? [Gap, Spec FR-016, US2 AS6]

## Scenario Coverage

- [x] CHK030 Is the primary happy path (offline create renders pending, then confirms to one card) covered by acceptance scenarios? [Coverage, Spec US1 AS1, AS2]
- [x] CHK031 Is the mixed state (a server task plus an unconfirmed queued task) covered, including ordering? [Coverage, Spec US1 AS3, FR-007]
- [x] CHK032 Is the cross-screen flow (capture → appears on My Day/Board pending → confirms) covered? [Coverage, Spec US2 AS4, AS5]
- [ ] CHK033 Is the workspace/auth context of the rendered tasks scoped in any scenario, or is multi-tenant isolation simply assumed out of scope for the device read? [Assumption, Spec §Assumptions (dev MemoryAuthProvider), Constitution II]

## Edge Case Coverage

- [x] CHK034 Is the dropped-ack replay case (queued create applied server-side but ack lost) covered so it dedupes to one card and never resurrects as a second pending card? [Edge Case, Spec §Edge Cases, FR-006]
- [x] CHK035 Is the "server and queue disagree on content for the same id" case covered with a defined resolution (server copy shown, queued dropped)? [Edge Case, Spec §Edge Cases, FR-006]
- [x] CHK036 Are non-Task / edge mutations in the queue covered as an edge case (filtered out, not rendered)? [Edge Case, Spec §Edge Cases, FR-003]
- [ ] CHK037 Is the case of duplicate queued creates sharing the same client-minted id (two pending entries, same key) covered — does the merge still render exactly one card? [Gap, Spec FR-005, §Edge Cases]
- [ ] CHK038 Is the case of a malformed queued mutation (missing `spec.input` or wrong shape) covered, so the selector does not throw on a single bad entry? [Gap, Spec FR-002, FR-003]

## Non-Functional Requirements

- [x] CHK039 Is a named safety invariant (OPTIMISTIC-DEDUP) stated as the guard for the graph-touching behavior, per Constitution Principle I? [NFR, Spec §Assumptions, Constitution I]
- [x] CHK040 Is the exactly-once render guarantee explicitly connected to the offline queue's idempotency-keyed exactly-once write replay (Constitution VI)? [NFR, Spec FR-006, §Assumptions, Constitution VI]
- [x] CHK041 Is the architecture constraint (optimistic logic in framework-agnostic core, no React/RN dependency, exported for reuse) stated as a requirement, per Constitution Principle X? [NFR, Spec FR-009, SC-005, Constitution X]
- [x] CHK042 Is the "never blank-screen on error" UI discipline (Constitution IX) captured as a requirement for the offline read path? [NFR, Spec FR-017, SC-006, Constitution IX]
- [ ] CHK043 Are tenancy-isolation expectations for the device task read stated (or explicitly deferred) given the dev `MemoryAuthProvider` stand-in, per Constitution II? [Assumption, Spec §Assumptions, Constitution II]
- [ ] CHK044 Are observability requirements (structured logging / metrics for the queue-read and offline-refresh paths) addressed or explicitly scoped out, per the Constitution's operability requirements? [Gap, Constitution §Security/Operability]
- [ ] CHK045 Is a performance requirement for the merge stated as a requirement (not only in plan.md's O(n+m) note), e.g. a bound on render latency for a realistic queue size? [Gap, Spec SC-001, Plan §Performance]

## Dependencies & Assumptions

- [x] CHK046 Is the dependency on the already-shipped 029-mobile-foundation core (SyncEngine, AsyncStorage, myDay) explicitly stated as an assumption/precondition? [Dependency, Spec §Assumptions]
- [x] CHK047 Is the out-of-scope boundary (optimistic rendering of queued edges, non-Task nodes, `commitOp` doc edits) explicitly recorded? [Assumption, Spec §Assumptions]
- [x] CHK048 Is the `native/` shell's exclusion from the static CI gate documented with its justification (no native toolchain in CI)? [Assumption, Spec FR-018, §Assumptions]
- [x] CHK049 Is the dev-only auth/endpoint wiring (`MemoryAuthProvider`, `http://localhost:3100`) flagged as out of scope so it is not mistaken for a shippable requirement? [Assumption, Spec §Assumptions]
- [ ] CHK050 Does the spec state the assumed shape/contract of `client.query('tasks')` (returned `ViewNode` fields the merge relies on) that the merge depends upon? [Gap, Spec FR-005, Key Entities ViewNode]

## Ambiguities & Conflicts

- [x] CHK051 Is the conflict-resolution rule unambiguous (whole-record server-win by id, queued copy dropped, NOT a field-level CRDT merge)? [Clarity, Spec FR-006, §Assumptions, Constitution IV]
- [ ] CHK052 Is it unambiguous whether the merge re-reads the queue/server on every relevant change vs only on explicit refresh — i.e. is the reactivity contract a requirement or left to the shell? [Ambiguity, Spec FR-016, FR-015]
- [ ] CHK053 Does the spec resolve the apparent tension between "the shell carries no new logic" and the shell-only behaviors (tab switching, swallow-on-offline, header badge) that exist nowhere in the gated core? [Ambiguity, Spec FR-016, FR-017, SC-005]
