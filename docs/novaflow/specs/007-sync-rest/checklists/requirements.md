# Requirements Quality Checklist: Graph, NovaQL & CRDT HTTP Routes

**Purpose**: Unit-test the REQUIREMENTS for feature 007-sync-rest (as-built) — verify the spec's
requirements are complete, clear, consistent, measurable, and cover every scenario/edge case, before
trusting them as the contract for the HTTP boundary. This checklist evaluates the requirements
themselves, not the shipped code.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is every advertised HTTP route (`POST/GET/PATCH/DELETE /v1/nodes(/:id)`, `/impact`, `/edges`, `/query`, `/docs/:docId(/ops)`) backed by an explicit functional requirement? [Completeness, Spec FR-001..FR-012]
- [x] CHK002 Are the request body shape and required fields specified for each write route? [Completeness, Spec FR-001, FR-003, FR-006, FR-007, FR-010, FR-015]
- [x] CHK003 Are the success status codes (201 create, 200 read, 204 delete) stated per route rather than left to convention? [Completeness, Spec FR-001..FR-004, FR-010]
- [ ] CHK004 Are response body shapes for read routes specified beyond `data.nodes` — e.g. does FR-007 enumerate the "aggregates/etc." it hand-waves, or list/pagination metadata for `/v1/query` and `/v1/docs/:docId/ops` results? [Gap, Spec FR-007, FR-012]
- [ ] CHK005 Are listing/pagination requirements defined for any collection route (no `GET /v1/nodes` list, no bound on `/v1/docs/:docId/ops` result size)? [Gap, Spec §Functional Requirements]
- [ ] CHK006 Is a requirement stated for the `meta` half of the envelope (what fields it carries, e.g. request id) rather than only the `data`/`error` halves? [Gap, Spec FR-016]
- [x] CHK007 Is the workspace-scoping source-of-truth requirement (workspaceId from principal, never the body) stated explicitly and not merely implied? [Completeness, Spec FR-001, FR-014]
- [ ] CHK008 Is there a requirement covering the response/idempotency behavior on a retried unsafe write (`POST /v1/edges`, `/v1/docs/:docId/ops`), given the constitution mandates `Idempotency-Key` on unsafe writes? [Gap, Constitution VI; Spec FR-006, FR-010]
- [ ] CHK009 Are observability requirements (structured logging with request id, metrics surface) stated for these routes, as the constitution requires for shippable services? [Gap, Constitution §Security/Operability]

## Requirement Clarity

- [x] CHK010 Is "soft-delete" defined unambiguously (returns 204, subsequent GET → 404) rather than left to interpretation? [Clarity, Spec FR-004, §Acceptance Scenario US1.3]
- [x] CHK011 Is the base64 encoding/decoding boundary for CRDT ops stated precisely (encoded out, decoded in, binary end-to-end)? [Clarity, Spec FR-017]
- [x] CHK012 Is the default for an omitted/non-numeric `?since` quantified (defaults to `0`) rather than vaguely "handled"? [Clarity, Spec FR-012, §Edge Cases]
- [ ] CHK013 Is "merge-update" for `PATCH /v1/nodes/:id` precise about merge semantics — does setting a property to `null`/absent clear it, deep-merge, or shallow-merge? [Ambiguity, Spec FR-003]
- [ ] CHK014 Is "type-validated properties" defined with a pointer to where the type schema / defaults (e.g. `status: "open"`) are authored, or is the validation contract left implicit? [Ambiguity, Spec FR-001, FR-003]
- [ ] CHK015 Is the impact result shape ("upstream / downstream / cycles") specified with field names and whether each is a node list or id list? [Clarity, Spec FR-005, §Key Entities Impact result]
- [ ] CHK016 Is `docId` clearly specified as caller-supplied/free-form vs. server-validated — i.e. is there any format, ownership, or existence requirement on the path `docId`? [Ambiguity, Spec FR-010, FR-011, §Assumptions]
- [x] CHK017 Is `me()` resolution defined concretely (resolves to the calling principal's identity via the query context) rather than "the current user"? [Clarity, Spec FR-008, §Acceptance Scenario US2.2]

## Requirement Consistency

- [x] CHK018 Do the functional requirements, acceptance scenarios, and edge cases agree on the 404 outcome for absent/cross-workspace ids (no spot says 403)? [Consistency, Spec FR-002, §Edge Cases, SC-002]
- [x] CHK019 Are the error codes used consistently across spec sections (`VALIDATION_FAILED` for body, `PARSE_ERROR` for NovaQL, `NOT_FOUND`, `UNAUTHORIZED`)? [Consistency, Spec FR-009, FR-015, FR-016, §Edge Cases]
- [x] CHK020 Is the "never a 500 for bad input" rule stated consistently in both functional requirements and success criteria? [Consistency, Spec FR-009, FR-015, SC-004]
- [ ] CHK021 Is the cross-workspace query outcome consistent — FR-014/SC-002 say "empty node set," but does any requirement also cover cross-workspace `POST /v1/edges` (linking W's node from V) or cross-workspace doc ops, or is isolation only spelled out for nodes/queries? [Consistency, Spec FR-006, FR-010, FR-014, SC-002]
- [x] CHK022 Does the registration-guard requirement (routes only mounted when a pool is present) align with the stated assumption that a pool-less app exposes only `/v1/health`? [Consistency, Spec FR-018]

## Acceptance Criteria Quality

- [x] CHK023 Are the success criteria measurable and outcome-oriented (e.g. "100% of cross-workspace attempts denied," "0% return a 500") rather than implementation steps? [Acceptance Criteria, Spec SC-002, SC-003, SC-004]
- [x] CHK024 Is the CRDT round-trip success criterion verifiable (decode base64 state → fresh Yjs doc reproduces committed content exactly)? [Acceptance Criteria, Spec SC-005, §Acceptance Scenario US3.2]
- [ ] CHK025 Is SC-006 ("ships gate-green") an objective acceptance criterion for the feature's requirements, or a process/CI gate that doesn't test a product requirement? [Ambiguity, Spec SC-006]
- [ ] CHK026 Do acceptance scenarios specify the expected `error.message`/`details` content for failure cases, or only the `error.code` and status? [Gap, Spec §Acceptance Scenarios US1.5, US2.3]
- [x] CHK027 Does each P1/P2 user story carry an Independent Test that exercises its routes end-to-end over `/v1`? [Acceptance Criteria, Spec §US1/US2/US3 Independent Test]

## Scenario Coverage

- [x] CHK028 Is the full node lifecycle (create → read → patch → link → impact → soft-delete → 404) covered by a primary scenario? [Coverage, Spec §Acceptance Scenarios US1.1-US1.4]
- [x] CHK029 Is the NovaQL happy path (filtered query returns exactly the matching nodes, workspace-scoped) covered? [Coverage, Spec §Acceptance Scenarios US2.1, US2.4]
- [x] CHK030 Is the CRDT catch-up scenario (`?since=N` returns ops with `serverSeq > N` in order) covered? [Coverage, Spec §Acceptance Scenario US3.3, FR-012]
- [ ] CHK031 Is concurrent/conflicting CRDT commit behavior covered (two clients committing ops to the same `docId`), given Constitution IV requires deterministic, order-independent merges? [Gap, Constitution IV; Spec §US3]
- [ ] CHK032 Is an edge-creation failure scenario specified (e.g. `POST /v1/edges` where `from`/`to` does not exist or the edge type is invalid) — FR-006 says the service "enforces" it but no scenario states the resulting status/code? [Gap, Spec FR-006]

## Edge Case Coverage

- [x] CHK033 Is the unauthenticated-request edge case (no resolvable principal → 401 before handler logic) explicitly covered? [Edge Case, Spec §Edge Cases, FR-013, SC-003]
- [x] CHK034 Is the malformed-body edge case (missing required field / unknown top-level property under `additionalProperties: false` → 422) covered? [Edge Case, Spec FR-015, §Edge Cases]
- [x] CHK035 Is the empty-document edge case (`GET /v1/docs/:docId` on a never-written doc → initial state, `throughSeq` 0, not 404) covered? [Edge Case, Spec §Edge Cases]
- [ ] CHK036 Are oversized/abusive-input edge cases bounded (max body size, max NovaQL query length/complexity, max op payload) given CRDT ops and queries are arbitrary-size inputs? [Gap, Spec §Edge Cases]
- [ ] CHK037 Is the behavior for a well-formed-but-undecodable base64 `op` (valid base64, invalid Yjs update) specified, distinct from a missing/non-base64 `op`? [Gap, Spec FR-010, FR-017]
- [ ] CHK038 Is a role-based authorization edge case in scope — does a requirement state that `x-role` is NOT trusted for action gating in 007 (vs. silently honored), making the coarse-authz boundary explicit? [Ambiguity, Spec §Assumptions; Constitution III]

## Non-Functional Requirements

- [x] CHK039 Is the workspace-isolation safety property named and assigned an invariant (API-TENANT-SCOPE) rather than left as an undertested assumption? [NFR, Spec §Assumptions, SC-002; Constitution II]
- [ ] CHK040 Are performance/latency expectations stated as requirements (the plan says "no per-feature perf target") — is "thin passthrough, don't regress" a measurable requirement or an unverifiable aspiration? [Gap, Spec §Success Criteria; plan Performance Goals]
- [ ] CHK041 Are rate-limiting/abuse-control requirements addressed or explicitly deferred for these routes, given the constitution flags it for exposed surfaces? [Gap, Constitution §Security; Spec §Functional Requirements]

## Dependencies & Assumptions

- [x] CHK042 Is the dependency on already-built domain packages (004 graph-core, 005 novaql, 006 crdt, 003 platform) stated as an explicit assumption rather than hidden? [Assumption, Spec §Assumptions]
- [x] CHK043 Is the dev/test header auth stand-in documented as a swappable assumption (resolved in 003's `onRequest` hook, routes read only via `requirePrincipal`) so real auth can replace it without touching routes? [Assumption, Spec §Assumptions, §Key Entities Principal]
- [x] CHK044 Is the reuse of the platform error handler / status mapping / idempotency middleware (003) stated as a dependency rather than re-specified here? [Assumption, Spec §Assumptions]
- [ ] CHK045 Is the assumption that document-level RBAC and per-node ownership are out of scope reconciled against Constitution III's NON-NEGOTIABLE RBAC — i.e. is the deferral explicit and bounded, not an unflagged gap? [Assumption, Spec §Assumptions; Constitution III]

## Ambiguities & Conflicts

- [ ] CHK046 Is there a conflict between FR-007's open-ended result ("aggregates/etc. as produced by the executor") and SC-001/SC-004's promise of a stable, typed envelope — i.e. is the query response contract pinned or executor-defined? [Conflict, Spec FR-007, SC-001]
- [ ] CHK047 Is the `id?` accepted by `POST /v1/nodes` (client-supplied id) unambiguous about collision handling — what happens when a caller supplies an id that already exists in the workspace? [Ambiguity, Spec FR-001]
- [x] CHK048 Is the scope boundary ("adds no domain logic — it wires and guards") stated clearly enough to prevent requirement creep into the domain packages? [Clarity, Spec §User Scenarios intro, §Assumptions]

## Notes

- Check items off as resolved: `[x]`. Unchecked `[ ]` items flag a genuine [Gap]/[Ambiguity]/[Conflict] in the requirements (these feed the verify pass).
- As-built: the code for 007 exists and is gate-green; an unchecked item means the SPEC under-specifies the requirement, not that the feature is broken.
- Highest-risk gaps for this HTTP-boundary feature: undefined query/list response & pagination contract (CHK004/CHK005), idempotency on unsafe writes (CHK008), observability (CHK009), input bounding/abuse controls (CHK036/CHK041), and concurrent CRDT merge coverage (CHK031).
