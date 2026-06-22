# Requirements Quality Checklist: Sharing, Guest Portals & Public Intake

**Purpose**: Unit-test the REQUIREMENTS for feature 055 (sharing/guest/intake/embed) — verify they are complete, clear, consistent, measurable, and cover every scenario and edge case BEFORE implementation begins. This is a quality gate on the spec itself, not a test of code.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: This feature is PLANNED (not yet built). Emphasis is on completeness, clarity, and measurability so the spec is implementation-ready. Items left unchecked `[ ]` surface a genuine gap/ambiguity/conflict to resolve before build.

## Requirement Completeness

- [x] CHK001 Are requirements defined for durable persistence of every share kind with all required columns (workspace, creator, token, kind, scope, expiry, revoked state)? [Completeness, Spec FR-001]
- [x] CHK002 Are requirements defined for the authenticated create/list/read share API surface and its response envelope? [Completeness, Spec FR-002]
- [x] CHK003 Are requirements defined for a principal-less public token resolver covering not-found, revoked, and expired outcomes? [Completeness, Spec FR-005]
- [x] CHK004 Are requirements defined for revocation by both owner and workspace admin, with durability guaranteed? [Completeness, Spec FR-006]
- [x] CHK005 Are requirements defined for the guest comment graph representation (Comment node + `comment_on` edge + attribution + member visibility)? [Completeness, Spec FR-014]
- [x] CHK006 Are requirements defined for intake submission validation, single-node creation, mapped-fields-only writing, and intake-actor attribution? [Completeness, Spec FR-018, FR-019]
- [ ] CHK007 Are requirements defined for WHO may LIST/READ shares and on what basis ("shares the caller is permitted to see" in FR-002 is unquantified — owner only? any workspace member? admins?)? [Gap, Spec FR-002]
- [ ] CHK008 Are lifecycle requirements defined for an existing share — whether scope/expiry/intake-fields are editable post-create (or explicitly immutable), plus retention/cleanup of expired/revoked shares, idempotency keys, and resolve-attempt counters? [Gap, Spec FR-001, FR-006]
- [ ] CHK009 Are requirements defined for the guest-comment BODY size limit, allowed content, and validation, given comment bodies ride CRDT plumbing but no boundary rule is stated? [Gap, Spec FR-014]

## Requirement Clarity

- [ ] CHK010 Is "sufficient entropy to be unguessable" quantified with a concrete minimum (e.g. >=128 bits, fixed encoded length) rather than a subjective adjective? [Ambiguity, Spec FR-001, FR-028]
- [ ] CHK011 Is the per-form / per-source intake rate limit quantified (requests per window, window length) so "configured limit" is testable, or is only its existence required? [Ambiguity, Spec FR-021, SC-006]
- [ ] CHK012 Is the invalid-token-resolution throttle quantified with a rate and a defined "source" identity (IP? token prefix? both), distinct from the intake rate limit? [Ambiguity, Spec FR-028]
- [ ] CHK013 Is "max sizes" for intake submissions quantified (max body bytes, max field length, max JSON nesting depth) so oversized-payload rejection is testable? [Ambiguity, Spec FR-018, §Edge Cases "Intake payload abuse"]
- [ ] CHK014 Is the "marker that it came from intake" on an intake-originated node specified concretely (which property/field, what value) so it is unambiguous to implement and assert? [Ambiguity, Spec FR-019, Key Entities]
- [x] CHK015 Are the distinct machine-readable error codes enumerated explicitly (SHARE_NOT_FOUND/REVOKED/EXPIRED, OUT_OF_SCOPE, INTAKE_CLOSED, RATE_LIMITED, PLAN_REQUIRED, PARSE_ERROR)? [Clarity, Spec FR-005, FR-031]
- [ ] CHK016 Is it unambiguous whether an out-of-scope guest read returns `OUT_OF_SCOPE` or `FORBIDDEN` — the spec lists both with a slash without a deterministic rule? [Ambiguity, Spec FR-013, US2 AS2]

## Requirement Consistency

- [x] CHK017 Is the "scope authority is the server-resolved token row, never client input" rule stated consistently across requirements, edge cases, and assumptions? [Consistency, Spec FR-007, §Edge Cases "Server-side scope authority"]
- [x] CHK018 Is the leak-proof invariant (no out-of-scope / cross-workspace node ever returned) consistent across FR-008/009/010, SC-002, and INV-SHARE-LEAKPROOF? [Consistency, Spec INV-SHARE-LEAKPROOF]
- [x] CHK019 Is "intake is the ONLY anonymous write path" asserted consistently between the requirements and the safety invariants? [Consistency, Spec FR-017, INV-ANON-WRITE-BOUNDED]
- [ ] CHK020 Is the embed plan-entitlement dependency consistent — FR-026/assumptions cite epic 060, but tasks T057 cites "epic 050"; which prior epic actually gates embeds? [Conflict, Spec FR-026 / §Dependencies vs tasks.md T057]
- [x] CHK021 Is the "never a 500 for bad input" rule applied consistently to share, guest, intake, and embed surfaces? [Consistency, Spec FR-004, FR-018, FR-027, FR-031, SC-010]

## Acceptance Criteria Quality

- [x] CHK022 Are success criteria measurable and technology-agnostic (time bounds, 100% leak-free, exactly-once counts)? [Measurability, Spec SC-001 through SC-010]
- [x] CHK023 Does each user story include an explicit Independent Test that demonstrates the slice in isolation? [Acceptance Criteria, Spec US1-US4 Independent Test]
- [ ] CHK024 Is the "under 30 seconds" outcome tied to a defined measurement point (click to link shown? submit to confirmation?) and distinguished from the plan's separate server p95 target? [Ambiguity, Spec SC-001, SC-005]
- [ ] CHK025 Are acceptance criteria defined for WHAT the intake confirmation must contain (reference id? echoed fields?), beyond "a confirmation response"? [Gap, Spec US3 AS, FR-019]

## Scenario Coverage

- [x] CHK026 Do requirements cover the primary flow of every user story (create+resolve+revoke share, guest read+comment, intake submit, embed resolve), including cross-workspace isolation on each public surface? [Coverage, Spec US1-US4, FR-010]
- [ ] CHK027 Are requirements defined for share LIST pagination, ordering, and meta contents when many shares exist? [Gap, Spec FR-002]
- [ ] CHK028 Are requirements defined for the embed snippet's contents/format and how the host page consumes it (iframe? script?), so US4's "copy an embed snippet" is implementable? [Gap, Spec FR-024, US4]
- [ ] CHK029 Is it defined whether a member-created comment (not guest) is in scope, given Key Entities says Comment nodes are "created by guests (and members)" but no member-comment FR/route is specified? [Ambiguity, Spec Key Entities "Comment node"]

## Edge Case Coverage

- [x] CHK030 Are the leak-proof read edge cases specified (edge returned only when BOTH endpoints in scope and out-of-scope endpoint id never revealed; sharer-loses-access → live re-validation, deleted node omitted not 500; empty effective scope rejected as validation, not an open link)? [Edge Case, Spec FR-009, FR-011, FR-004, §Edge Cases]
- [x] CHK031 Are the abuse/race edge cases specified (revocation race: in-flight resolution must not complete with data after durable revoke; token enumeration: throttle and do not distinguish wrong vs revoked/expired; guest comment on now-out-of-scope node: existing stays, no new)? [Edge Case, Spec §Edge Cases, FR-028]
- [ ] CHK032 Are requirements defined for the PRECEDENCE/ordering of outcomes when multiple conditions hold at once (e.g. expired AND its live scope is now empty AND token also unknown) so the returned code is deterministic? [Gap, Spec FR-005, FR-011]
- [ ] CHK033 Are requirements defined to prevent a mapped intake field from setting a reserved/system property name (property-injection via a value that passes type validation but targets a protected key)? [Gap, Spec FR-019, §Edge Cases "no property injection"]

## Non-Functional Requirements

- [x] CHK034 Are tenancy-isolation requirements explicit (every share/intake/counter row carries `workspace_id`; resolver carries it into all downstream reads)? [NFR/Constitution Art. II, Spec FR-001, FR-010]
- [x] CHK035 Are authorization requirements explicit that scope is built only via the leak-proof `ShareScope.forShare` builder and a share can never contain a node the sharer cannot read? [NFR/Constitution Art. III, Spec FR-003]
- [x] CHK036 Are idempotency requirements explicit for the anonymous write path (Idempotency-Key → exactly one node and at most one workflow firing)? [NFR/Constitution Art. VI, Spec FR-022, INV-INTAKE-EXACTLY-ONCE]
- [x] CHK037 Are append-only/audit requirements explicit (one audit entry per share create, revoke, guest comment, intake-created node, embed create, naming actor + scope)? [NFR/Constitution Art. V, Spec FR-029, SC-009]
- [x] CHK038 Are error/envelope-discipline requirements explicit ({ data, meta } envelope, machine-readable codes, no 500 for bad input, no blank screen)? [NFR/Constitution Art. IX, Spec FR-031, SC-010]
- [x] CHK039 Are sandbox-safety requirements explicit for intake-triggered workflows (run only in the existing quota-bound sandbox; runaway killed/quarantined; never starves the request path)? [NFR/Constitution Art. VII, Spec FR-020, SC-007]
- [ ] CHK040 Are observability requirements stated in the SPEC (structured logging with request ids + a metrics surface on the new public routes), or only in tasks.md (T064)? [Gap, Constitution §Operability vs Spec (no FR)]
- [ ] CHK041 Are durability requirements stated as explicit FRs (not only assumptions) that the intake idempotency store and rate-limit counter use a persistent/shared store, never in-memory? [Gap, Spec Assumptions vs FR-021/FR-022]

## Dependencies & Assumptions

- [x] CHK042 Are the prior-epic dependencies (041 token/rate-limit, 042 audit, 050 comments, 056 read-scope, 060 entitlements) explicitly enumerated with what each provides? [Dependencies, Spec §Dependencies on prior epics]
- [ ] CHK043 Is the dependency on epic 043 reconciled — the intro lists "041/043" yet the bulleted dependency list and assumptions sometimes cite only 041; is 043 a hard prerequisite and for exactly what? [Ambiguity, Spec §Dependencies / Assumptions]
- [ ] CHK044 Are the "no expiry by default" and "reserved system/intake actor" decisions elevated from Assumptions into testable requirements (incl. any max allowed expiry, and how the intake actor is provisioned/appears in audit and on nodes)? [Gap, Spec Assumptions, FR-019]
- [ ] CHK045 Is ownership of the durable stores unambiguous — the assumption says this epic provisions its OWN shares/revocation/idempotency/rate tables while §Dependencies leans on epic 056? [Ambiguity, Spec §Dependencies on 056 / Assumptions]

## Ambiguities & Conflicts

- [ ] CHK046 Is the guest identity model defined — does each invite create a distinct guest identity, can one token be shared among several people, and is per-recipient revocation possible? [Ambiguity, Spec FR-012]
- [ ] CHK047 Is it unambiguous whether scope is a static node-id set captured at creation or a live/recomputed set — FR-011 mandates live re-validation while FR-001 stores an "explicit scope"; how do later node additions/moves affect an existing share's reach? [Ambiguity, Spec FR-001 vs FR-011]
- [ ] CHK048 Is it specified whether revoking a share affects already-created intake nodes or guest comments produced under it, or whether those persist independently of the share lifecycle? [Gap, Spec FR-006, FR-014, FR-019]

## Notes

- Check items off as `[x]` when the spec already satisfies the quality question; leave `[ ]` to flag a genuine gap/ambiguity/conflict for the verify pass.
- Items are numbered globally (CHK001+) for stable reference.
- This is a requirements-quality gate: every item interrogates the SPEC, never the implementation.
