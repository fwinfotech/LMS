# Requirements Quality Checklist: Identity & Access — Real Auth, API Keys, Members & Roles

**Purpose**: Unit-test the REQUIREMENTS themselves (not the implementation) for completeness, clarity, consistency, measurability, and coverage before this PLANNED feature is built — so the spec is implementation-ready and the trust-spine invariants are unambiguous.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: This checklist evaluates whether the requirements are well-written. An item checked `[x]` means the spec already satisfies that quality bar; an unchecked `[ ]` flags a genuine gap, ambiguity, or conflict to resolve before/while building.

## Requirement Completeness

- [x] CHK001 Are authentication requirements defined for every credential lifecycle stage (register, verify, session issue, expire, refresh, sign-out)? [Completeness, Spec FR-001–FR-005]
- [x] CHK002 Are requirements present for resolving the request principal from BOTH a session and an API key (the two non-dev credential mechanisms)? [Completeness, Spec FR-006, FR-015]
- [ ] CHK003 Is the account registration path itself specified as a requirement (inputs, uniqueness, who may register, first-owner bootstrap), rather than only assumed? [Gap, Spec §Assumptions "Bootstrapping"]
- [ ] CHK004 Are requirements defined for what happens when a credential digest is absent or never set on an `accounts` row (legacy/seeded accounts at the moment real auth turns on)? [Gap, Spec FR-001]
- [x] CHK005 Are API-key requirements complete across the full lifecycle (create, present/resolve, list, revoke, usage metadata)? [Completeness, Spec FR-013–FR-019]
- [x] CHK006 Are member-management requirements complete across list, role-change, remove, invite, and accept? [Completeness, Spec FR-020–FR-023]
- [ ] CHK007 Are requirements defined for invitation states beyond pending/accepted — expiry and revocation — and the behavior on presenting an expired or revoked invite? [Gap, Spec FR-023; Key Entities "Invitation" lists expired/revoked but no FR governs them]
- [ ] CHK008 Is a session-lifetime / expiry value (the "bounded lifetime" in FR-005) specified or explicitly delegated to plan.md with a binding range, rather than left undefined? [Gap, Spec FR-005]
- [ ] CHK009 Are rate-limit thresholds and window sizes specified (or a binding range given) for FR-008, rather than only "rate-limit"? [Gap, Spec FR-008]
- [x] CHK010 Are audit-logging requirements enumerated for the complete set of security-relevant events? [Completeness, Spec FR-029]
- [ ] CHK011 Is there a requirement covering the API-key secret format/prefix and key-rotation (replace without downtime), or is rotation explicitly out of scope? [Gap, Spec FR-013, FR-014]

## Requirement Clarity

- [x] CHK002b Is "non-reversible (salted, hashed)" credential storage stated as a measurable, testable property rather than a vague "secure"? [Clarity, Spec FR-001, FR-014]
- [x] CHK012 Is the effective-ability rule for API keys expressed as a precise, computable formula (ability = role ∩ scopes)? [Clarity, Spec FR-016, FR-019]
- [x] CHK013 Is the "uniform error" requirement for sign-in stated unambiguously (same message AND same code for wrong-secret vs unknown-email)? [Clarity, Spec FR-003, SC-009]
- [ ] CHK014 Is "indistinguishable error for unknown vs. revoked key" defined precisely enough to be testable on BOTH the response body and timing, given the edge case "Timing/enumeration on key lookup"? [Ambiguity, Spec FR-018, §Edge Cases]
- [ ] CHK015 Is "the same uniform error" for sign-in scoped to also cover the rate-limited (`429`) case, or could a `429` leak that the email is valid/throttled? [Ambiguity, Spec FR-003, FR-008]
- [x] CHK016 Is "a role strictly higher than the actor's own authority" defined against the role matrix so "higher" is unambiguous? [Clarity, Spec FR-021, §Assumptions role ordering]
- [ ] CHK017 Is "next request" (when a changed role / revocation takes effect) defined precisely with respect to in-flight requests and any per-request caching window? [Ambiguity, Spec FR-011, SC-004 "no caching window beyond one request"]
- [ ] CHK018 Is the term "active workspace" defined — how the server determines it per request (header, path param, session-bound) — given FR-006 says workspace headers are ignored? [Ambiguity, Spec FR-009, FR-010, FR-012; conflict risk with FR-006 ignoring `x-workspace-id`]
- [x] CHK019 Are the canonical scope values (the `Action` union members) enumerated explicitly so "scope" is concrete? [Clarity, Spec §Assumptions "API-key scopes"]

## Requirement Consistency

- [ ] CHK020 Is the treatment of `x-workspace-id` consistent — FR-006 says ignore all `x-*` headers, yet workspace selection (FR-009/FR-010) must come from somewhere; do the requirements name the trusted source without contradiction? [Conflict, Spec FR-006 vs FR-009/FR-010]
- [x] CHK021 Do the API-key requirements and the Key Entities model agree that a key is a workspace-scoped `node` (not a global credential)? [Consistency, Spec FR-013, Key Entities "ApiKey node"]
- [x] CHK022 Are the `403` (authorized-but-forbidden) vs `401` (unauthenticated/invalid-credential) outcomes used consistently across auth, key, and member requirements? [Consistency, Spec FR-004, FR-018, FR-026, FR-018]
- [x] CHK023 Is the role union used in requirements (`guest|member|org_admin|org_owner|super_admin`) consistent with the gating roles referenced (`member:manage`, `role:manage`)? [Consistency, Spec FR-026, §Assumptions]
- [ ] CHK024 Is last-owner protection consistent across self-demotion (Edge Cases "Self-demotion / self-removal") and FR-025, including the case where the last owner removes themselves? [Consistency, Spec FR-025 vs §Edge Cases]
- [x] CHK025 Do the idempotency requirements consistently name the same set of unsafe writes across the FR and the success criterion? [Consistency, Spec FR-028, SC-010]

## Acceptance Criteria Quality

- [x] CHK026 Are the success criteria measurable and technology-agnostic (percentages, counts, time budgets) rather than implementation-coupled? [Measurability, Spec SC-001–SC-010]
- [x] CHK027 Is the no-escalation property stated as a verifiable invariant ("no header/body value can escalate the resolved role") rather than a generic "secure" claim? [Measurability, Spec SC-002, SC-007]
- [x] CHK028 Is the "secret observable in exactly zero read paths" criterion testable against every list/get response and storage? [Measurability, Spec SC-005]
- [ ] CHK029 Is the SC-003 "under 30 seconds" sign-in budget scoped to what it measures (server response time vs end-to-end human flow) so it is unambiguously testable? [Ambiguity, Spec SC-003]
- [x] CHK030 Is the cross-workspace isolation criterion expressed as a zero-rows invariant verifiable by test? [Measurability, Spec SC-008]
- [ ] CHK031 Does each P1/P2 acceptance scenario have a corresponding measurable success criterion (e.g., is the refresh-once behavior in FR-005 backed by a measurable SC, not only an FR)? [Gap, Spec FR-005 has no dedicated SC]

## Scenario Coverage

- [x] CHK032 Do the user stories cover both the interactive principal (session) and the non-interactive principal (API key)? [Coverage, Spec US1, US3]
- [x] CHK033 Is the membership-backed role-resolution path covered as an independent, testable story? [Coverage, Spec US2]
- [x] CHK034 Are the invite create AND invite accept halves both covered, including acceptance creating exactly one membership? [Coverage, Spec US4 scenarios 5; FR-023, FR-024]
- [ ] CHK035 Is there a scenario covering password/credential CHANGE or reset (post-registration), or is it explicitly deferred? [Gap, Spec US1; FR-001 mentions `credential_updated` only in plan]
- [ ] CHK036 Is there a requirement/scenario for concurrent sessions per account (multiple devices) and selective vs global sign-out? [Gap, Spec FR-004 "the session" is singular]
- [x] CHK037 Is the multi-workspace account (different roles per workspace) scenario covered for role resolution on switch? [Coverage, Spec US2 scenario 5, FR-009]

## Edge Case Coverage

- [x] CHK038 Is the dev-header bypass attempt (headers present, no valid credential → `401`, no principal) specified as a requirement? [Edge, Spec §Edge Cases "Header bypass attempt", FR-006]
- [x] CHK039 Is the replayed-after-revocation case (revoked key / signed-out session rejected immediately) specified? [Edge, Spec §Edge Cases "Replayed key/session after revocation", SC-004]
- [x] CHK040 Is the concurrent role-downgrade-while-session-active case specified (new lower role applies next request)? [Edge, Spec §Edge Cases "Concurrent role change", FR-011]
- [x] CHK041 Is duplicate-membership prevention on invite-to-existing-member specified (no-op or explicit conflict, never a second row)? [Edge, Spec §Edge Cases "Invite to an existing member", FR-024]
- [x] CHK042 Is invite-acceptance-by-a-different-identity specified (single-use, email-bound, cannot mint for another account)? [Edge, Spec §Edge Cases, FR-023]
- [x] CHK043 Is the unknown-scope-at-key-creation case specified to return a typed validation error and never a `500`? [Edge, Spec §Edge Cases "Unknown scope", FR-017, SC-009]
- [ ] CHK044 Is the refresh-token compromise / refresh after sign-out edge case specified (a stale refresh token must not resurrect a revoked session)? [Gap, Spec FR-005, §Edge Cases covers expiry but not revoked-then-refresh]
- [ ] CHK045 Is behavior specified when a key's attached workspace role is later changed or the membership backing it is removed (does the key still resolve, with what role)? [Gap, Spec FR-015, FR-016 — key role attachment vs membership lifecycle is unspecified]

## Non-Functional Requirements

- [x] CHK046 Is workspace-isolation (Art. II) stated as a binding requirement scoping every read/write/query/traverse to the principal's workspace? [NFR, Spec FR-012, SC-008, Constitution Art. II]
- [x] CHK047 Is the authorization rule (a lower role cannot perform a higher-privileged action; server is sole authority) captured as a requirement? [NFR, Spec FR-009, FR-021, FR-030, Constitution Art. III]
- [x] CHK048 Are append-only audit requirements stated (security events append to `audit_log`, never destructive edits)? [NFR, Spec FR-029, Constitution Art. V]
- [x] CHK049 Are idempotency requirements stated for unsafe writes (`Idempotency-Key`, exactly-one-effect)? [NFR, Spec FR-028, SC-010, Constitution Art. VI]
- [x] CHK050 Is the `{ data, meta }` envelope + machine-readable error codes + `/v1` + never-`500`-for-bad-input discipline captured as a requirement? [NFR, Spec FR-027, SC-009, Constitution Art. IX]
- [x] CHK051 Is the single-swap-point seam (`resolvePrincipal`) requirement stated so the credential mechanism is replaceable without touching routes (Art. X)? [NFR, Spec FR-007, Constitution Art. X]
- [ ] CHK052 Are observability requirements (structured logging with request ids, a metrics surface for auth failures / rate-limit trips) stated for this shippable security service, per the constitution? [Gap, Constitution §Security/Operability "Observability is not optional"; no FR covers it]
- [ ] CHK053 Is durability of rate-limit counters and sessions stated as a requirement (persistent/shared store before trusted beyond one instance), not only as a plan assumption? [Gap, Spec §Assumptions "Rate limiting"; Constitution "durable state is durable"]
- [x] CHK054 Is constant-time / non-timing-leaking comparison expressed as a requirement for credential and key verification? [NFR, Spec FR-003, FR-018, §Edge Cases "Timing/enumeration"]

## Dependencies & Assumptions

- [x] CHK055 Are the reused tables and the role matrix explicitly documented as dependencies/assumptions rather than implied? [Assumption, Spec §Assumptions "Existing tables are reused", "workspace_members.role"]
- [x] CHK056 Is the deferral of SSO/SCIM/passkeys to a later epic explicitly recorded so scope is bounded? [Assumption, Spec §Assumptions; Constitution "Ports before runtimes"]
- [ ] CHK057 Is the dependency on rate-limiting infrastructure ("baseline HTTP limiter ... if unavailable ... interim") stated as a firm requirement rather than a conditional that could ship without durable enforcement? [Assumption, Spec §Assumptions "Rate limiting" — conditional language risks under-specification]
- [x] CHK058 Is the assumption that the dev-header path remains only behind an explicit test/dev flag (never resolving a principal in production) stated as a binding constraint? [Assumption, Spec §Assumptions "dev header stand-in is retired", FR-006]
- [ ] CHK059 Is the dependency on PII erasure being handled by the GDPR epic (crypto-shred, never deleting audit rows) reconciled with FR-029's append-only audit so there is no later conflict? [Assumption, Spec §Assumptions "Audit append-only"; Constitution Art. V/VIII]

## Ambiguities & Conflicts

- [ ] CHK060 Is the session transport (cookie vs bearer) deferral to plan.md acceptable for the SPEC, or does it leave acceptance criteria (e.g., CSRF protection for a cookie session) unspecified at the requirement level? [Ambiguity, Spec §Assumptions "Sessions"]
- [ ] CHK061 Does "a request with only the legacy dev headers ... rejected `401`" (SC-001) conflict with the transition allowance that `AUTH_DEV_HEADERS=1` still trusts headers — is the production-vs-test boundary unambiguous in the requirements (not only in plan/tasks)? [Conflict, Spec SC-001 vs §Assumptions "dev header stand-in"]
- [ ] CHK062 Is "API keys are nodes mapped onto the existing Principal" free of ambiguity about whether a key principal has a stable `accountId` (keys have no human account), so audit attribution and `created_by` ownership are well-defined? [Ambiguity, Spec FR-015, Key Entities "Principal { accountId, ... }"]
- [ ] CHK063 Is there a single authoritative definition of which actions are "unsafe writes" requiring `Idempotency-Key`, or could readers disagree (e.g., is role-change idempotent-keyed)? [Ambiguity, Spec FR-028 lists "key create, member add/role-change, invite accept" while §Edge Cases/SC-010 vary]

## Notes

- This feature is PLANNED (status Draft, not yet built); emphasis is on completeness, clarity, and measurability so the spec is implementation-ready before code lands.
- Unchecked items are genuine gaps/ambiguities/conflicts surfaced for the verify pass; checked items are quality bars the spec already meets.
- Most-impactful items to resolve first: CHK018/CHK020 (active-workspace source vs header-ignore), CHK052/CHK053 (observability + durability NFRs missing), CHK062 (API-key principal `accountId` semantics), CHK044/CHK045 (revoked-then-refresh and key-vs-membership lifecycle).
