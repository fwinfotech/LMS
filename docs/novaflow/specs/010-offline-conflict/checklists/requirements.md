# Requirements Quality Checklist: Conflict Cards for Unresolvable Scalar Merges

**Purpose**: Unit-test the REQUIREMENTS for feature 010-offline-conflict — are they complete, clear, consistent, measurable, and do they cover the scenarios/edge cases? This evaluates the spec itself, not the shipped code. An unchecked box means the spec under-specifies something (even though the engine is already built).
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are requirements defined for the auto-LWW (no-conflict) path as distinct from the conflict path? [Completeness, Spec FR-002]
- [x] CHK002 Are requirements defined for the conflict path (card contents, owner, status, ids)? [Completeness, Spec FR-003]
- [x] CHK003 Is dedup behavior (exactly one open card per node+field) specified as a requirement, not just an example? [Completeness, Spec FR-004]
- [x] CHK004 Is the per-owner Unified Inbox enumeration specified with its inclusion/exclusion rules? [Completeness, Spec FR-005]
- [x] CHK005 Is the resolution operation specified for every choice (`mine`/`theirs`/`merge`) including the value-selection rule? [Completeness, Spec FR-006]
- [x] CHK006 Are audit-recording requirements defined for resolution (action, target, payload fields)? [Completeness, Spec FR-008]
- [x] CHK007 Are error-handling requirements defined for the failure modes — unknown card id and already-resolved card? [Completeness, Spec FR-009, FR-010]
- [ ] CHK008 Are requirements defined for what `detect()` returns when given an empty/zero-write input, beyond an edge-case bullet (no FR covers the empty/single-write contract)? [Gap, Spec §Edge Cases]
- [ ] CHK009 Is the resolution of a card NOT in the dedup index (e.g. concurrent detect/resolve interleaving on the in-memory store) specified, or is concurrency out of scope? [Gap, Spec FR-011]
- [ ] CHK010 Are durability/persistence requirements stated as out-of-scope with an explicit acceptance boundary (what behavior is NOT guaranteed across process restart/instances)? [Gap, Spec §Assumptions]

## Requirement Clarity

- [x] CHK002b Is "unresolvable" / "incompatible" defined via the pluggable rule rather than left vague? [Clarity, Spec FR-001, FR-012]
- [x] CHK011 Is the default conflict trigger quantified (2+ distinct values flags; agreement or single write does not)? [Clarity, Spec FR-012]
- [x] CHK012 Are the `mine`/`theirs` fallback rules stated unambiguously (mine→first candidate, theirs→last candidate)? [Clarity, Spec FR-006, §Edge Cases]
- [ ] CHK013 Is "distinct values" precise about HOW equality is determined (the spec/tasks say JSON-serialized comparison in T006 but FR-012 does not state the comparison semantics for objects, ordering, or undefined)? [Ambiguity, Spec FR-012]
- [ ] CHK014 Is "exactly one audit event" clear about ordering relative to card mutation (must the audit succeed before status flips to resolved, and what happens if `AuditPort.record` rejects)? [Ambiguity, Spec FR-008]
- [x] CHK015 Is the LWW reuse precise (delegates to `@novaflow/crdt` `resolveScalar` with Lamport ts / server-seq / client-id tiebreaks) rather than redefining a merge? [Clarity, Spec FR-002, §Assumptions]
- [ ] CHK016 Is "owner" defined — who supplies it, whether it can be reassigned, and whether it must be a workspace member — or is it just an opaque caller-supplied string? [Ambiguity, Spec FR-003, FR-005]

## Requirement Consistency

- [x] CHK017 Do the Functional Requirements and Acceptance Scenarios agree on dedup semantics (one card per node+field while open)? [Consistency, Spec FR-004, US1-3]
- [x] CHK018 Do FR-008 (audit payload fields) and the US2 acceptance scenario (5) list the same payload contents (cardId, field, choice, value)? [Consistency, Spec FR-008, US2-5]
- [x] CHK019 Are the re-resolution guard requirement (FR-009) and the "no second audit event" claim consistent across FR, scenarios, and edge cases? [Consistency, Spec FR-009, US2-6, §Edge Cases]
- [x] CHK020 Is the "remove from dedup index on resolution" requirement consistent with FR-004's "applies only to open cards"? [Consistency, Spec FR-011, FR-004]
- [ ] CHK021 Is the term for the resolution choice consistent everywhere — FR-006 uses `{ merge: value }` while Key Entities/Resolution uses `choice: 'merge'`; is the input shape vs. recorded choice distinction stated? [Consistency, Spec FR-006, §Key Entities]
- [x] CHK022 Do the Key Entities (AttributedWrite, Candidate, ConflictCard, Resolution, ConflictRule, AuditPort) match the fields referenced by the FRs? [Consistency, Spec §Key Entities, FR-003, FR-007]

## Acceptance Criteria Quality

- [x] CHK023 Are the acceptance scenarios written in Given/When/Then with concrete inputs (n1, status, done/blocked, Alice/Bob)? [Acceptance Criteria, Spec US1-1..4, US2-1..7]
- [x] CHK024 Does each P1 user story carry an Independent Test that can be run in isolation? [Acceptance Criteria, Spec US1, US2]
- [x] CHK025 Are success criteria measurable (100%/0% targets for one-card, zero-drop, exactly-one-audit, zero-card auto-LWW)? [Acceptance Criteria, Spec SC-001..SC-005]
- [x] CHK026 Is each success criterion technology-agnostic (outcome-based: cards produced, audit events, drops) rather than asserting a code path? [Acceptance Criteria, Spec SC-001..SC-004]
- [ ] CHK027 Is SC-003 ("definite value for every choice including degenerate fallbacks") backed by an acceptance scenario for the degenerate cases (resolver authored no candidate; all candidates by resolver), or only by edge-case prose? [Gap, Spec SC-003, §Edge Cases]

## Scenario Coverage

- [x] CHK028 Is the primary "two distinct offline writes → one card" flow covered by an acceptance scenario? [Coverage, Spec US1-1]
- [x] CHK029 Is the "agreeing writes → auto-LWW, no card" flow covered? [Coverage, Spec US1-2]
- [x] CHK030 Is the "repeat detect → same card, no duplicate" flow covered? [Coverage, Spec US1-3]
- [x] CHK031 Are all three resolution choices (mine/theirs/merge) each covered by a distinct scenario? [Coverage, Spec US2-2, US2-3, US2-4]
- [x] CHK032 Is the inbox filtering (own open cards only; others' and resolved excluded) covered? [Coverage, Spec US2-1]
- [x] CHK033 Is the post-resolution "fresh card can be opened again for the same node+field" flow covered? [Coverage, Spec US2-7]

## Edge Case Coverage

- [x] CHK034 Is the `resolve('mine')` fallback (resolver authored no candidate → first candidate) specified? [Edge Case, Spec §Edge Cases, FR-006]
- [x] CHK035 Is the `resolve('theirs')` fallback (all candidates by resolver → last candidate) specified? [Edge Case, Spec §Edge Cases, FR-006]
- [x] CHK036 Is the unknown-card-id rejection (`NotFoundError`) specified? [Edge Case, Spec FR-010, §Edge Cases]
- [x] CHK037 Is the re-resolve rejection (`ConflictError`, prior audit stands) specified? [Edge Case, Spec FR-009, §Edge Cases]
- [x] CHK038 Is the custom (non-default) `ConflictRule` path specified as supported? [Edge Case, Spec FR-012, §Edge Cases]
- [x] CHK039 Is the empty/no-writes degenerate case specified (rule does not flag, resolver returns undefined, no card)? [Edge Case, Spec §Edge Cases]
- [ ] CHK040 Is the case of MORE than two competing candidates (3+ distinct values) specified, including which value `theirs`/`mine` selects when several authors disagree? [Gap, Spec FR-006]

## Non-Functional Requirements

- [x] CHK041 Is the append-only / audited-resolution non-functional requirement stated and tied to the constitution (Art. V — nothing resolved without an audit entry)? [NFR, Spec FR-008, §Assumptions]
- [x] CHK042 Is the hexagonal/clean-architecture constraint specified (framework-agnostic, depends only on `@novaflow/crdt` + `@novaflow/shared-kernel`, audit via injected port)? [NFR, Spec FR-014, §Key Entities]
- [x] CHK043 Is determinism/testability addressed (injectable `idGen` and `Clock`)? [NFR, Spec FR-013]
- [x] CHK044 Is idempotency of resolution expressed as a requirement (a card cannot be re-resolved; no duplicate effect/audit)? [NFR, Spec FR-009, SC-002]
- [ ] CHK045 Is workspace/tenancy isolation stated as a requirement for the inbox query — `inboxFor` filters by owner but NOT by `workspaceId`, so is cross-workspace leakage prevention an explicit requirement or only deferred to consumers? [Gap, Spec FR-005, §Assumptions (Art. II)]
- [ ] CHK046 Are authorization requirements for `resolve` specified (may only the owner resolve, or any principal; is there a role check), given Art. III? [Gap, Spec FR-006]
- [ ] CHK047 Are observability requirements (structured logging / request id / metrics on detect/resolve) stated, given the constitution's observability mandate for services? [Gap, Spec §Requirements]

## Dependencies & Assumptions

- [x] CHK048 Is the dependency on `@novaflow/crdt` `resolveScalar` for the LWW path stated as an assumption? [Assumption, Spec §Assumptions]
- [x] CHK049 Is the "AuditPort injected, not implemented here; binding to 019-audit is consumer's job" assumption documented? [Assumption, Spec §Assumptions]
- [x] CHK050 Is the in-memory-store-for-v1 limitation explicitly recorded as a deviation with a follow-up (durable inbox)? [Assumption, Spec §Assumptions]
- [x] CHK051 Is "no HTTP route / no UI in this slice" stated as an explicit scope boundary? [Assumption, Spec §Assumptions]
- [x] CHK052 Is the safety invariant (`CONFLICT-CARDS`) named and tied to a specific test file? [Assumption, Spec SC-005, §Assumptions]
- [ ] CHK053 Is the assumption that the workspaceId/nodeId/field tuple uniquely identifies a card stable across edge renames or field-type changes — or is that out of scope? [Assumption, Spec FR-004]

## Ambiguities & Conflicts

- [ ] CHK054 Does the spec resolve whether `detect()` should validate that all writes share the same node+field it was called for, or trust the caller? [Ambiguity, Spec FR-001, FR-003]
- [ ] CHK055 Is it unambiguous what happens when a custom `ConflictRule` flags a conflict but only one (or zero) candidate exists — does a single-candidate card open? [Ambiguity, Spec FR-012, §Edge Cases]
- [ ] CHK056 Is the behavior when `resolve('merge')` is supplied without a merge value (or with `undefined`) defined, versus only the happy `{ merge: value }` path? [Ambiguity, Spec FR-006]

## Notes

- Check items off as completed: `[x]`
- Unchecked `[ ]` items surface a genuine [Gap]/[Ambiguity]/[Conflict] in the requirements and feed the verify pass.
- AS-BUILT: the `@novaflow/conflicts` engine is merged (commit `74aa2bc`). These items test requirement QUALITY, so a `[ ]` means the spec under-specifies something even though the code exists.
</content>
</invoke>
