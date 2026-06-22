# Requirements Quality Checklist: CORS on the Sync-Server for the Browser SPA

**Purpose**: Unit-test the REQUIREMENTS for feature 035-cors-web-api — are they complete, clear,
consistent, measurable, and do they cover the scenarios and edge cases — independent of the (already
shipped) implementation. A `[ ]` item flags a place where the spec under-specifies something, even
though the code exists.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are requirements defined for answering the CORS preflight (OPTIONS) on every route, not just a single path? [Completeness, Spec FR-001, FR-002]
- [x] CHK002 Is the registration-order requirement (CORS first, ahead of decorators/auth/error-handler/routes) stated explicitly? [Completeness, Spec FR-002]
- [x] CHK003 Are the allowed HTTP methods enumerated rather than left implicit? [Completeness, Spec FR-003]
- [x] CHK004 Are the allowed request headers enumerated to match exactly what the client sends? [Completeness, Spec FR-004]
- [x] CHK005 Is a requirement present for exposing the `idempotent-replay` response header to client JS? [Completeness, Spec FR-007]
- [x] CHK006 Is the origin-resolution precedence (explicit config → CORS_ORIGINS → reflect) fully specified across the three branches? [Completeness, Spec FR-009, FR-010, FR-011]
- [x] CHK007 Is the `credentials: false` posture stated as a requirement with its rationale (header-based auth)? [Completeness, Spec FR-008]
- [x] CHK008 Is the preflight cache (`maxAge`) duration specified as a requirement? [Completeness, Spec FR-012]
- [ ] CHK009 Are requirements defined for what HTTP status / body the preflight returns when the resolved origin is NOT in the allowlist (i.e. a disallowed origin)? The spec covers allowed/reflect paths but never states the deny behavior. [Gap]
- [ ] CHK010 Is there a requirement covering whether/how an explicit `origin: false` (deny-all) is honored, given FR-009 says boolean values are used verbatim but no scenario exercises `false`? [Gap, Spec FR-009]
- [ ] CHK011 Are observability requirements (structured log / metric when a cross-origin request is rejected) stated, per the constitution's "observability is not optional for shippable services"? [Gap, Constitution §Security/Operability]

## Requirement Clarity

- [x] CHK010b Is "non-error status" quantified with a measurable threshold (< 300) rather than a vague phrase? [Clarity, Spec SC-001, US1 Acceptance #1]
- [x] CHK012 Is the `maxAge` value given a concrete number (86400s) rather than a relative term like "a day"? [Clarity, Spec FR-012]
- [ ] CHK013 Does FR-009 unambiguously define "verbatim" for every shape of `origin` (string-array, `true`, `false`), or could a reviewer read "allowlist or true/false" as excluding some valid value such as a single string or regex? [Ambiguity, Spec FR-009]
- [ ] CHK014 Is the term "resolved origin" defined once and used consistently — does it mean the echoed request `Origin` (reflection) or the configured allowlist entry, in FR-006 / SC-002? [Ambiguity, Spec FR-006, SC-002]
- [x] CHK015 Is header-name case sensitivity made unambiguous (lowercase header names used consistently across FR-004, acceptance scenarios, and tests)? [Clarity, Spec FR-004]
- [ ] CHK016 Is "the development/test default" given an unambiguous trigger condition (exactly: no explicit `origin` AND no non-empty `CORS_ORIGINS`), or could "dev/test" be read as environment-name-driven? [Ambiguity, Spec FR-011]

## Requirement Consistency

- [x] CHK017 Do the allowed-headers list in FR-004, the Key Entities "Allowed headers", and the acceptance scenarios name the same set? [Consistency, Spec FR-004, Key Entities]
- [x] CHK018 Is the exposed-header set consistent between FR-007, SC-004, and the Key Entities "Exposed header"? [Consistency, Spec FR-007, SC-004]
- [x] CHK019 Are the allowed methods consistent between FR-003 and the Assumptions ("GET/POST/PATCH/DELETE/OPTIONS")? [Consistency, Spec FR-003, §Assumptions]
- [x] CHK020 Is the `credentials: false` ↔ "reflect any origin is safe" linkage stated consistently in FR-008, the Edge Cases, and the Assumptions without contradiction? [Consistency, Spec FR-008, §Edge Cases]
- [ ] CHK021 Does the as-built plan note (env parsing moved into `loadConfig`/`parseOrigins`) stay consistent with FR-010, which still reads `CORS_ORIGINS` "splitting on commas, trimming … dropping empty"? Confirm the spec FR text and plan as-built note do not describe two different parse owners as authoritative. [Consistency, Spec FR-010, plan As-built note]

## Acceptance Criteria Quality

- [x] CHK022 Is each US1 acceptance scenario written in observable Given/When/Then form with concrete header values? [Acceptance Criteria, Spec US1 Acceptance #1-4]
- [x] CHK023 Are the success criteria measurable and free of implementation detail (e.g. SC-001 states a percentage and a status threshold)? [Acceptance Criteria, Spec SC-001..SC-005]
- [x] CHK024 Does each success criterion trace to at least one functional requirement (SC-001→FR-001/005, SC-004→FR-007, SC-005→FR-009/011)? [Acceptance Criteria, Spec SC-001..SC-005]
- [ ] CHK025 Does any acceptance scenario assert the negative case (a request from a disallowed origin is blocked / receives no allow-origin), so SC-002's "100% … for the resolved origin" is bounded? [Gap, Spec SC-002]
- [x] CHK026 Is US2's independent test framed as a pure-function assertion (resolveOrigin) that needs no running server, matching SC-005? [Acceptance Criteria, Spec US2 Independent Test, SC-005]

## Scenario Coverage

- [x] CHK027 Is the primary cross-origin write path (preflight then actual POST with custom headers) covered by a scenario? [Coverage, Spec US1 Acceptance #1-2]
- [x] CHK028 Is the read-back-of-exposed-header path (`idempotent-replay`) covered by a scenario? [Coverage, Spec US1 Acceptance #3]
- [x] CHK029 Is the future-auth path (`authorization` among preflight headers) covered so the bearer-token upgrade is not blocked? [Coverage, Spec US1 Acceptance #4]
- [x] CHK030 Is the operator production-restriction path (explicit allowlist) covered by a scenario? [Coverage, Spec US2 Acceptance #1]
- [ ] CHK031 Is the multi-origin allowlist case (CORS_ORIGINS with two-plus origins, one matching and one not) covered, beyond the single-origin example in US2? [Gap, Spec US2 Acceptance #1]

## Edge Case Coverage

- [x] CHK032 Is the "preflight on a non-existent route no longer 404s" edge case captured? [Edge Cases, Spec §Edge Cases]
- [x] CHK033 Is the "CORS_ORIGINS set but empty/all-blank falls back to reflect" edge case captured with the trim+filter rule? [Edge Cases, Spec §Edge Cases, FR-010]
- [x] CHK034 Is the "request with no Origin (curl/server-to-server) is unaffected" edge case captured? [Edge Cases, Spec §Edge Cases]
- [x] CHK035 Is the cached-preflight behavior (config change takes effect only after maxAge expiry) noted as a consequence? [Edge Cases, Spec §Edge Cases, FR-012]
- [ ] CHK036 Is there an edge-case requirement for an origin that is present but malformed (no scheme, trailing slash, wildcard `*` literal) in CORS_ORIGINS? [Gap, Spec FR-010]

## Non-Functional Requirements

- [x] CHK037 Is the performance expectation stated (no request-path cost beyond header handling; preflight cache reduces chatter)? [NFR, plan §Performance Goals, Spec FR-012]
- [x] CHK038 Is the security tradeoff of reflecting any origin explicitly bounded by `credentials: false` and assigned to the operator for production hardening? [NFR/Security, Spec FR-008, §Assumptions]
- [ ] CHK039 Does the spec state a non-functional requirement that the dev default of reflecting any origin must NOT be the production default (i.e. a deployment safeguard), or is "operator's responsibility" the only control? Per the constitution, public/unsafe surfaces need explicit hardening before shipping. [Gap, Spec §Assumptions, Constitution §Security/Operability]

## Dependencies & Assumptions

- [x] CHK040 Is the header-based-auth (not cookie) assumption stated, and is the `authorization` pre-allow tied to the future bearer-token migration? [Assumptions, Spec §Assumptions, FR-004]
- [x] CHK041 Is the assumption that allowed methods/headers are fixed to current usage (broadening is out of scope) recorded so future routes know to revisit it? [Assumptions, Spec §Assumptions]
- [x] CHK042 Is the assumption that `idempotent-replay` is the only header needing cross-origin exposure recorded? [Assumptions, Spec §Assumptions, FR-007]
- [x] CHK043 Is the scope confinement ("only apps/sync-server; no package/schema/route/client change") stated as an explicit assumption/constraint? [Assumptions, Spec §Assumptions, plan §Constraints]
- [x] CHK044 Is the "no invariant test of its own" decision justified against the constitution's invariant-first rule (no graph/tenancy/authz/idempotency/append-only data path created)? [Assumptions, Spec §Assumptions, plan Constitution Check]

## Ambiguities & Conflicts

- [ ] CHK045 Is there a latent conflict between "reflect any origin" (FR-011) plus exposing `idempotent-replay` (FR-007) and the constitution's idempotency intent — does the spec confirm exposing a replay-signal header to any origin leaks no tenant-scoped data? [Conflict, Spec FR-007, FR-011, Constitution §VI]
- [ ] CHK046 Does FR-009 ("explicit origin overrides the environment") conflict with the as-built note that on `main` resolution delegates to `loadConfig().corsOrigins` — is it unambiguous that an explicit `config.origin` still bypasses `loadConfig` entirely? [Ambiguity, Spec FR-009, plan As-built note]
- [x] CHK047 Are the requirements free of internal contradiction on the maxAge/cache implication (caching is desired AND the day-long staleness on config change is accepted)? [Consistency, Spec FR-012, §Edge Cases]

## Notes

- Check items off as completed: `[x]` means the spec already satisfies that quality question.
- A `[ ]` item surfaces a genuine gap/ambiguity/conflict in the REQUIREMENTS, to be resolved in a verify pass — not a code defect.
- This is an as-built spec for a shipped feature; items still evaluate requirement quality, not implementation behavior.
</content>
</invoke>
