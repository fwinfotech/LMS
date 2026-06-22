# Requirements Quality Checklist: API Platform — Fastify sync-server, error envelope, request context & idempotency

**Purpose**: Unit-test the REQUIREMENTS of feature 003-api-platform — are they complete, clear, consistent, measurable, and do they cover the scenarios/edge cases? This checklist evaluates the spec text itself (not the shipped code); an unchecked box means the spec under-specifies something even though the feature is already built.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is the platform `buildApp(deps)` factory's full responsibility set (context, error mapping, idempotency, health) enumerated as a requirement? [Completeness, Spec FR-001]
- [x] CHK002 Are requirements defined for every error class the handler must map (domain, validation, sub-500 framework, unexpected, not-found)? [Completeness, Spec FR-006, FR-007, FR-008, FR-009, FR-010]
- [x] CHK003 Is the idempotency claim/finalize/release lifecycle specified for all three outcomes (win claim, lost-but-finalized, lost-while-in-flight)? [Completeness, Spec FR-012, FR-013, FR-014]
- [x] CHK004 Is the no-op condition for idempotency (non-POST, missing key) stated as a requirement rather than left implicit? [Completeness, Spec FR-015]
- [x] CHK005 Is the persistence requirement for idempotency state (versioned migration, table registration, truncate order) captured? [Completeness, Spec FR-016]
- [ ] CHK006 Are requirements defined for the lifecycle/expiry of `idempotency_keys` rows that finalize successfully (TTL, cleanup, unbounded growth)? [Gap]
- [ ] CHK007 Is there a requirement covering what `meta` MAY/MUST contain beyond the default `{}` (e.g. request id, pagination), or is `meta` left fully open with no contract? [Gap, Spec §Key Entities — Response envelope]
- [ ] CHK008 Is a requirement defined for behaviour when the idempotency database write itself fails (claim INSERT or finalize UPDATE errors) mid-request? [Gap, Spec FR-011, FR-012]
- [x] CHK009 Is the `/v1` versioning requirement applied to all routes, not just health? [Completeness, Spec FR-017]
- [ ] CHK010 Are requirements stated for which HTTP methods other than POST are considered "unsafe writes" (PUT/PATCH/DELETE), given the constitution scopes idempotency to all unsafe writes but FR-011/FR-015 only name POST? [Gap, Spec FR-011, FR-015; Constitution Art. VI]

## Requirement Clarity

- [x] CHK011 Is the exact success envelope shape unambiguously specified (`{ data, meta }`, `meta` default `{}`)? [Clarity, Spec FR-005, §Key Entities]
- [x] CHK012 Is the exact error envelope shape and the omission rule for `details` when absent specified precisely? [Clarity, Spec FR-006, §Edge Cases]
- [x] CHK013 Is the principal resolution rule (both account+workspace present → object; otherwise `null`; role defaults to `'member'`) stated with no ambiguity? [Clarity, Spec FR-002]
- [x] CHK014 Is the in-flight vs finalized distinction defined by a concrete, testable rule (`status >= 200` = finalized, `status = 0` = in-flight)? [Clarity, Spec FR-013, §Key Entities — idempotency_keys]
- [x] CHK015 Are the `idempotent-replay` header values enumerated explicitly (`true`, `in-progress`) rather than described loosely? [Clarity, Spec FR-013, FR-014]
- [ ] CHK016 Is "sub-500 framework error" precise about which `statusCode` values qualify — does it include the case where `statusCode` is undefined or `>= 500` but non-domain (FR-008 says "defined value below 500", FR-009 says "remaining")? [Ambiguity, Spec FR-008, FR-009]
- [ ] CHK017 Is the meaning of "byte-identical"/"verbatim" replay (SC-003, FR-013) clarified for response headers vs body only, given finalize stores only the JSON body? [Ambiguity, Spec FR-013, SC-003]
- [x] CHK018 Is the `'global'` workspace fallback for the key namespace defined precisely (used only when no principal resolved)? [Clarity, Spec FR-015, §Edge Cases]

## Requirement Consistency

- [x] CHK019 Do the functional requirements and acceptance scenarios agree on the validation-failure status code (422 / VALIDATION_FAILED) across FR-007, US1 scenario 4, and SC-002? [Consistency, Spec FR-007, US1-AS4, SC-002]
- [x] CHK020 Do the not-found requirements agree across the unknown-route scenario, the edge case, and FR-010 (always 404 NOT_FOUND envelope)? [Consistency, Spec FR-010, US1-AS3, §Edge Cases]
- [x] CHK021 Is the in-flight duplicate outcome (409 CONFLICT, `idempotent-replay: in-progress`, zero effect) consistent across FR-014, US2 scenario 3, and SC-005? [Consistency, Spec FR-014, US2-AS3, SC-005]
- [x] CHK022 Is the mutable-table decision for `idempotency_keys` stated consistently and reconciled against the append-only Article V tables (no contradiction)? [Consistency, Spec FR-016, §Assumptions]
- [ ] CHK023 Does the constitution's "Idempotency-Key on unsafe writes" (covering link/enroll edges, connector sync, webhooks, payments) conflict with the spec scoping idempotency to POST only, or is the narrowing explicitly justified? [Conflict, Spec FR-011; Constitution Art. VI, IX]

## Acceptance Criteria Quality

- [x] CHK024 Are the success criteria expressed as measurable outcomes (percentages / exact counts) rather than vague goals? [Measurability, Spec SC-001..SC-005]
- [x] CHK025 Is the exactly-once outcome tied to a named, observable invariant test rather than asserted abstractly? [Measurability, Spec SC-003, §Assumptions]
- [x] CHK026 Is the "single auth seam" criterion stated in a verifiable form (swapping touches exactly one file, no route code)? [Measurability, Spec SC-006]
- [ ] CHK027 Is SC-007 ("80 tests passing") a durable acceptance criterion or a brittle snapshot that will drift as the repo grows — is the intended invariant (suite green incl. EXACTLY-ONCE) separable from the literal count? [Ambiguity, Spec SC-007]
- [x] CHK028 Does each P1 user story carry an Independent Test that maps to its acceptance scenarios? [Acceptance Criteria Quality, Spec US1, US2]

## Scenario Coverage

- [x] CHK029 Is the primary success path (health → success envelope) covered by an acceptance scenario? [Coverage, Spec US1-AS1]
- [x] CHK030 Are both the distinct-keys-independent and same-key-replay flows covered as separate scenarios? [Coverage, Spec US2-AS1, US2-AS2]
- [x] CHK031 Is the no-op path (POST without key / non-POST) covered by an acceptance scenario? [Coverage, Spec US2-AS5]
- [ ] CHK032 Is there a scenario for a principal-bearing request whose idempotency claim is correctly scoped to the caller's `workspaceId` (tenancy isolation across two workspaces using the SAME key)? [Gap, Spec FR-015; Constitution Art. II]

## Edge Case Coverage

- [x] CHK033 Is the repeated/array `Idempotency-Key` header edge case specified (first value used, not rejected)? [Edge Case, Spec §Edge Cases]
- [x] CHK034 Is the "app built without a pool" degraded mode (health + error handler work, idempotency skipped) specified? [Edge Case, Spec §Edge Cases, FR-001]
- [x] CHK035 Is the non-2xx-handler claim-release path specified so a key can be cleanly retried? [Edge Case, Spec FR-012, US2-AS4]
- [ ] CHK036 Is the edge case of a claimed-but-crashed request (process dies before finalize OR release, leaving a stale in-flight row) addressed — would all subsequent retries get 409 forever? [Gap, Spec FR-012, FR-014]
- [ ] CHK037 Is the edge case of an oversized or non-serializable response body (JSON the `response jsonb` column cannot store) handled in the requirements? [Gap, Spec FR-012]

## Non-Functional Requirements

- [x] CHK038 Is tenancy isolation of the idempotency namespace stated as a requirement (claims scoped by `workspace_id`, same key in two workspaces independent)? [NFR/Tenancy, Spec FR-015; Constitution Art. II]
- [x] CHK039 Is the durability requirement explicit (state in Postgres, shared across instances, no in-memory map)? [NFR/Durability, Spec §Assumptions; Constitution Security]
- [x] CHK040 Is the "never leak internals on 500" requirement stated (generic INTERNAL, original logged server-side)? [NFR/Security, Spec FR-009]
- [ ] CHK041 Are observability requirements (structured logging with request ids, metrics surface) defined for this platform, or only deferred — and is the deferral acceptable given the constitution calls observability "not optional for shippable services"? [Gap/Assumption, Spec §Assumptions; Constitution Operability]
- [ ] CHK042 Are rate-limiting / abuse-control requirements for the eventual public/unsafe surfaces specified or explicitly out of scope here, given the constitution requires them before such surfaces ship? [Assumption, Spec §Assumptions; Constitution Security]
- [ ] CHK043 Is authorization (role gating) deferral stated as a requirement boundary — this feature resolves a role but defines no requirement that any action checks it? [Assumption, Spec FR-002; Constitution Art. III]

## Dependencies & Assumptions

- [x] CHK044 Is the dependency on the pre-existing `@novaflow/shared-kernel` envelope/error helpers documented as an assumption? [Dependencies, Spec §Assumptions]
- [x] CHK045 Is the dev-header-only nature of the auth stand-in (replaced by real WebAuthn/SSO behind the same seam) recorded as an assumption? [Assumptions, Spec FR-003, §Assumptions]
- [x] CHK046 Is the scope boundary (only `/v1/health` ships; graph/CRDT/NovaQL routes deferred to 007) stated explicitly? [Dependencies, Spec §Assumptions]
- [x] CHK047 Is the DB-test skip behaviour when `TEST_DATABASE_URL` is unset documented as a dependency/assumption? [Assumptions, Spec §Assumptions]

## Ambiguities & Conflicts

- [ ] CHK048 Is it unambiguous whether the dev header stand-in trusting a client-supplied `x-role` conflicts with the constitution's "roles load from membership, not a client-supplied header" — is the dev-only carve-out stated as a requirement, not just an assumption? [Conflict, Spec FR-002; Constitution Security]
- [x] CHK049 Is the no-principal idempotent-POST path (`workspace_id = 'global'`) unambiguous about not colliding across distinct anonymous callers vs being an accepted dev/anon tradeoff? [Ambiguity, Spec §Edge Cases, FR-015]
- [x] CHK050 Is the named safety invariant (EXACTLY-ONCE) stated once, consistently, across spec, plan, and tasks with no competing invariant claim? [Consistency, Spec §Assumptions, SC-003]
