# Requirements Quality Checklist: Node/Edge RBAC Engine & API Enforcement

**Purpose**: Unit-test the REQUIREMENTS of feature 009-permissions for completeness, clarity, consistency, measurability, and coverage — not the implementation. Each item asks whether the spec itself fully and unambiguously specifies the authorization engine, the share-scope guard, and the HTTP enforcement layer.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is the full role hierarchy enumerated and totally ordered as a requirement, not just narrated? [Completeness, Spec FR-001]
- [x] CHK002 Does the spec define a requirement for every action in the ability matrix and its minimum role? [Completeness, Spec FR-002]
- [x] CHK003 Are requirements stated for both the throwing (`assertCan`) and boolean (`can`) decision paths? [Completeness, Spec FR-003]
- [x] CHK004 Is a requirement defined for the share-scope construction guarantee (scope ⊆ sharer's readable set)? [Completeness, Spec FR-006]
- [x] CHK005 Is the set of HTTP write routes that MUST enforce the matrix explicitly enumerated with their actions? [Completeness, Spec FR-008]
- [x] CHK006 Is the requirement that the engine remain framework-agnostic (single allowed dependency) stated? [Completeness, Spec FR-012]
- [ ] CHK007 Are requirements defined for observability of authorization denials (structured log / request-id / metric on a 403), as the constitution requires for shippable services? [Gap, Constitution §Security/Operability]
- [ ] CHK008 Is there a requirement covering how a missing or empty principal (no resolved role at all) is handled at the boundary, distinct from an unknown-role string? [Gap, Spec FR-009]
- [ ] CHK009 Are requirements stated for the matrix-only actions (`share:create`, `member:manage`, `role:manage`, `workspace:manage`) that have no routes — e.g. that they MUST remain defined and gate future routes on one source of truth? [Gap, Spec §Assumptions]

## Requirement Clarity

- [x] CHK010 Is "below the floor / at least as privileged" defined precisely (inclusive at the floor) rather than left to interpretation? [Clarity, Spec FR-001, §Edge Cases]
- [x] CHK011 Is the guest read rule unambiguous about the no-scope case (guest with no `ReadableScope` reads nothing)? [Clarity, Spec FR-004, §Edge Cases]
- [x] CHK012 Is the member-modify ownership condition stated with a concrete predicate (`ownerId != null && ownerId === accountId`) rather than vaguely "owns"? [Clarity, Spec FR-005, §Edge Cases]
- [x] CHK013 Is the unknown-role mapping behaviour quantified to a specific fallback role (`member`) rather than "a safe default"? [Clarity, Spec FR-009, US3 #5]
- [x] CHK014 Is the denial envelope fully specified (HTTP 403, `error.code === 'FORBIDDEN'`, never a 500)? [Clarity, Spec FR-010]
- [ ] CHK015 Is the term "node a member owns" tied to a named, sourced field (e.g. `created_by`) so reviewers know where `ownerId` originates, or is its provenance left implicit? [Ambiguity, Spec §Key Entities NodeRef]
- [ ] CHK016 Is "reads remain accessible" precise about which read surfaces are in scope — does it bound the claim to `POST /v1/query` and `GET /v1/nodes/:id` rather than "reads" generally? [Ambiguity, Spec FR-011, §Assumptions]

## Requirement Consistency

- [x] CHK017 Is the role order in FR-001 identical to the order used in the acceptance scenarios and edge cases (no drift between `ROLE_ORDER` references)? [Consistency, Spec FR-001, US1 #4]
- [x] CHK018 Do the action→role mappings in FR-002 match those asserted in the acceptance scenarios (e.g. `member:manage`→org_admin, `workspace:manage`→org_owner)? [Consistency, Spec FR-002, US1 #2-3]
- [x] CHK019 Is the cross-workspace rule applied consistently to BOTH `canReadNode` and `canModifyNode` for all roles including `super_admin`? [Consistency, Spec FR-004, FR-005, SC-003]
- [ ] CHK020 Does the spec reconcile the conflict between FR-005 (member modifies only owned nodes) and the assumption that routes currently gate `node:update`/`node:delete` on the coarse `assertCan` (NOT `assertCanModifyNode`) — i.e. is it explicit that ownership is enforced at the engine but not yet at the HTTP layer? [Conflict, Spec FR-005, FR-008, §Assumptions]
- [x] CHK021 Are the named invariants (AUTHZ, SHARE-SCOPE, AUTHZ-API) referenced consistently across the Success Criteria and Assumptions? [Consistency, Spec SC-001..004, §Assumptions]

## Acceptance Criteria Quality

- [x] CHK022 Are the success criteria measurable (100%/0% thresholds) rather than qualitative? [Measurability, Spec SC-001, SC-002, SC-003]
- [x] CHK023 Does each P1 user story include a concrete Independent Test that yields a pass/fail outcome? [Measurability, Spec US1-US3 Independent Test]
- [x] CHK024 Is SC-004 expressed as observable HTTP outcomes (403/FORBIDDEN for guest, 201 for member, 200 for guest query) rather than internal state? [Measurability, Spec SC-004]
- [x] CHK025 Are acceptance scenarios in Given/When/Then form with explicit expected results per role? [Acceptance Quality, Spec US1 #1-5]
- [ ] CHK026 Is there a measurable acceptance criterion tying the matrix-only actions to a future-proofing outcome, or are they only described narratively (no SC)? [Gap, Spec §Assumptions]

## Scenario Coverage

- [x] CHK027 Is every role tier in the hierarchy exercised by at least one acceptance scenario (guest, member, org_admin, org_owner, super_admin)? [Coverage, Spec US1 #1-4, US2 #5-6]
- [x] CHK028 Does the spec cover the positive (allowed) path as well as the denial path for each gated write? [Coverage, Spec US3 #1-3]
- [x] CHK029 Is the read-stays-open path (guest `POST /v1/query` → 200) covered as a scenario, not just asserted? [Coverage, Spec US3 #4, FR-011]
- [x] CHK030 Is the share-leak scenario (foreign-workspace node excluded from scope, guest sees only in-scope) covered end to end? [Coverage, Spec US2 #1-3]
- [x] CHK031 Is `filterVisible` enumeration behaviour covered by a scenario? [Coverage, Spec US2 #3, FR-006]

## Edge Case Coverage

- [x] CHK032 Is the unknown/invalid role-string edge case specified (maps to `member`; `isRole('root')` is false)? [Edge Cases, Spec §Edge Cases, FR-007]
- [x] CHK033 Is the equal-role-vs-floor boundary (`atLeast(role, role)` true) explicitly specified? [Edge Cases, Spec §Edge Cases]
- [x] CHK034 Is the unowned-node (null `ownerId`) modify case specified for a member? [Edge Cases, Spec §Edge Cases, FR-005]
- [x] CHK035 Is the guest-read-without-scope case specified (returns false, not default-readable)? [Edge Cases, Spec §Edge Cases, FR-004]
- [x] CHK036 Is the super_admin cross-workspace denial specified as an edge case, not assumed from the general rule? [Edge Cases, Spec §Edge Cases, US2 #6]
- [ ] CHK037 Is the case of a scope built over a mix where the SHARER is a guest (can read nothing) specified — does `forShare` for a no-read sharer yield an empty scope? [Gap, Spec FR-006]

## Non-Functional Requirements

- [x] CHK038 Is the architectural constraint (engine has no Fastify/database/infrastructure dependency) stated as a requirement, satisfying clean/hexagonal layering? [NFR, Spec FR-012, Constitution §X]
- [x] CHK039 Is the multi-tenancy isolation property (no access across workspaces for any role) captured as a non-functional success criterion? [NFR, Spec SC-003, Constitution §II]
- [x] CHK040 Is the "server is the sole authority; client role drives UI only" principle reflected in the requirements (enforcement at the HTTP boundary, not the client)? [NFR, Spec US3, Constitution §III]
- [ ] CHK041 Does the spec state a performance/latency expectation for the authorization decision path (e.g. O(1), no route-latency regression), or is it left to the plan only? [Gap, Spec §Requirements]
- [ ] CHK042 Is there a requirement that the dev-header principal resolution be swappable without touching routes (auth-boundary isolation per the constitution), or is this only an assumption? [Gap, Spec §Assumptions, Constitution §Security]

## Dependencies & Assumptions

- [x] CHK043 Is the dependency on 004-graph-core (the node/edge model the engine reasons over) stated? [Dependencies, Spec Input]
- [x] CHK044 Is the dev-header authentication stand-in explicitly called out as a temporary assumption with its replacement path (membership-backed roles) noted? [Assumptions, Spec §Assumptions]
- [x] CHK045 Are the deferred-scope items (visual permission editor, SCIM mapping, public-share/guest-portal HTTP surfaces, route-level `assertCanModifyNode`) explicitly listed as out of scope? [Assumptions, Spec §Assumptions]
- [ ] CHK046 Does the spec state the assumption that unsafe/public surfaces will need a token mechanism distinct from a logged-in principal before they ship (so the share-scope guard is not mistaken for a complete public-share auth model)? [Gap, Spec §Assumptions, Constitution §Security]

## Ambiguities & Conflicts

- [x] CHK047 Is it unambiguous that the ownership check (`canModifyNode`) is the source of truth for member edits even though routes gate on the coarse ability — i.e. no contradictory "members may edit any node" claim exists? [Ambiguity, Spec FR-005, §Assumptions]
- [ ] CHK048 Is the relationship between `canReadNode`/`ShareScope` (engine read primitives) and the actual route-layer read governance (workspace scoping, not `canReadNode`) free of ambiguity about what enforces guest reads today vs. later? [Ambiguity, Spec FR-004, FR-011, §Assumptions]
- [ ] CHK049 Does the spec resolve whether `share:create` being in the matrix (member floor) implies any guarantee about who may BUILD a `ShareScope`, given `forShare` takes any `sharer` principal without an `assertCan('share:create')` precondition? [Conflict, Spec FR-002, FR-006]

## Notes

- This is an as-built spec; a `[ ]` item flags where the REQUIREMENTS under-specify something, even though the code exists. It is not a claim that the code is wrong.
- Checked items ([x]) indicate the spec already satisfies the requirement-quality question.
- Unchecked items ([ ]) surface genuine gaps/ambiguities/conflicts and feed the verify pass.
