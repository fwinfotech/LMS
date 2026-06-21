# Requirements Quality Checklist: Browser-safe `@novaflow/crdt/browser` subpath

**Purpose**: Unit-test the REQUIREMENTS for feature 025-crdt-browser — are they complete, clear, consistent, measurable, and do they cover the relevant scenarios and edge cases? This evaluates the spec itself (spec.md, supported by plan.md/tasks.md), NOT the shipped code. As-built: a `[ ]` means the spec under-specifies something even though the implementation exists.
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is the full set of symbols the browser entry MUST re-export enumerated, not gestured at? [Completeness, Spec FR-002]
- [x] CHK002 Is the single excluded symbol (`PgOpLogStore`) named, and the reason (its `pg`/`@novaflow/database` import) stated? [Completeness, Spec FR-003]
- [x] CHK003 Is the packaging requirement (the `exports["./browser"]` map + `tsup` second entry) specified as a requirement, not left implicit? [Completeness, Spec FR-007, FR-008]
- [x] CHK004 Is a named safety-invariant test mandated by the requirements, with its file path and assertions? [Completeness, Spec FR-009]
- [x] CHK005 Is the "strict subset of the default surface, re-exported from the same modules" constraint captured as a requirement (no forked engine)? [Completeness, Spec FR-004]
- [ ] CHK006 Are version/range requirements for the `engines`/`browserslist`/minimum bundler resolution (Node `exports` subpath support, ESM-only) stated, or is "modern bundler resolves subpath exports" left as an unstated assumption? [Gap]
- [ ] CHK007 Does any requirement constrain that the browser entry add NO new runtime dependency (only `yjs`), or is "no new dependency" stated only in plan.md/tasks.md and never as a spec requirement? [Gap, Spec §Assumptions]
- [ ] CHK008 Is the requirement to keep `browser.ts` in sync with the default entry's safe surface assigned an owner/process, or is "maintenance responsibility" left without a concrete enforcement requirement beyond the one invariant? [Gap, Spec §Assumptions]
- [x] CHK009 Are the load-contract requirements (latest snapshot + ops-since, empty-log returns empty doc with `throughSeq` 0) stated for the browser entry? [Completeness, Spec FR-005, §Edge Cases]

## Requirement Clarity

- [x] CHK010 Is "the full runtime-agnostic CRDT surface" defined by explicit enumeration rather than the vague phrase alone? [Clarity, Spec FR-002]
- [x] CHK011 Is "browser-safe" given a precise, testable meaning (no `pg`/`@novaflow/database` reaching the bundle; `PgOpLogStore` `undefined` on the namespace) rather than left as an adjective? [Clarity, Spec FR-003, SC-001]
- [x] CHK012 Is "deterministic reconstruction" defined concretely as byte-identical content and equal `throughSeq` across two loads (`load == load`)? [Clarity, Spec FR-005, SC-003]
- [ ] CHK013 Is "the union of both edits" defined precisely enough to assert against (e.g. both edits present in the text), or could "union" be read ambiguously for overlapping/concurrent edits at the same offset? [Ambiguity, Spec SC-003, Acceptance Scenario US1-3]
- [ ] CHK014 Is "ZERO references to `pg` / `@novaflow/database`" clarified as a source/namespace property versus a built-bundle byte-level property — i.e. is the verification level (static export check vs. bundle inspection) stated? [Ambiguity, Spec SC-001]
- [x] CHK015 Is the resolution requirement unambiguous about `import` vs `types` targets (`./dist/browser.js` and `./dist/browser.d.ts`) and that `.` stays unchanged? [Clarity, Spec FR-007]

## Requirement Consistency

- [x] CHK016 Do the FR-002 export list, the US1-1 acceptance scenario symbol list, and the tasks T005 re-export list agree on the same set of symbols? [Consistency, Spec FR-002, Acceptance Scenario US1-1]
- [x] CHK017 Is the "exactly one excluded symbol" claim consistent across FR-003, FR-004, the edge cases, and the assumptions (always `PgOpLogStore`, nothing else)? [Consistency, Spec FR-003, FR-004, §Assumptions]
- [x] CHK018 Are the success criteria (SC-001..SC-005) each backed by a corresponding functional requirement, with no SC asserting behavior no FR mandates? [Consistency, Spec §Success Criteria]
- [x] CHK019 Is the "no change to engine semantics / behavior parity with default entry" assumption consistent with FR-005/FR-006, which require the browser entry to behave identically to the server entry? [Consistency, Spec FR-005, FR-006, §Assumptions]
- [ ] CHK020 Do the requirements consistently name the package-manager + bundler resolution path — FR-007 covers Node `exports`, but is there a stated requirement that the web (Vite) and RN bundlers honor it, or is consumer resolution only asserted in SC-004 without a backing FR? [Ambiguity, Spec FR-007, SC-004]

## Acceptance Criteria Quality

- [x] CHK021 Are the acceptance scenarios written in testable Given/When/Then form with observable outcomes? [Acceptance Criteria, Spec §Acceptance Scenarios US1, US2]
- [x] CHK022 Are the success criteria measurable (100% / `undefined` / byte-identical / emitted artifact names) rather than subjective? [Acceptance Criteria, Spec SC-001..SC-005]
- [x] CHK023 Does US2 have an independent, runnable acceptance test (build emits `dist/browser.{js,d.ts}`; consumer resolves runtime + types)? [Acceptance Criteria, Spec §US2 Independent Test, FR-008]
- [x] CHK024 Is the negative criterion (the absence of `PgOpLogStore`) expressed as an explicit acceptance scenario, not just implied? [Acceptance Criteria, Spec Acceptance Scenario US1-2]
- [ ] CHK025 Does SC-005 ("zero regression to existing server-side behavior or the gate") have an observable acceptance check defined, or is "no regression" asserted without a stated baseline to compare against? [Ambiguity, Spec SC-005]

## Scenario Coverage

- [x] CHK026 Is the primary scenario (client imports the browser entry and gets the full engine with no Node dep) covered by a requirement and a scenario? [Coverage, Spec FR-001, Acceptance Scenario US1-1]
- [x] CHK027 Is the caller-injected `OpLogStore` scenario (any conforming store, no Postgres pool) covered? [Coverage, Spec FR-006, Acceptance Scenario US1-5]
- [x] CHK028 Is the two-client concurrent-offline-edit scenario covered with a convergence expectation? [Coverage, Spec FR-005, Acceptance Scenario US1-3, US1-4]
- [x] CHK029 Is the consumer-resolution scenario (real web/mobile consumer resolves runtime + types) covered? [Coverage, Spec SC-004, Acceptance Scenario US2-1]
- [ ] CHK030 Is a React Native bundle treated as a distinct coverage target, or is "browser/RN" collapsed so RN-specific resolution (Metro, no `exports` subpath support historically) is never separately required? [Gap, Spec FR-001]

## Edge Case Coverage

- [x] CHK031 Does the spec address an empty op log on a fresh doc (returns empty doc, `throughSeq` 0, never throws)? [Edge Case, Spec §Edge Cases]
- [x] CHK032 Does the spec address order-independence of Yjs merges on reconstruction (same result regardless of arrival order)? [Edge Case, Spec §Edge Cases]
- [x] CHK033 Does the spec address the leak risk of a future pg-bound symbol added to the default entry but not curated into `browser.ts`? [Edge Case, Spec §Edge Cases]
- [x] CHK034 Does the spec address the mis-import case (consumer importing the default `.` entry in a browser bundle) and state the safety guarantee holds only for `./browser`? [Edge Case, Spec §Edge Cases]
- [ ] CHK035 Is there a stated requirement/edge case for a NEW safe symbol that is silently MISSING from `browser.ts` (the inverse leak — surface drift), beyond noting it "will be missing"? Is detection required, or only acknowledged? [Gap, Spec §Edge Cases]
- [ ] CHK036 Is the snapshot-present load path edge-covered for the browser entry (load applies latest snapshot then ops-since), or does coverage emphasize only the empty-log and ops-only cases? [Gap, Spec FR-005, §Edge Cases]

## Non-Functional Requirements

- [x] CHK037 Is the load-bearing safety property anchored to a named invariant test, per Constitution Principle I / IV (every feature proves one named invariant)? [NFR, Spec FR-009, §Assumptions]
- [x] CHK038 Is the hexagonal-architecture expectation (engine depends on the `OpLogStore` port, the pg adapter isolated and the only omission) reflected in requirements, per Constitution Principle X? [NFR, Spec FR-004, FR-006]
- [x] CHK039 Is CRDT correctness (deterministic, order-independent Yjs merges; binary ops, no hand-invented ops) preserved as a requirement for the browser entry, per Constitution Principle IV? [NFR, Spec FR-005, §Edge Cases]
- [ ] CHK040 Are performance/bundle-size expectations stated (e.g. an upper bound on what the browser entry adds), or explicitly declared out of scope rather than silently omitted? [Gap, Spec §Success Criteria]
- [ ] CHK041 Does the spec note that tenancy isolation, authorization, append-only, idempotency, and `{data,meta}` error discipline are out of scope for this packaging slice (no graph mutation, no route), so their absence is intentional not an omission? Plan.md states this; the spec does not. [Gap, Spec §Requirements]

## Dependencies & Assumptions

- [x] CHK042 Is the assumption that `PgOpLogStore` is the ONLY Node-bound export stated explicitly as an assumption that the requirements rest on? [Assumption, Spec §Assumptions]
- [x] CHK043 Is the assumption that clients supply their own `OpLogStore` (no browser persistence adapter shipped here) stated, with the deferral to consumer 026+? [Assumption, Spec §Assumptions]
- [x] CHK044 Is the dependency relationship to the web doc editor (026) as the consuming feature stated? [Dependency, Spec §User Story 1]
- [x] CHK045 Is `yjs` declared browser-safe and a shared runtime dependency of both entries, as an explicit assumption? [Assumption, Spec §Assumptions]
- [ ] CHK046 Is the assumption that `@novaflow/shared-kernel` (a transitive dependency noted in plan.md) is itself browser-safe stated as a requirement/assumption, or unverified? [Gap, Spec §Assumptions]

## Ambiguities & Conflicts

- [x] CHK047 Is the "hand-curated re-export list (not programmatic omission)" decision recorded as a deliberate, reviewable choice rather than left ambiguous? [Clarity, Spec §Assumptions]
- [ ] CHK048 Could "100% of cases" in SC-001/SC-003 be misread as a runtime statistical claim when it is a static/invariant property — is the sample space defined? [Ambiguity, Spec SC-001, SC-003]
- [ ] CHK049 Is there a latent conflict between "the browser surface is a strict subset of the default surface" (FR-004) and the edge case admitting a new safe symbol may be ADDED to the default entry and be MISSING from browser — i.e. can the subset diverge while the invariant still passes? [Conflict, Spec FR-004, §Edge Cases]

## Notes

- Check items off as completed: `[x]`
- This spec is an as-built backfill of a thin packaging slice; the core surface, exclusion boundary, determinism contract, and named invariant are well specified ([x] items dominate).
- Unchecked items concentrate on consumer-resolution detail (RN/Metro, bundler `exports` support, bundle-size), surface-drift detection beyond the single guarded leak, and a few measurability/scope-statement gaps that live in plan.md but not in spec.md.
</content>
</invoke>
