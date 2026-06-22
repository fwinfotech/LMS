# Requirements Quality Checklist: Web Foundation — React 19 + Vite SPA

**Purpose**: Unit-test the REQUIREMENTS for feature 023-web-foundation — are they complete, clear, consistent, measurable, and do they cover all scenarios and edge cases? This checklist evaluates the quality of the spec itself (spec.md, supported by plan.md/tasks.md), NOT the implementation. An unchecked box means the spec under-specifies something, even though the feature is already built.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is the requirement for a single, once-constructed runtime (QueryClient + session store + client) explicit and complete? [Completeness, Spec FR-002]
- [x] CHK002 Are requirements defined for both unauthenticated (sign-in) and authenticated (shell) UI states? [Completeness, Spec FR-004]
- [x] CHK003 Is the cache-purge behavior on workspace switch AND on sign-out each separately required? [Completeness, Spec FR-006, FR-007]
- [x] CHK004 Is the no-op behavior for a same-workspace switch and a redundant sign-out specified as a requirement, not just an edge note? [Completeness, Spec FR-008]
- [x] CHK005 Are loading, empty, and error surfaces required for every view (never blank-screen)? [Completeness, Spec FR-016, FR-017]
- [x] CHK006 Is a requirement present for each of the four view-blocks (Board, Table, Timeline, Calendar)? [Completeness, Spec FR-012, FR-013, FR-014, FR-015]
- [x] CHK007 Is the injectable test runtime (fake Transport) captured as a requirement? [Completeness, Spec FR-019]
- [ ] CHK008 Are requirements defined for sign-in input validation (empty/malformed account id or workspace id)? The sign-in form (FR-005) lacks any stated validation or error behavior on bad input. [Gap, Spec FR-005]
- [ ] CHK009 Is there a requirement covering refetch / staleness / cache TTL behavior for the workspace-scoped query, or is "fetch once" the only stated behavior? [Gap, Spec FR-010]
- [ ] CHK010 Are requirements defined for the 401/auth-failure path on a view query (refresh-and-retry vs. surface error vs. return to sign-in)? The spec defers real refresh to 041 but does not state what the foundation does on a 401 today. [Gap, Spec FR-017, Assumption]
- [ ] CHK011 Is the set of allowed `role` values (and their UI affordance mapping) enumerated as a requirement, or only implied by "role select"? [Gap, Spec FR-005]

## Requirement Clarity

- [x] CHK002b Are the Board status columns enumerated precisely (`open`, `in_progress`, `blocked`, `done`) rather than left vague? [Clarity, Spec FR-012, AS#5]
- [x] CHK012 Are the Table columns named exactly (Title / Status / Priority / Estimate)? [Clarity, Spec FR-013]
- [x] CHK013 Is the query key composition (must include active workspace id) stated unambiguously? [Clarity, Spec FR-010]
- [x] CHK014 Is the `baseUrl` resolution rule (`VITE_API_URL`, default `http://localhost:3100`) specified concretely? [Clarity, Spec FR-003]
- [ ] CHK015 Is the meaning of "PURGES the query cache" defined precisely (clear ALL cache vs. only workspace-scoped keys)? The spec says "purges the cache" but does not bound the scope. [Ambiguity, Spec FR-006, FR-007]
- [ ] CHK016 Is "current month" defined unambiguously for timeline/calendar (UTC vs. local time zone, which clock)? The spec says "current month" without stating the time-zone basis. [Ambiguity, Spec FR-014, FR-015]
- [ ] CHK017 Is "default view" defined as a single concrete route (`/board`) consistently, vs. just "the four views"? [Clarity, Spec FR-009, Edge Cases]
- [ ] CHK018 Is the collection identifier the views read (`tasks`) stated as a requirement, or only mentioned in Assumptions? FR-010/FR-011 say "a collection" generically. [Ambiguity, Spec FR-010, Assumption]

## Requirement Consistency

- [x] CHK019 Do FR-006/FR-007 (purge on switch/sign-out) and FR-008 (no-op on same-workspace switch) remain non-contradictory? [Consistency, Spec FR-006, FR-007, FR-008]
- [x] CHK020 Are the "single shared client path" requirement (FR-011) and the "no parallel query path / no hand-rolled fetch" success criterion (SC-002) mutually consistent? [Consistency, Spec FR-011, SC-002]
- [x] CHK021 Do the view requirements (FR-012–FR-015) consistently delegate computation to `@novaflow/view-blocks` builders rather than restating view-model logic? [Consistency, Spec FR-012, FR-018]
- [x] CHK022 Is the role-is-display-only stance consistent across FR-005, Key Entities, and Assumptions (server is sole authority everywhere)? [Consistency, Spec FR-005, §Assumptions]
- [ ] CHK023 Do the Acceptance Scenarios for timeline/calendar (US1-3 "unscheduled / undated") align with FR-014 ("unscheduled") and FR-015 ("undated") on terminology, or are the terms used interchangeably? [Consistency, Spec FR-014, FR-015, AS US1-3]

## Acceptance Criteria Quality

- [x] CHK024 Are the success criteria measurable rather than vague (e.g., SC-002 "0 parallel query engines and 0 hand-rolled fetch", SC-003 "0% of previous workspace's cached nodes")? [Measurability, Spec SC-002, SC-003]
- [x] CHK025 Is the WORKSPACE-PURGE invariant tied to a measurable outcome (0% cache bleed) and a named test? [Measurability, Spec SC-003, §Assumptions]
- [x] CHK026 Is the no-churn-on-same-workspace outcome measurable (SC-004 "churns 0% of the cache")? [Measurability, Spec SC-004]
- [x] CHK027 Is the no-blank-screen outcome measurable (SC-005 "100% of loading, empty, error paths render an explicit ...")? [Measurability, Spec SC-005]
- [ ] CHK028 Is "the production app builds via Vite" (SC-006) accompanied by an objective acceptance threshold beyond "build passes" (e.g., bundle/module count is descriptive in plan but not a criterion)? [Measurability, Spec SC-006]
- [ ] CHK029 Are the Table sort acceptance criteria (US1-2) measurable for tie-breaking and for the initial sort state? The scenario states header-click toggles direction but not the default sort field/order. [Gap, Spec FR-013, AS US1-2]

## Scenario Coverage

- [x] CHK030 Is the signed-out-on-load scenario covered (sign-in shown, shell not rendered)? [Coverage, Spec AS US2-1, FR-004]
- [x] CHK031 Is the sign-in success scenario (principal established, shell revealed) covered? [Coverage, Spec AS US2-2]
- [x] CHK032 Is the workspace-switch-purges-cache scenario covered with the active workspace updating? [Coverage, Spec AS US2-3]
- [x] CHK033 Is the sign-out scenario (principal cleared, cache purged, return to sign-in) covered? [Coverage, Spec AS US2-4]
- [x] CHK034 Is the four-views-render-same-data scenario covered across Board/Table/Timeline/Calendar? [Coverage, Spec AS US1-1, US1-2, US1-3]
- [ ] CHK035 Is a scenario defined for a node whose `properties.title` is missing/empty (how it renders in each view)? Key Entities ties titles to `properties.title` but no scenario covers the absent-title case. [Gap, §Key Entities]
- [ ] CHK036 Is a scenario defined for non-Task nodes returned by the collection (filtered out, ignored, or shown)? The views "render Task-typed nodes" but the response handling for mixed types is unspecified. [Gap, Spec FR-010, §Key Entities]

## Edge Case Coverage

- [x] CHK037 Is the "render before signed in" edge (no view query runs until workspace context exists) captured? [Edge Case, Spec §Edge Cases, FR-010]
- [x] CHK038 Is the "view query fails" edge (ErrorBanner with typed code+message, no blank screen) captured? [Edge Case, Spec §Edge Cases, FR-017]
- [x] CHK039 Is the "empty result" edge (explicit per-view empty state) captured? [Edge Case, Spec §Edge Cases, FR-016, AS US1-4]
- [x] CHK040 Is the "unknown route / bare path" edge (redirect to `/board`) captured? [Edge Case, Spec §Edge Cases, FR-009]
- [x] CHK041 Is the "no browser navigator / offline flag at import time" edge (runtime constructs the same in jsdom and browser) captured? [Edge Case, Spec §Edge Cases]
- [ ] CHK042 Is an edge case defined for a very large node list (rendering/perf degradation) or is unbounded result size out of scope but unstated? [Gap, Spec FR-010, §Edge Cases]
- [ ] CHK043 Is an edge case defined for tasks whose dates are malformed/out-of-range relative to the current month window (timeline/calendar)? US1-3 covers undated/unscheduled but not invalid dates. [Gap, Spec FR-014, FR-015]

## Non-Functional Requirements

- [x] CHK044 Is the client mirror of tenant isolation (Constitution II) stated as the named invariant with a guard test? [NFR, Spec §Assumptions, SC-003]
- [x] CHK045 Is the authorization stance (server is sole authority; client role is display-only — Constitution III) captured as a requirement? [NFR, Spec FR-005]
- [x] CHK046 Is the API/error discipline (unwrap `.data`, map `{error:{code}}` to typed error, never blank-screen — Constitution IX) reflected in the error requirements? [NFR, Spec FR-017, §Assumptions]
- [x] CHK047 Is the clean/hexagonal "thin presentation over shared packages, no domain logic in components" constraint (Constitution X) stated as a requirement? [NFR, Spec FR-018]
- [ ] CHK048 Are observability requirements (structured logging / error reporting for client-side failures) addressed or explicitly scoped out? The constitution calls observability non-optional for services; the spec is silent on client error telemetry. [Gap, Constitution §Observability]
- [ ] CHK049 Are accessibility requirements (beyond the single `role="alert"` on ErrorBanner noted in tasks) specified for the foundation surfaces? The spec states no a11y requirement. [Gap, Spec FR-016, FR-017]
- [ ] CHK050 Is idempotency/offline-write behavior explicitly scoped out for this read-only foundation, in the spec body (not only inferable from plan)? The spec body does not state the app is read-only; it is only derivable from plan.md. [Ambiguity, Spec §Assumptions]

## Dependencies & Assumptions

- [x] CHK051 Is the reuse of `@novaflow/api-client` (transport/auth/typed client) stated as a dependency/assumption? [Assumption, Spec §Assumptions, FR-018]
- [x] CHK052 Is the reuse of `@novaflow/view-blocks` builders unchanged stated as a dependency/assumption? [Assumption, Spec §Assumptions, FR-018]
- [x] CHK053 Is the dev-header auth stand-in (with WebAuthn/SSO/real token deferred to 041) documented as an assumption? [Assumption, Spec §Assumptions]
- [x] CHK054 Is the no-new-server-route / no-schema-change scope boundary stated as an assumption? [Assumption, Spec §Assumptions]
- [x] CHK055 Are the out-of-scope items (mobile, CSS framework, saved views/filters, arbitrary collections) explicitly enumerated? [Assumption, Spec §Assumptions]
- [ ] CHK056 Is the assumption that the existing `POST /v1/query` route already supports the `tasks` collection stated with a verifiable dependency reference, or is it asserted without a contract pointer? [Assumption, Spec §Assumptions]

## Ambiguities & Conflicts

- [ ] CHK057 Does "establishes a principal" leave ambiguous whether any server round-trip occurs at sign-in, or is it purely client-local until a query runs? [Ambiguity, Spec FR-004, FR-005]
- [ ] CHK058 Is there potential conflict between "the query MUST be disabled until a workspace context exists" (FR-010) and the cache-purge-on-context-change wiring — i.e., does a purge during in-flight query have defined behavior? [Conflict, Spec FR-006, FR-010]
- [ ] CHK059 Does "the role is display-only and gates UI affordances only" leave ambiguous which affordances are gated, given no affordance is enumerated for the foundation? [Ambiguity, Spec FR-005]

## Notes

- Check items off as completed: `[x]`
- A `[ ]` item flags a genuine gap/ambiguity/conflict in the REQUIREMENTS to feed the verify pass (the code may exist; the spec still under-specifies the item).
- Items carry a traceability marker to a real FR-/SC-/§/AS id from this spec or a [Gap]/[Ambiguity]/[Conflict]/[Assumption] marker.
