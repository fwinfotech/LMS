# Requirements Quality Checklist: Web Surfaces — Node CRUD, NovaQL Console, Time-Travel, Conflict Cards

**Purpose**: Unit-test the REQUIREMENTS for feature 024-web-surfaces — are they complete, clear,
consistent, measurable, and do they cover every scenario and edge case? This checklist evaluates the
quality of `spec.md` (supported by `plan.md` / `tasks.md`), NOT the correctness of the shipped code.
A `[ ]` item flags a requirement-quality gap even though the feature is already built.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is a requirement defined for the create path (type + optional title) on the Inspect screen? [Completeness, Spec FR-001]
- [x] CHK002 Is the post-create behavior (id loaded into the inspect field, no page reload) stated as a requirement? [Completeness, Spec FR-002]
- [x] CHK003 Are load, update, delete, and impact each covered by a distinct requirement rather than bundled? [Completeness, Spec FR-003/FR-004/FR-006/FR-007]
- [x] CHK004 Is the invalid-JSON-on-save behavior (inline message, no request sent, no crash) defined? [Completeness, Spec FR-005]
- [x] CHK005 Is the failed-node-load behavior (error banner with machine-readable code) defined? [Completeness, Spec FR-008]
- [x] CHK006 Is the NovaQL node-result vs aggregate-result rendering distinction covered by a requirement? [Completeness, Spec FR-009]
- [x] CHK007 Is the `PARSE_ERROR` inline rendering (code + line/column + message) defined as a requirement? [Completeness, Spec FR-010]
- [x] CHK008 Is the non-position / unknown-error fallback and the in-flight Run-disable behavior specified? [Completeness, Spec FR-011]
- [x] CHK009 Is the history-load and the non-destructive restore-then-refetch behavior specified? [Completeness, Spec FR-012/FR-013]
- [x] CHK010 Are the time-travel empty-state, error-banner, and disabled-Load-until-id-entered conditions all required? [Completeness, Spec FR-014]
- [x] CHK011 Is the Conflicts route's honest deferred state (no fabricated feed, no blank screen) a stated requirement? [Completeness, Spec FR-017]
- [x] CHK012 Are the cross-cutting NEVER-500-UI requirements (ErrorBoundary on all routes, ErrorBanner renders any thrown value) specified? [Completeness, Spec FR-018/FR-019]
- [ ] CHK013 Is there a requirement covering what the create UI does when create itself FAILS (server error on `client.createNode`), as opposed to load failure? [Gap, Spec FR-001]
- [ ] CHK014 Is there a requirement for the failure path of update, delete, and impact (only LOAD failure is covered by FR-008)? [Gap, Spec FR-004/FR-006/FR-007]
- [ ] CHK015 Is a requirement defined for the loading / in-flight state of node create, load, save, and delete (FR-011 disables Run for queries, but no analogous requirement exists for the Inspect mutations)? [Gap, Spec FR-001..FR-007]
- [ ] CHK016 Is there a requirement covering empty / no-match NovaQL results (the "0 results" case is implied by "count" but never stated as its own outcome)? [Gap, Spec FR-009]

## Requirement Clarity

- [x] CHK017 Is "pretty-printed JSON" given a concrete meaning the requirement can be verified against (editable textarea, parsed/re-rendered)? [Clarity, Spec FR-003]
- [x] CHK018 Is the inline invalid-JSON message specified with exact text ("Invalid JSON — fix before saving")? [Clarity, Spec FR-005, Edge Cases]
- [x] CHK019 Is the parse-error format pinned to "line N, column N" rather than left as "show the position"? [Clarity, Spec FR-010]
- [x] CHK020 Is the resolve choice enumerated as exactly `mine`/`theirs` rather than an open-ended set? [Clarity, Spec FR-015]
- [ ] CHK021 Is the mapping from a kept candidate to a `mine`/`theirs` choice defined in the SPEC, or only discoverable from tasks.md ("first candidate → mine, else theirs")? [Ambiguity, Spec FR-015]
- [ ] CHK022 Is "machine-readable code" defined or exemplified beyond `NOT_FOUND` (e.g., which codes the banner must surface, and what shows when no code is present)? [Clarity, Spec FR-008]
- [ ] CHK023 Is the node "type select" requirement specific about WHICH types are selectable (only `Task` is named in scenarios) or is the allowed type set left unstated? [Ambiguity, Spec FR-001]
- [ ] CHK024 Is the impact "cycles count when present" condition unambiguous about what is shown when there are zero cycles (hidden vs shown as 0)? [Clarity, Spec FR-007]

## Requirement Consistency

- [x] CHK025 Are the four nav/route names (Inspect / Query / History / Conflicts) used consistently across FR-020, the user stories, and plan/tasks? [Consistency, Spec FR-020]
- [x] CHK026 Is the "no new server route / client method / migration" boundary stated consistently in spec Assumptions, plan, and tasks? [Consistency, Spec §Assumptions]
- [x] CHK027 Does the NEVER-500-UI guarantee in FR-018/FR-019 align with SC-005 and the constitution's Principle IX (no blank screen on error)? [Consistency, Spec SC-005]
- [ ] CHK028 Do the Acceptance Scenarios and Functional Requirements agree on whether the Inspect create requires a title — scenarios say "types a title" (US1-1) while FR-001 says "optional title"? [Conflict, Spec FR-001 vs US1-1]
- [ ] CHK029 Is the restore call signature consistent — the spec describes restore generically while plan/tasks fix the client tag to `'web-restore'`; is that contract value a requirement or an implementation detail? [Ambiguity, Spec FR-013]

## Acceptance Criteria Quality

- [x] CHK030 Is each P1 user story given a concrete, executable Independent Test? [Acceptance Criteria, Spec US1/US2]
- [x] CHK031 Are the Success Criteria expressed as measurable percentages / states rather than vague goals? [Acceptance Criteria, Spec SC-002/SC-003/SC-005/SC-006]
- [x] CHK032 Is the non-destructive-restore success criterion measurable ("history length preserved or grows, never shrinks")? [Acceptance Criteria, Spec SC-004]
- [ ] CHK033 Are the Success Criteria technology-agnostic, or do some (SC-005 references "the NEVER-500-UI invariant test", a code artifact) describe an implementation test rather than an outcome? [Acceptance Criteria, Spec SC-005]
- [ ] CHK034 Does any Success Criterion cover User Story 3 (time-travel) end-to-end usability, or is SC-004 limited to the restore non-destructiveness only? [Gap, Spec SC-004 / US3]

## Scenario Coverage

- [x] CHK035 Does every functional requirement trace to at least one acceptance scenario or edge case? [Coverage, Spec §User Scenarios]
- [x] CHK036 Is the concurrent-re-run-of-a-query scenario explicitly covered? [Coverage, Spec US2-4, Edge Cases]
- [x] CHK037 Are both Conflict Card states (open with candidates, resolved with actions hidden) covered by scenarios? [Coverage, Spec US4-1/US4-3]
- [ ] CHK038 Is there scenario coverage for a workspace switch surfacing stale node/impact data (FR-021 states the keying requirement but no scenario exercises a switch)? [Gap, Spec FR-021]

## Edge Case Coverage

- [x] CHK039 Is the "any thrown value type" edge case (ApiError with/without position, raw Error, bare string) enumerated for ErrorBanner? [Edge Cases, Spec FR-019, §Edge Cases]
- [x] CHK040 Is the render-time-throw-inside-a-route edge case (ErrorBoundary fallback) covered? [Edge Cases, Spec FR-018, §Edge Cases]
- [x] CHK041 Is the empty-document-history edge case covered with an explicit empty state? [Edge Cases, Spec FR-014, US3-3]
- [ ] CHK042 Is an oversized / extremely large result set (many query results or a long history log) addressed (pagination, truncation, or a stated non-goal)? [Gap, Spec FR-009/FR-012]
- [ ] CHK043 Is restore-of-an-already-current version, or a restore that FAILS server-side, addressed as an edge case (only the success-refetch path is specified)? [Gap, Spec FR-013]
- [ ] CHK044 Is concurrent editing of the properties textarea while a save is in flight (or a stale draft after an external update) addressed? [Gap, Spec FR-004]

## Non-Functional Requirements

- [x] CHK045 Is workspace-isolation in the client cache stated as a requirement (queries keyed by workspace id so a switch does not surface stale data)? [Non-Functional, Spec FR-021, Constitution II]
- [x] CHK046 Is the append-only / non-destructive temporal property captured as a requirement for restore (never a destructive overwrite)? [Non-Functional, Spec FR-013, Constitution V]
- [x] CHK047 Is the error envelope discipline (machine-readable code, parser line/col, never blank-screen) reflected in the requirements? [Non-Functional, Spec FR-008/FR-010, Constitution IX]
- [x] CHK048 Is the "server is sole authority; web drives UI affordances only" stance recorded so no authz requirement is wrongly placed on the client? [Non-Functional, Spec §Assumptions, Constitution III]
- [ ] CHK049 Are observability requirements (the `componentDidCatch` telemetry hook is mentioned in tasks but no spec requirement defines what/whether errors are logged or reported) stated? [Gap, Constitution §Observability]
- [ ] CHK050 Are accessibility requirements beyond `role="alert"` (keyboard operation of Run/Save/Restore/Keep-this, focus management, labels) specified? [Gap, Spec FR-019]
- [ ] CHK051 Are any performance/responsiveness requirements stated (the plan says "no per-feature perf target beyond not freezing the UI" — is that an explicit, agreed non-goal in the spec)? [Gap, Spec §Success Criteria]

## Dependencies & Assumptions

- [x] CHK052 Is the dependency on the existing api-client methods (createNode/getNode/updateNode/deleteNode/impact/query/history/restore) stated as an assumption? [Assumption, Spec §Assumptions]
- [x] CHK053 Is the deferral of historical-content rendering (needs the CRDT editor) stated explicitly rather than left implicit? [Assumption, Spec §Assumptions, US3 priority]
- [x] CHK054 Is the deferral of the live conflict inbox (needs a backend conflict-inbox endpoint) stated as an assumption with the honest-empty-state consequence? [Assumption, Spec FR-017, §Assumptions]
- [x] CHK055 Is the reuse of 023 runtime/session plumbing (RuntimeProvider/useClient/useSession/TanStack/Zustand) recorded as an assumption? [Assumption, Spec §Assumptions]
- [ ] CHK056 Is the assumption that a member is already authenticated / has an active workspace (queries enabled only when `ws !== null`) stated in the spec, or only implied by plan/tasks? [Assumption, Spec §Assumptions]
- [ ] CHK057 Is the out-of-scope decision for mobile (React Native) parity captured so it cannot be read as a missing requirement? [Assumption, Spec §Assumptions]

## Ambiguities & Conflicts

- [ ] CHK058 Is the Conflict Card "owner" vs candidate "author" distinction defined clearly enough to avoid conflation (both terms appear in US4-1 / FR-015)? [Ambiguity, Spec FR-015]
- [ ] CHK059 Is "abbreviated" node id (US4-1 "the owning node (abbreviated)") quantified (how many chars, what truncation), or left to interpretation? [Ambiguity, Spec US4-1]
- [ ] CHK060 Does the spec resolve whether the Conflict Card's `onResolve` performs any real resolution in THIS feature, given Assumptions say wiring "awaits the same backend inbox endpoint" while FR-015 reads as a behavioral requirement? [Conflict, Spec FR-015 vs §Assumptions]

## Notes

- Check items off as the spec is revised to satisfy them: `[x]` = spec already satisfies the quality
  question; `[ ]` = a genuine requirement-quality gap / ambiguity / conflict to feed the verify pass.
- This is an as-built feature: every `[ ]` means the SPEC under-specifies something, even though the
  shipping code may already handle it. The aim is requirement quality, not code behavior.
- Highest-impact gaps to triage first: CHK013/CHK014 (mutation failure paths), CHK028 (title
  required-vs-optional conflict), CHK038 (workspace-switch scenario), CHK060 (Conflict Card resolve
  is behavioral-or-deferred).
