# Requirements Quality Checklist: Rich-Text Collaborative Editor & Document Time-Travel

**Purpose**: Unit-test the requirements themselves — verify the spec is complete, clear, consistent, measurable, and covers all scenarios/edge cases before implementation begins. This is a PLANNED feature; emphasis is on completeness/clarity/measurability so the spec is implementation-ready.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: Items marked `[x]` are already satisfied by the spec as written. Items left `[ ]` surface a genuine gap, ambiguity, or conflict for the verify pass.

## Requirement Completeness

- [x] CHK001 Are requirements defined for every supported block format the editor must produce? [Completeness, Spec FR-002]
- [x] CHK002 Are requirements defined for every supported inline format, including the URL on a hyperlink? [Completeness, Spec FR-003]
- [x] CHK003 Are requirements stated for how formatting is invoked (toolbar AND keyboard shortcuts)? [Completeness, Spec FR-004]
- [x] CHK004 Is the empty/never-edited document behavior specified for both editor and time-travel surfaces? [Completeness, Spec FR-008, §Edge Cases]
- [x] CHK005 Is there a requirement covering read-only preview sourced from the historical-content endpoint? [Completeness, Spec FR-014]
- [x] CHK006 Are requirements defined for restore behavior (new op, equality to selected version, history intact)? [Completeness, Spec FR-018]
- [x] CHK007 Are error-handling requirements defined for invalid/out-of-range version requests? [Completeness, Spec FR-020, §Edge Cases]
- [ ] CHK008 Are concurrency tie-break / determinism requirements for restore-vs-live-edit captured as a numbered requirement, or only described in the edge-case prose? [Gap, §Edge Cases "Concurrent restore vs live edit"]
- [ ] CHK009 Is the very-large-document graceful-degradation behavior expressed as a testable requirement (it appears only in §Edge Cases and SC-007 covers latency, not freeze-avoidance)? [Gap, §Edge Cases "Very large document"]
- [ ] CHK010 Are requirements defined for which fields a history entry MUST expose beyond "version/seq, lamport, originating client, timestamp" (e.g. ordering, total count)? [Completeness, Spec FR-013]
- [ ] CHK011 Is a requirement stated for what the diff renders when one side has zero ops or a malformed version (only the equal-vs-different cases are covered)? [Gap, Spec FR-017, §AC US4]

## Requirement Clarity

- [x] CHK012 Is "rendered content as of that version" defined precisely enough to test (same renderer as live editor)? [Clarity, Spec FR-014, FR-016]
- [x] CHK013 Is "non-destructive restore" unambiguous (a new op, prior history reversible)? [Clarity, Spec FR-018]
- [ ] CHK014 Is "typical document (a few pages)" quantified with measurable bounds (node/character count) so the <1s budget is testable? [Ambiguity, Spec SC-007]
- [ ] CHK015 Is "very large document" / "far larger than a typical note" quantified rather than left relative? [Ambiguity, §Edge Cases "Very large document"]
- [ ] CHK016 Is "near-real-time convergence" given a concrete bound (e.g. converges within the ~1.5s poll cadence) in the spec, or is the cadence only in plan.md? [Ambiguity, Spec FR-009, §Assumptions]
- [ ] CHK017 Are the "common keyboard shortcuts" enumerated, or left to interpretation? [Ambiguity, Spec FR-004]
- [x] CHK018 Is "read-only preview" defined by observable effects (zero ops, zero history entries, live doc unchanged) rather than intent? [Clarity, Spec FR-015, SC-005]
- [ ] CHK019 Is "nearest supported formatting" for coerced paste defined deterministically (what maps to what), or open to implementer choice? [Ambiguity, Spec FR-007, §AC US1.4]
- [ ] CHK020 Is "readable added/removed difference" defined precisely enough to test granularity (block-level vs inline-level diff)? [Ambiguity, Spec FR-017]

## Requirement Consistency

- [x] CHK021 Is the "no scalar back-channel / clients never invent ops" rule stated consistently across editor and collaboration requirements? [Consistency, Spec FR-005, FR-012]
- [x] CHK022 Do the preview read-only requirement and its success criterion agree on the zero-op / zero-history-entry guarantee? [Consistency, Spec FR-015, SC-005]
- [x] CHK023 Do restore requirements and the temporal-invariant success criterion agree on non-destructiveness? [Consistency, Spec FR-018, SC-006]
- [x] CHK024 Are workspace-isolation requirements consistent across load, op, history, preview, diff, and restore paths? [Consistency, Spec FR-021, SC-009]
- [ ] CHK025 Is FR-017 ("Users MUST be able to compare...") consistent with the §Assumptions statement that diff is a P3 enhancement that "may ship after" — does a MUST on a deferrable item create a conflict? [Conflict, Spec FR-017, §Assumptions "Diff is a P3 enhancement"]
- [ ] CHK026 Does the spec consistently define whether mobile is in scope — FR-001..FR-023 read platform-agnostic but §Assumptions excludes mobile for v1? [Conflict, Spec §Assumptions "Shared renderer in shared package"]

## Acceptance Criteria Quality

- [x] CHK027 Are acceptance scenarios written in testable Given/When/Then form for each user story? [Acceptance Criteria, Spec §AC US1–US4]
- [x] CHK028 Does each P1 user story carry an Independent Test that exercises persisted state (not local component state)? [Acceptance Criteria, Spec §US1, §US2 Independent Test]
- [ ] CHK029 Do acceptance scenarios specify an oracle for "byte-identical" / "identical structure" (what comparison proves equality)? [Acceptance Criteria, Spec §AC US3.1, US3.3]
- [ ] CHK030 Is there an acceptance scenario for the permission boundary (read-only user previews but cannot restore), or is it only in §Edge Cases / FR-019? [Gap, Spec FR-019, §Edge Cases "Permission boundary on restore"]

## Scenario Coverage

- [x] CHK031 Is the primary read-write authoring flow covered by requirements and scenarios? [Coverage, Spec §US1, FR-001–FR-006]
- [x] CHK032 Is the preview-then-restore flow covered end to end (select, preview, confirm, restore)? [Coverage, Spec §US2, FR-014, FR-018]
- [x] CHK033 Is concurrent editing with convergence covered, including remote-op-merge-without-clobber and offline replay? [Coverage, Spec §US3, FR-009–FR-011]
- [x] CHK034 Is selecting the current/latest version (preview equals live editor) covered? [Coverage, Spec §AC US2.5]

## Edge Case Coverage

- [x] CHK035 Are unknown/malformed document id outcomes specified (typed error banner, never blank/500)? [Edge Case, §Edge Cases "Unknown / malformed document id", Spec FR-023]
- [x] CHK036 Is unsupported pasted content (sanitization, no script, no remote-content injection) covered? [Edge Case, §Edge Cases "Unsupported pasted content", Spec FR-007]
- [x] CHK037 Is preview-never-mutates restated as an edge case with an observable zero-op guarantee? [Edge Case, §Edge Cases "Preview never mutates", Spec SC-005]
- [ ] CHK038 Is the empty-string / whitespace-only document distinguished from the no-ops empty document (both yield an "empty canvas" but may differ in history)? [Gap, §Edge Cases "Empty / never-edited document"]
- [ ] CHK039 Is link-URL validation specified at the requirement level (e.g. scheme allow-list), since §Edge Cases only addresses pasted content, not directly-entered link URLs? [Gap, Spec FR-003, FR-007]

## Non-Functional Requirements

- [x] CHK040 Is a measurable preview-render latency budget defined? [NFR, Spec SC-007]
- [x] CHK041 Is workspace isolation expressed as a measurable, 100%-of-attempts requirement across all feature paths? [NFR/Tenancy, Spec FR-021, SC-009]
- [x] CHK042 Is server-as-sole-authority for read/restore authorization stated (client role drives UI affordance only)? [NFR/Authz, Spec FR-019, FR-022]
- [x] CHK043 Is the append-only / restore-as-new-op temporal guarantee captured as a non-functional invariant? [NFR/Append-only, Spec FR-018, SC-006]
- [x] CHK044 Is the `{ data, meta }` envelope + machine-readable error code + no-blank-screen discipline required for this feature's endpoints? [NFR/Error discipline, Spec FR-023]
- [x] CHK045 Is the exactly-once / no-duplicate-no-loss guarantee for offline edits stated? [NFR/Idempotency, Spec FR-011]
- [ ] CHK046 Are observability requirements (structured logging with request ids, metrics surface) stated for the new/hardened endpoints, per the constitution? [Gap, Constitution §Observability]
- [ ] CHK047 Is a sanitization/security acceptance threshold defined (e.g. a named XSS/script-injection test corpus the paste pipeline must pass) rather than a prose "never persist executable markup"? [Gap, Spec FR-007]

## Dependencies & Assumptions

- [x] CHK048 Are the reused endpoints explicitly enumerated as a dependency with the claim that no new persistence is needed? [Assumption, Spec §Assumptions "Endpoints are sufficient and reused"]
- [x] CHK049 Is the poll-based (no live sockets) collaboration model called out as an assumption affecting convergence evaluation? [Assumption, Spec §Assumptions "Near-real-time, not live sockets"]
- [x] CHK050 Is the shared-renderer-in-shared-package assumption stated so editor/preview/diff share one rendering path? [Assumption, Spec §Assumptions "Shared renderer in shared package"]
- [ ] CHK051 Is the dependency on the existing `at/:version` endpoint actually returning enough state to reconstruct rich formatting validated, or only assumed? [Assumption, Spec §Assumptions "Structured content over Yjs"]
- [ ] CHK052 Is the authorization-reuse assumption (existing policy/dev-header principal, real auth later) flagged as a risk that restore enforcement is only as strong as the current stand-in? [Assumption, Spec §Assumptions "Authorization reuses existing policy"]
- [ ] CHK053 Is the sanitization-scope assumption (exotic embeds coerced/dropped, not imported) reconciled with FR-007's MUST so users understand v1 fidelity limits? [Assumption, Spec §Assumptions "Sanitization scope", Spec FR-007]

## Ambiguities & Conflicts

- [ ] CHK054 Is it unambiguous whether a read-only role can view the diff (FR-019 names preview/history/diff as read-capable, but §Edge Cases "Permission boundary" mentions only preview)? [Ambiguity, Spec FR-019, §Edge Cases]
- [ ] CHK055 Is the meaning of "version" consistent (server-seq vs snapshot-version) so that out-of-range validation in FR-020 has one definition? [Ambiguity, Spec FR-013, FR-020, §Key Entities "Document version / snapshot"]
- [ ] CHK056 Is there a defined behavior when a restore is requested for the current/latest version (no-op vs new identical op)? [Gap, Spec FR-018, §AC US2.4]
