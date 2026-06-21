# Requirements Quality Checklist: Graph Edge API & Dependency Visualization

**Purpose**: Unit-test the requirements themselves — verify the spec for `040-graph-edge-api` is complete, clear, consistent, measurable, and covers all scenarios/edge cases before implementation begins. This feature is PLANNED (not yet built), so emphasis is on completeness, clarity, and measurability that make it implementation-ready.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: This checklist evaluates requirement quality, not implementation behavior. Each item asks whether the requirement is well-specified — never whether code "works". Checked items `[x]` are already satisfied by the spec; unchecked items `[ ]` surface a gap/ambiguity/conflict to resolve.

## Requirement Completeness

- [x] CHK001 Are read, create, and navigation capabilities each covered by at least one functional requirement? [Completeness, Spec FR-001, FR-007, FR-013]
- [x] CHK002 Is the authentication requirement for the edge-read route stated (authenticated principal required)? [Completeness, Spec FR-005]
- [x] CHK003 Is the authorization/role requirement for reading edges defined as server-enforced? [Completeness, Spec FR-005]
- [x] CHK004 Are error-handling requirements defined for the read route's invalid-input failure mode (missing/empty/malformed type)? [Completeness, Spec FR-002]
- [x] CHK005 Is the soft-delete exclusion behavior specified as a requirement rather than left implicit? [Completeness, Spec FR-004]
- [ ] CHK006 Is there a requirement defining the response shape/fields of an individual edge (id, from, to, type, properties) beyond the acceptance-scenario example, so clients can rely on a contract? [Gap, Spec FR-001/US1-1]
- [ ] CHK007 Are pagination, ordering, or result-size-bounding requirements stated for the edge-read route, or is unbounded return explicitly declared acceptable for v1? [Gap, Spec FR-001]
- [ ] CHK008 Is the self-edge and duplicate-edge create behavior captured as a numbered functional requirement, not only as a narrative Edge Case? [Gap, Spec §Edge Cases]
- [ ] CHK009 Is the cross-workspace/non-existent target-node rejection on create captured as a numbered functional requirement, not only as an Edge Case? [Gap, Spec §Edge Cases]
- [x] CHK010 Is the offline read failure mode (typed error / cached behavior, never blank screen) covered by a requirement? [Completeness, Spec §Edge Cases, FR-012, SC-006]
- [x] CHK011 Is the not-found navigation state (clicking a deleted node) covered by a requirement? [Completeness, Spec FR-017]
- [x] CHK012 Is observability (structured request-id logging on the new route) traced from the constitution into the feature's planned work? [Completeness, Spec §Assumptions/plan; constitution Observability]

## Requirement Clarity

- [x] CHK013 Is "machine-readable validation error" given a concrete, checkable meaning (4xx status plus an `error.code`)? [Clarity, Spec FR-002, FR-018]
- [ ] CHK014 Is "malformed type" defined precisely enough to test (is it only empty/blank/whitespace, or also length/charset/format limits)? [Ambiguity, Spec FR-002]
- [x] CHK015 Is "without a full page reload" expressed as an observable, checkable criterion (refetch / cache update)? [Clarity, Spec FR-010]
- [ ] CHK016 Is "hide or disable" the affordance disambiguated (which one, under which condition), or is the choice left to implementation? [Ambiguity, Spec FR-011]
- [x] CHK017 Is "blank-screen" defined by its positive opposite (renders a banner, boundary, or explicit empty state) so it is verifiable? [Clarity, Spec FR-012, SC-006]
- [ ] CHK018 Is "visually distinguish" cycle members specified concretely enough (what signal/affordance) to verify, or is it open-ended? [Ambiguity, Spec FR-015]
- [x] CHK019 Is the term "workspace isolation" tied to a concrete invariant (only edges whose `workspace_id` matches the caller)? [Clarity, Spec FR-003, §Assumptions safety invariant]
- [ ] CHK020 Is "render navigably" / "remains usable" for large fan-out given a measurable threshold (e.g. count, render budget), or is it subjective? [Ambiguity, Spec §Edge Cases, SC-004]
- [x] CHK021 Is the required `type` filter unambiguously stated as mandatory (not optional, not all-types)? [Clarity, Spec FR-002, §Assumptions]

## Requirement Consistency

- [x] CHK022 Are the FRs about create reuse (FR-009 reuse existing path) consistent with the Assumption that no new write endpoint is added? [Consistency, Spec FR-009, §Assumptions]
- [x] CHK023 Is the read-route authorization floor consistent between spec (existing edge/graph read permission) and the rest of the document (no new role grammar)? [Consistency, Spec FR-005, §Assumptions]
- [ ] CHK024 Is there a consistent statement of the create authorization role across the spec — FR-007/FR-011 reference edge-create permission but the spec never names the required role tier the way the read side is described? [Conflict, Spec FR-011 vs §Assumptions]
- [x] CHK025 Are the `{ data, meta }` envelope and `/v1` versioning requirements consistent with the API error-discipline requirement? [Consistency, Spec FR-001, FR-018]
- [x] CHK026 Is the cycle-handling requirement (FR-015) consistent with the Impact-result entity definition (cycles as strongly-connected groups, detected not stored)? [Consistency, Spec FR-015, §Key Entities]
- [ ] CHK027 Do FR-008 (UI blocks submission without target+type) and the concurrent-create Edge Case agree on a single deterministic create outcome, or is "exactly one edge OR two distinct edges" left unresolved as a requirement? [Ambiguity, Spec FR-008 vs §Edge Cases concurrent link]

## Acceptance Criteria Quality

- [x] CHK028 Are the User Story 1 acceptance scenarios written in testable Given/When/Then form? [Acceptance, Spec US1-1..5]
- [x] CHK029 Does each P1 functional requirement have at least one corresponding acceptance scenario or success criterion? [Acceptance, Spec FR-001..FR-012, US1/US2]
- [x] CHK030 Are the success criteria measurable and technology-agnostic (percentages, time bounds, zero-leakage)? [Acceptance, Spec SC-001..SC-006]
- [ ] CHK031 Is SC-002's "under 30 seconds" backed by a stated measurement method or baseline conditions (which network, which node count), or is the threshold unanchored? [Ambiguity, Spec SC-002]
- [x] CHK032 Is the zero-cross-workspace-leakage outcome stated as a measurable criterion (100%/0%)? [Acceptance, Spec SC-001]

## Scenario Coverage

- [x] CHK033 Is the empty-result read path (a type with no edges → 200 empty array) covered as a scenario? [Scenario, Spec US1-3]
- [x] CHK034 Is the multi-hop traversal path (click re-targets inspector to next node's impact) covered? [Scenario, Spec US2/US3-2, FR-014]
- [x] CHK035 Is the offline-create-then-reconnect exactly-once path covered as a scenario? [Scenario, Spec US2-3, SC-005]
- [x] CHK036 Is the role-denied create path (affordance hidden/disabled and server-rejected) covered? [Scenario, Spec US2-2, FR-011]
- [x] CHK037 Is the empty-dependencies inspector state covered as a scenario? [Scenario, Spec US3-4, FR-016]

## Edge Case Coverage

- [x] CHK038 Is the unknown/unregistered edge-type query (returns empty, not error) distinguished from a malformed type (validation error)? [Edge Case, Spec §Edge Cases, US1-3/US1-4]
- [x] CHK039 Is the soft-deleted-edge exclusion edge case covered? [Edge Case, Spec US1-5, FR-004]
- [ ] CHK040 Is the concurrent-link-of-the-same-relationship resolution stated as a definite requirement (one outcome chosen), not an either/or note? [Ambiguity, Spec §Edge Cases concurrent link]
- [x] CHK041 Is the deleted-target-node navigation edge case (not-found state, no crash) covered? [Edge Case, Spec §Edge Cases, FR-017]
- [x] CHK042 Is the large fan-out impact edge case identified? [Edge Case, Spec §Edge Cases, SC-004]

## Non-Functional Requirements

- [x] CHK043 Is the workspace-isolation safety invariant named and assigned a proving test, per the constitution's trust-spine requirement? [NFR, Spec §Assumptions safety invariant; constitution I/II]
- [x] CHK044 Is the never-500-for-bad-input discipline stated as a measurable NFR? [NFR, Spec FR-002, SC-003; constitution IX]
- [x] CHK045 Is the idempotency / exactly-once requirement for offline create expressed and bounded (no duplicate edge)? [NFR, Spec FR-009, SC-005; constitution VI]
- [x] CHK046 Is the server-as-sole-authority principle reflected (client role drives affordance only)? [NFR, Spec FR-011; constitution III]
- [ ] CHK047 Are performance/latency expectations for the read route stated as a requirement, or only deferred to "not regressing existing latency" in the plan? [Gap, Spec §none; plan Performance Goals]
- [ ] CHK048 Are rate-limiting/abuse-control requirements considered or explicitly scoped out for this authenticated route? [Gap, constitution Security; Spec §none]

## Dependencies & Assumptions

- [x] CHK049 Are the reuse assumptions (existing `EdgeRepository.byType`, `client.createEdge`, impact endpoint) documented so missing dependencies would be caught? [Assumption, Spec §Assumptions]
- [x] CHK050 Is the out-of-scope boundary explicit (no new endpoint/persistence, mobile excluded, search excluded, per-node `created_by` deferred)? [Assumption, Spec §Assumptions]
- [ ] CHK051 Is the assumption that "the existing edge/graph read permission already exists" verified against the permissions package, or could the assumed `edge:read` ability be absent (the plan adds it as new)? [Conflict, Spec §Assumptions vs plan Constitution Check III "newly added edge:read"]
- [x] CHK052 Is the source of selectable edge types in the link affordance defined (system known edge types, no free-form in v1)? [Assumption, Spec §Assumptions]

## Ambiguities & Conflicts

- [ ] CHK053 Does the spec resolve whether parallel/duplicate edges between the same node pair are permitted by the data model, since FR-008 and the concurrent Edge Case leave it conditional ("if the model allows")? [Ambiguity, Spec §Edge Cases]
- [ ] CHK054 Is the spec's claim that the read permission "already modeled in the authorization layer" reconcilable with the plan introducing `edge:read` as a new action — which is authoritative? [Conflict, Spec §Assumptions vs plan]
- [ ] CHK055 Is the cycle-traversal "do not loop infinitely" requirement specified with the mechanism or guarantee expected (visited-set, depth cap), or left entirely to implementation discretion? [Ambiguity, Spec FR-015]
