# Requirements Quality Checklist: Collaborative Yjs Doc Editor over REST

**Purpose**: Unit-test the REQUIREMENTS for feature 026-web-doc-editor — are they complete, clear, consistent, measurable, and do they cover the scenarios and edge cases? This audits the spec itself (spec.md, supported by plan.md/tasks.md), NOT the shipped code. A checked box means the spec already satisfies the quality question; an unchecked box flags a genuine gap/ambiguity/conflict to feed the verify pass.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is the requirement to mount the editor surface and its route specified? [Completeness, Spec FR-001]
- [x] CHK002 Are the open / edit-commit / poll-merge phases of the collaborative loop each backed by a distinct requirement? [Completeness, Spec FR-002, FR-005, FR-007]
- [x] CHK003 Is the requirement for the empty-document-on-open case specified rather than left implicit? [Completeness, Spec FR-003, Edge Cases]
- [x] CHK004 Is the no-op (zero-length update) edit case captured as a requirement to commit nothing? [Completeness, Spec FR-005]
- [x] CHK005 Are error-handling requirements defined for all three failure modes named (failed open, failed commit, failed poll-pull)? [Completeness, Spec FR-012]
- [ ] CHK006 Are requirements defined for what happens when a malformed or non-decodable base64 op/state is returned by the server (vs. a transport error)? [Gap]
- [ ] CHK007 Is the document-id input validated (empty id, whitespace, non-existent id) with a defined requirement, or only the generic "server returns an error" path? [Gap, Spec FR-002]
- [ ] CHK008 Is the lifecycle of the poll interval (start on open, stop on unmount, restart on doc change) stated as a requirement rather than only in the task list (T012)? [Gap, Spec FR-007]
- [ ] CHK009 Is the requirement to switch/close one document and open another (re-open) specified, or only the first open? [Gap, Spec FR-002]
- [x] CHK010 Is the dependency-isolation requirement (no `pg`/Node `Buffer` in the bundle; source Yjs from the browser entry) stated explicitly? [Completeness, Spec FR-010, FR-011]

## Requirement Clarity

- [x] CHK011 Is the diff-to-op rule quantified ("at most one delete + one insert over a prefix/suffix diff") rather than a vague "minimal op"? [Clarity, Spec FR-004]
- [x] CHK012 Is the poll cadence given a concrete value (1.5s) rather than "near-realtime" alone? [Clarity, Spec FR-007]
- [x] CHK013 Is "MUST NOT clobber the textarea while the user is actively typing" made testable via a concrete predicate (textarea is the active element)? [Clarity, Spec FR-009]
- [ ] CHK014 Is "near-realtime" bounded with a measurable latency/convergence-time expectation, or only by the poll interval? [Ambiguity, Spec §Assumptions]
- [ ] CHK015 Is the client-id format/uniqueness requirement specified (the `web-xxxxxx` id appears only in tasks T011), or left undefined at the spec level? [Ambiguity, Spec FR-005]
- [ ] CHK016 Is the cursor-seeding behavior on `load()` (what `throughSeq` is set to from the server's `DocState.throughSeq`) stated as a requirement, not just in the entity description? [Clarity, Spec FR-003]
- [x] CHK017 Is the base64 encoding mechanism (`btoa`/`atob` over a char-code loop, never Node `Buffer`) specified precisely enough to verify? [Clarity, Spec FR-010]
- [ ] CHK018 Is the bound field clearly scoped — does the spec state exactly one plain-text field named `content`, and is "the body" consistently defined as that field? [Clarity, Spec §Assumptions, Key Entities]

## Requirement Consistency

- [x] CHK019 Is the cursor-advance rule consistent across requirements (commit MUST NOT advance; only pull advances)? [Consistency, Spec FR-006, FR-007]
- [x] CHK020 Do the acceptance scenarios for US1 agree with the functional requirements they exercise (open → load, type → one op, poll → apply)? [Consistency, Spec US1 Scenarios, FR-002/005/007]
- [x] CHK021 Is the "client never hand-authors an op" constraint consistent between the spec, the diff requirement, and the cited Constitution IV? [Consistency, Spec FR-004, FR-005]
- [x] CHK022 Are the api-client method names (`loadDoc`/`commitOp`/`listOps`) and endpoint paths used consistently across requirements, entities, and assumptions? [Consistency, Spec FR-002/005/007, Key Entities]
- [ ] CHK023 Is the "swallow failed poll silently" requirement (FR-012) reconciled with SC-004's "a failed poll never crashes the editor and is retried" — are these one rule or two, and is "no banner spam" measurable? [Consistency, Spec FR-012, SC-004, US2 Scenario 3]

## Acceptance Criteria Quality

- [x] CHK024 Is the success criterion for single-op-per-edit measurable ("exactly one committed op, or zero for a no-op, never a whole-document resend")? [Acceptance Criteria, Spec SC-001]
- [x] CHK025 Is the convergence success criterion expressed as a verifiable invariant with a named test rather than a subjective "stays in sync"? [Acceptance Criteria, Spec SC-002, FR-008]
- [x] CHK026 Is the error-path success criterion quantified ("100% of error paths render a banner and do not blank-screen")? [Acceptance Criteria, Spec SC-004]
- [x] CHK027 Is the bundle-safety success criterion stated as a build-time check (no `pg`/Node-`Buffer` reaching the bundle)? [Acceptance Criteria, Spec SC-005]
- [ ] CHK028 Does SC-002 define the population it claims 100% over (which concurrent-edit shapes — insert/insert, insert/delete, overlapping ranges), or only the single alice/bob empty-doc case? [Ambiguity, Spec SC-002]
- [ ] CHK029 Is SC-003 (fresh session reconstructs full text) given a bound on how many accumulated ops / how large a document it must reconstruct, or is it unscoped? [Gap, Spec SC-003]

## Scenario Coverage

- [x] CHK030 Is the two-session concurrent-edit convergence flow covered by an acceptance scenario? [Coverage, Spec US1 Scenario 4]
- [x] CHK031 Is the fresh-session-opens-existing-doc flow covered by an acceptance scenario? [Coverage, Spec US1 Scenario 6]
- [x] CHK032 Is the poll-while-focused (no-clobber) flow covered by an acceptance scenario? [Coverage, Spec US1 Scenario 5]
- [x] CHK033 Are the failed-open and failed-commit recovery flows each covered by an acceptance scenario? [Coverage, Spec US2 Scenarios 1-2]
- [ ] CHK034 Is a scenario defined for more than two concurrent sessions, or is convergence asserted only for the two-session case? [Gap, Spec US1 Scenario 4]
- [ ] CHK035 Is a scenario defined for a remote merge arriving between local edits (interleaved type/poll), not only the "both type then both pull" ordering? [Gap, Spec US1 Scenario 3-4]

## Edge Case Coverage

- [x] CHK036 Is the empty-document-on-open edge case enumerated with its expected outcome (empty body, not an error)? [Edge Case, Spec §Edge Cases]
- [x] CHK037 Is the no-op edit (identical text / focus churn) edge case enumerated with "commits nothing"? [Edge Case, Spec §Edge Cases]
- [x] CHK038 Is the unpulled-concurrent-peer ordering hazard enumerated and tied to the cursor-advance fix? [Edge Case, Spec §Edge Cases, FR-006]
- [x] CHK039 Are the four diff shapes (insert / delete / replace / clear) each called out as cases the diff must handle? [Edge Case, Spec §Edge Cases, FR-004]
- [ ] CHK040 Is the behavior on rapid successive edits faster than a single op-encode/commit cycle (debounce/coalesce expectations) specified? [Gap]
- [ ] CHK041 Is the behavior when a poll's applied remote op conflicts with unsynced local text while the textarea is focused (the merged-but-not-shown buffer growing) specified beyond "do not clobber"? [Ambiguity, Spec FR-009]

## Non-Functional Requirements

- [x] CHK042 Is the never-blank-screen / banner-or-boundary requirement stated (Constitution IX)? [NFR, Spec FR-012, SC-004]
- [x] CHK043 Is the hexagonal-architecture requirement stated (engine in a framework-agnostic module behind an injectable `DocTransport` port)? [NFR, Spec FR-013, Constitution X]
- [x] CHK044 Is the CRDT-correctness requirement (binary ops over the endpoints, deterministic order-independent merge, named invariant) stated? [NFR, Spec FR-004, FR-008, Constitution IV]
- [x] CHK045 Is workspace isolation / authz explicitly delegated to the server with an assumption recorded, rather than silently omitted? [NFR, Spec §Assumptions, Constitution II/III]
- [ ] CHK046 Are observability requirements (structured logging / metrics for the client surface, e.g. commit/poll failures) addressed or explicitly scoped out? [Gap, Constitution §Observability]
- [ ] CHK047 Is idempotency of a retried commit addressed — does the spec require that a re-sent op produces exactly one effect, or rely solely on Yjs idempotent re-apply? [Gap, Spec FR-006, Constitution VI]
- [ ] CHK048 Is the append-only nature of the underlying `crdt_ops` log acknowledged as an inherited invariant this surface must not violate? [Assumption, Constitution V]

## Dependencies & Assumptions

- [x] CHK049 Is the assumption that the doc op endpoints and api-client wrappers pre-exist (reused unchanged, no new endpoint/method) stated explicitly? [Assumptions, Spec §Assumptions]
- [x] CHK050 Is the dependency on the `@novaflow/crdt/browser` entry (feature 025) and its exported surface documented as an assumption? [Assumptions, Spec §Assumptions, FR-011]
- [x] CHK051 Is the out-of-scope boundary (live WebSocket presence/awareness deferred; backend ws server not built) recorded? [Assumptions, Spec §Edge Cases, §Assumptions]
- [x] CHK052 Is the v1 scope boundary (single plain-text `content` field; rich-text/multi-field/blocks deferred) stated as an assumption? [Assumptions, Spec §Assumptions]
- [ ] CHK053 Is the mobile (React Native) out-of-scope decision recorded in the spec itself, or only in plan.md's Target Platform? [Gap, Spec §Assumptions]

## Ambiguities & Conflicts

- [x] CHK054 Is the named safety invariant unambiguously identified (CONVERGENCE) and tied to a concrete test path? [Ambiguity, Spec §Assumptions, FR-008]
- [ ] CHK055 Does the spec resolve whether a failed commit leaves the local Yjs op applied (FR-012 / US2 Scenario 2 say the local op is already applied locally) consistently with FR-006's "commit does not advance cursor" — i.e. is the re-apply-on-next-pull behavior unambiguous? [Ambiguity, Spec FR-006, FR-012]
- [ ] CHK056 Is "the body" used unambiguously throughout (the single `content` textarea), with no place implying multiple bodies or rich-text? [Ambiguity, Spec FR-002, FR-003, §Assumptions]

## Notes

- Check items off as completed: `[x]`
- Unchecked `[ ]` items carry a `[Gap]` / `[Ambiguity]` / `[Conflict]` / `[Assumption]` marker and surface a genuine under-specification in the spec to feed the verify pass.
- AS-BUILT: this feature is built and merged; every item above audits requirement QUALITY (spec completeness/clarity/consistency), not whether the code runs. A `[ ]` means the spec under-specifies something even where the implementation exists.
- Items are numbered globally (CHK001–CHK056) for stable reference.
