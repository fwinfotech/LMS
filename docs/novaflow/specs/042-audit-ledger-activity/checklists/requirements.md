# Requirements Quality Checklist: Audit Ledger Wiring, Activity Feed & Trust Page

**Purpose**: Unit-test the requirements themselves — are they complete, clear, consistent, measurable, and do they cover every scenario/edge case — so this PLANNED feature is implementation-ready before any code is written. This checklist evaluates the requirements in `spec.md` (supported by `plan.md`/`tasks.md`); it does NOT test the implementation.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are the set of mutating operations that MUST produce an audit entry enumerated exhaustively? [Completeness, Spec FR-001]
- [ ] CHK002 Is "every privileged/administrative action that changes authorization or workspace state" bounded by a concrete list (or an explicit rule for inclusion) rather than left to "once such actions exist"? [Gap, Spec FR-002]
- [x] CHK003 Are requirements defined for what an audit entry MUST record (actor, action, target, payload summary, workspace, timestamp)? [Completeness, Spec FR-004]
- [x] CHK004 Are requirements defined for the atomicity relationship between a mutation and its audit append? [Completeness, Spec FR-008]
- [x] CHK005 Is a requirement present for cursor-based pagination and the return of a next cursor in `meta`? [Completeness, Spec FR-010]
- [ ] CHK006 Are the canonical `action` name strings (e.g. `node.created`, `doc.op.committed`, `member.role.changed`) defined as a closed, versioned vocabulary in the requirements, or only illustrated "e.g." in FR/Key Entities? [Gap, Spec FR-004, Key Entities]
- [ ] CHK007 Are requirements defined for what the "bounded payload summary" MUST contain per action type (which fields are captured for a node update vs. a doc op commit)? [Gap, Spec FR-021]
- [ ] CHK008 Is a measurable bound ("bounded") for the payload summary size specified (max bytes/fields), so "bounded" is testable rather than subjective? [Clarity, Spec FR-021]
- [x] CHK009 Are requirements defined for the activity feed merging audit + CRDT history into one stream? [Completeness, Spec FR-014]
- [x] CHK010 Are requirements defined for exposing the head-hash and entry count for independent re-derivation? [Completeness, Spec FR-018]
- [ ] CHK011 Are requirements defined for how the audit append behaves when invoked from a privileged action that is not yet implemented (FR-002 deferral) — does its absence count as a coverage gap against SC-001's "100% of mutating routes"? [Conflict, Spec FR-002, SC-001]
- [ ] CHK012 Is the `ip` field listed in Key Entities backed by a functional requirement stating when/whether it MUST be captured (it appears in the entity model but in no FR)? [Gap, Key Entities, Spec FR-004]
- [ ] CHK013 Are requirements defined for the data the activity feed needs when an audit entry has no corresponding CRDT op and vice versa (one-sided merge inputs)? [Gap, Spec FR-014]

## Requirement Clarity

- [x] CHK014 Is "tamper-evident" given an operational definition (hash-chained via `prev_hash`, verifiable, append-only enforced at DB)? [Clarity, Spec FR-005, FR-006]
- [ ] CHK015 Is "plain-language description" defined with concrete formatting/content rules (which fields, what phrasing) so two implementers would produce equivalent output? [Ambiguity, Spec FR-014]
- [ ] CHK016 Is "the version matching that change" for a document deep-link defined precisely (CRDT op seq? Lamport ts? snapshot version?) so the deep-link target is unambiguous? [Ambiguity, Spec FR-015]
- [ ] CHK017 Is "incrementally" / "without refetching the whole history" quantified (page size, cursor semantics) for the activity feed? [Clarity, Spec FR-016]
- [x] CHK018 Is the verification result schema precisely specified (`{ ok: true }` vs `{ ok: false, brokenAt: <seq> }`)? [Clarity, Spec FR-017]
- [x] CHK019 Is the genesis-link rule (first entry `prev_hash` = null) stated unambiguously? [Clarity, Spec FR-005, Edge Cases]
- [ ] CHK020 Is "audit-read authority" defined against a named role/capability in the requirements, or only assumed (`audit:read` lives in Assumptions, not an FR)? [Ambiguity, Spec FR-012, Assumptions]
- [ ] CHK021 Is "machine-readable error code" specified as a concrete enumerated set of codes for the authz / bad-cursor / bad-filter cases, rather than a category? [Clarity, Spec FR-012, FR-022]
- [ ] CHK022 Is "deterministic and documented" head-hash (FR-020) backed by a stated canonicalization (field order, encoding, hash algorithm) the external party must follow? [Ambiguity, Spec FR-020]

## Requirement Consistency

- [x] CHK023 Do FR-003 ("no entry for rejected operations") and SC-002 ("0 entries for failed operations") state the same rule without contradiction? [Consistency, Spec FR-003, SC-002]
- [x] CHK024 Is the atomicity requirement (FR-008) consistent with the Assumptions' chosen mechanism (append inside the same DB transaction)? [Consistency, Spec FR-008, Assumptions]
- [x] CHK025 Is the cross-workspace isolation requirement stated consistently across reads, feed, and verification (FR-011) and the matching edge case and SC-006? [Consistency, Spec FR-011, SC-006, Edge Cases]
- [x] CHK026 Is the append-only requirement (FR-006) consistent with the erasure requirement (FR-021/FR-023) — redaction without breaking the chain rather than deleting rows? [Consistency, Spec FR-006, FR-021]
- [ ] CHK027 Is the feed's authorization (any member, per Assumptions) consistent with FR-011/FR-012 which group "the activity feed" under audit-read enforcement — i.e., is there an unresolved tension over who may read the feed? [Conflict, Spec FR-011, FR-012, Assumptions]
- [x] CHK028 Are the action-name examples in FR-004/Key Entities consistent with the actions enumerated in the acceptance scenarios (`node.created`, `edge.created`, `doc.op.committed`, etc.)? [Consistency, Key Entities, US1 Acceptance Scenarios]

## Acceptance Criteria Quality

- [x] CHK029 Are the Success Criteria measurable and technology-agnostic (counts, percentages, "exactly one", "0 leaks")? [Acceptance Criteria, SC-001..SC-006]
- [ ] CHK030 Is SC-008's "in one click in 100% of resolvable cases" paired with a defined denominator (what makes a case "resolvable") so the metric is computable? [Clarity, Spec SC-008]
- [ ] CHK031 Are the performance expectations (page latency, verify() bound) expressed as success criteria in spec.md, or only in plan.md's Technical Context (so the requirement is untraceable from the spec)? [Gap, Spec SC-001..SC-009, plan.md Performance Goals]
- [x] CHK032 Does each user story carry an Independent Test that maps to its acceptance scenarios? [Acceptance Criteria, US1..US4 Independent Test]
- [x] CHK033 Is the tamper-detection criterion measurable (reports exact `brokenAt` in 100% of injected-tamper cases)? [Acceptance Criteria, SC-004]
- [x] CHK034 Is the independent-verifiability criterion stated as a checkable equality (re-derived head-hash == published head-hash)? [Acceptance Criteria, SC-005]

## Scenario Coverage

- [x] CHK035 Is there a scenario covering the genesis (first/empty-workspace) append? [Coverage, US1 Scenario 1, Edge Cases]
- [x] CHK036 Is there a scenario covering a rejected mutation appending nothing? [Coverage, US1 Scenario 3, FR-003]
- [x] CHK037 Is there a scenario covering concurrent mutations keeping the chain linear? [Coverage, US1 Scenario 5, FR-007]
- [x] CHK038 Is there a scenario covering filtered + paginated reads? [Coverage, US2 Scenarios 3-4, FR-010]
- [x] CHK039 Is there a scenario covering an unauthorized read returning a machine-readable error (not 500)? [Coverage, US2 Scenario 5, FR-012]
- [x] CHK040 Is there a scenario covering deep-linking a document activity item into time-travel? [Coverage, US3 Scenario 2, FR-015]
- [x] CHK041 Is there a scenario covering verification reporting `ok: false` with the broken seq? [Coverage, US4 Scenario 3, FR-017]
- [ ] CHK042 Is there a scenario covering the doc-restore mutation specifically (FR-001 lists it but US1's acceptance scenarios cover only create/update/delete/edge/op)? [Gap, US1 Acceptance Scenarios, FR-001]

## Edge Case Coverage

- [x] CHK043 Is the "mutation succeeds but audit append fails" edge case specified with a defined outcome (rollback)? [Edge Case, Edge Cases, FR-008]
- [x] CHK044 Is the empty-workspace read/trust-page behavior specified (empty list with valid envelope; trivially-verified empty chain)? [Edge Case, Edge Cases]
- [x] CHK045 Is the erasure/pseudonymized-actor edge case specified for both the chain (stays verifiable) and the feed (placeholder)? [Edge Case, Edge Cases, FR-021, FR-023]
- [x] CHK046 Is the missing time-travel target version edge case specified (degrade to history view with banner)? [Edge Case, Edge Cases]
- [x] CHK047 Is the pagination-cursor-tampering edge case specified (precise error, never 500)? [Edge Case, Edge Cases]
- [ ] CHK048 Is there a requirement for the verify() behavior on a very large chain (the cap / "verified through seq N" partial result appears only in plan.md, not in any FR or edge case)? [Gap, plan.md Performance Goals, Spec FR-017]
- [ ] CHK049 Is the behavior defined when a filter range (`from`/`to`) is inverted, equal, or out of bounds (distinct from a tampered cursor)? [Gap, Spec FR-010, Edge Cases]
- [ ] CHK050 Is the behavior defined for an audit entry whose `target` entity has since been hard-deleted or is unresolvable when rendered in the viewer/feed (analogous to the missing-version case)? [Gap, Spec FR-013, FR-014]

## Non-Functional Requirements

- [x] CHK051 Is workspace isolation stated as a hard requirement across read/feed/verify (Art. II), not merely a scenario? [NFR, Spec FR-011]
- [x] CHK052 Is the append-only DB enforcement stated as a requirement (reject UPDATE/DELETE at the database layer, Art. V)? [NFR, Spec FR-006]
- [x] CHK053 Is the "exactly-once per mutation, none on retry" idempotency property covered (Art. VI) — does a retried idempotent mutation avoid a second entry? [NFR, Spec FR-001, FR-008, plan.md Constitution Check VI]
- [x] CHK054 Is the `{ data, meta }` envelope + "never a 500 for bad input" error discipline required for all endpoints (Art. IX)? [NFR, Spec FR-009, FR-012, FR-022]
- [x] CHK055 Is the "never blank-screen; banner/boundary on error; 401 → exactly one refresh+retry" UI discipline required (Art. IX)? [NFR, Spec FR-022, SC-009]
- [x] CHK056 Is the actor required to be the server-resolved principal, never client-supplied (Art. III boundary auth)? [NFR, Spec FR-004]
- [ ] CHK057 Are observability requirements (structured logging with request ids, a metrics surface for append/read/verify) stated for these shippable endpoints (constitution: observability not optional)? [Gap, constitution §Security/Operability]
- [ ] CHK058 Are rate-limiting / abuse-control requirements stated for the read endpoints, or explicitly scoped out as logged-in-only (no public/guest surface)? [Assumption, constitution §Security]
- [x] CHK059 Is the hexagonal-boundary requirement honored — projection logic framework-agnostic, audit reached via a port (Art. X)? [NFR, plan.md Constitution Check X, Structure]

## Dependencies & Assumptions

- [x] CHK060 Is the dependency on the existing `AuditService.append/list/verify` (single ledger, no second ledger) stated? [Assumption, Assumptions]
- [x] CHK061 Is the dependency on existing append-only DB triggers stated and the requirement that this epic does not weaken them? [Assumption, Assumptions]
- [x] CHK062 Is the dependency on the existing CRDT history/time-travel endpoints for deep-linking stated? [Assumption, Assumptions]
- [ ] CHK063 Is the assumption that "the sanctioned crypto-shred/pseudonymize mechanism is available but out of scope" reconciled with FR-021's requirement that redaction not break hashes — i.e., does the spec state who owns making redaction hash-preserving? [Assumption, Assumptions, Spec FR-021]
- [x] CHK064 Is the assumption that cursor pagination is keyed on `seq` (stable append-only order) documented? [Assumption, Assumptions, FR-010]
- [ ] CHK065 Is the dependency on epic 041 (real auth replacing the dev-header principal) stated as an assumption that does not block this feature, with the principal-resolution seam called out? [Assumption, Assumptions]
- [ ] CHK066 Is the "live-updating feed deferred / v1 may poll" decision recorded as an explicit scope boundary rather than an open question? [Assumption, Assumptions]

## Ambiguities & Conflicts

- [ ] CHK067 Is there an unresolved ambiguity over whether the activity feed is gated by `audit:read` (FR-011/FR-012) or open to any member (Assumptions) — which one governs? [Conflict, Spec FR-011, FR-012, Assumptions]
- [ ] CHK068 Is there ambiguity in FR-002's "once such actions exist" that defers a normative requirement to an undefined future, making US1's "every privileged admin action" untestable today? [Ambiguity, Spec FR-002]
- [ ] CHK069 Is the term "target entity identifier" unambiguous across heterogeneous targets (node id vs edge id vs doc id + version), or does it need a typed/qualified target definition? [Ambiguity, Spec FR-004, Key Entities]
- [ ] CHK070 Is there a potential conflict between FR-021's "redaction without breaking hashes" and FR-020's "deterministic head-hash re-derivable by an external party" — can an external party with redacted exports still reproduce the head-hash? [Conflict, Spec FR-020, FR-021]

## Notes

- This feature is PLANNED (not yet built); the checklist emphasizes completeness, clarity, and measurability so the spec is implementation-ready.
- `[x]` = the spec already satisfies that requirement-quality question. `[ ]` = a genuine gap/ambiguity/conflict to resolve (feeds the verify pass).
- Recurring themes among the open items: (1) deferred-but-normative scope (FR-002 privileged actions), (2) the feed-authorization conflict (FR-011/12 vs Assumptions), (3) NFRs present in plan.md but absent from the spec's FR/SC (verify() cap, performance, observability), and (4) precise definitions for "version", "plain-language", payload-summary contents, and the action vocabulary.
