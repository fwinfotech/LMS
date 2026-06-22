# Requirements Quality Checklist: Temporal Graph — Time-Travel, Diff & Non-Destructive Restore

**Purpose**: Unit-test the REQUIREMENTS for feature 011-temporal — are they complete, clear, consistent, measurable, and do they cover the scenarios and edge cases? This evaluates the spec itself (not the shipped code), even though the feature is built (as-built). An unchecked item flags a place where the spec under-specifies, even where the implementation already exists.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is the as-of-version reconstruction primitive defined with a precise inclusion rule (`server_seq <= version`)? [Completeness, Spec FR-001]
- [x] CHK002 Is the snapshot load-path optimization specified, including the fallback when no usable snapshot exists? [Completeness, Spec FR-002]
- [x] CHK003 Is the no-op restore case (target text equals current) given an explicit requirement rather than left to implementation? [Completeness, Spec FR-008]
- [x] CHK004 Are the HTTP routes enumerated (history, as-of, restore) with their `/v1` prefix and response shapes? [Completeness, Spec FR-011, FR-014]
- [x] CHK005 Is the authentication requirement stated for every temporal route, with the extra `node:update` gate isolated to restore? [Completeness, Spec FR-012]
- [x] CHK006 Is the restore request-body validation requirement defined (field types, required fields, `additionalProperties: false`)? [Completeness, Spec FR-013]
- [ ] CHK007 Are requirements defined for the as-of and history routes' request validation (e.g. a non-numeric `:version` path param), or only for the restore body? [Gap, Spec FR-013]
- [ ] CHK008 Is there a requirement covering the behavior when `:docId` refers to a non-existent document (vs. an empty-history document)? [Gap, Spec §Edge Cases]
- [ ] CHK009 Are tenancy/visibility requirements stated for the read routes — can a principal read history/as-of state for a doc in another workspace, or one they cannot see (Constitution II/III)? [Gap, Spec FR-012]
- [ ] CHK010 Is a requirement defined for whether `diffTextDoc`/`diffListDoc` are exposed over HTTP, or are diffs intentionally service-only? [Ambiguity, Spec FR-005, FR-006]
- [ ] CHK011 Is the `name` (field) parameter for restore/diff given a requirement covering an unknown or non-text/non-list field name? [Gap, Spec FR-005, FR-006, FR-007]
- [x] CHK012 Is the dependency on the server-assigned `created` column made an explicit requirement (StoredOp + store select on append/listOps)? [Completeness, Spec FR-010]

## Requirement Clarity

- [x] CHK013 Is "as-of a version" unambiguously quantified as "state after applying every op with `server_seq <= version`" rather than a vague "historical state"? [Clarity, Spec FR-001]
- [x] CHK014 Is the timestamp-selection rule stated precisely (highest `server_seq` whose `created <= T`)? [Clarity, Spec FR-003]
- [x] CHK015 Is the list diff's comparison semantics defined unambiguously (set-style by value, objects by canonical JSON, not positional)? [Clarity, Spec FR-006, §Assumptions]
- [x] CHK016 Is the `changed` boolean for the text diff defined by an exact predicate (`before !== after`) rather than a fuzzy "is different"? [Clarity, Spec FR-005]
- [ ] CHK017 Is the timestamp format requirement ("ISO-8601") precise enough to be testable — is timezone/offset handling (UTC vs. local, `Z` suffix) specified for `asOfTimestamp` input? [Ambiguity, Spec FR-003]
- [ ] CHK018 Is "canonical JSON form" for object comparison defined (key ordering, whitespace), or could two equal objects with different key order diff differently? [Ambiguity, Spec FR-006]
- [x] CHK019 Is the as-of route's response payload format made concrete (base64-encoded CRDT state in the `{ data, meta }` envelope) rather than "the document"? [Clarity, Spec FR-011, FR-014]
- [ ] CHK020 Is the default field name for restore/diff (`content`) stated in the normative requirements, not only in the Assumptions section? [Clarity, Spec FR-007, §Assumptions]

## Requirement Consistency

- [x] CHK021 Is the snapshot fallback in FR-002 consistent with the "snapshot newer than requested version" edge case (snapshot NOT used as base)? [Consistency, Spec FR-002, §Edge Cases]
- [x] CHK022 Are the FR-007/FR-009 restore requirements consistent with SC-002/SC-003 (append exactly one op, history intact, reversible)? [Consistency, Spec FR-007, FR-009, SC-002, SC-003]
- [x] CHK023 Is the no-op restore behavior described identically in FR-008, the edge case, and the acceptance scenario (no op appended, returns `null`/reports nothing restored)? [Consistency, Spec FR-008, §Edge Cases, US3-AC4]
- [x] CHK024 Do FR-014 (restore returns `{ restored: boolean }`) and US3-AC5 ("response reports whether a change was applied") agree on the restore response contract? [Consistency, Spec FR-014, US3-AC5]
- [ ] CHK025 Is there a consistent term for "version" — the spec uses `server_seq`, "version", and `serverSeq` interchangeably; is their equivalence stated so they cannot be read as distinct concepts? [Ambiguity, Spec FR-001, FR-004, Key Entities]

## Acceptance Criteria Quality

- [x] CHK026 Are the success criteria measurable (e.g. SC-002 "log size = previous + 1", SC-001 "100% of versions") rather than subjective? [Measurability, Spec SC-001, SC-002]
- [x] CHK027 Does SC-006 give a concrete pass/fail bar (no 500 for malformed restore input; rejected as typed 4xx)? [Measurability, Spec SC-006]
- [x] CHK028 Is each P1 user story backed by an Independent Test that states exact expected outputs (`a`/`ab`/`abc`)? [Acceptance Criteria, Spec US1, US3]
- [ ] CHK029 Are the success criteria free of implementation leakage — SC-001 references "the named invariant test" rather than a behavior-only outcome; should the measurable outcome be stated independent of the test artifact? [Ambiguity, Spec SC-001]
- [ ] CHK030 Is there an acceptance criterion or success metric for the performance claim that as-of cost is bounded by `snapshotEvery` ops (plan asserts it; spec has no SC)? [Gap, Plan §Performance Goals]

## Scenario Coverage

- [x] CHK031 Is the history-timeline scenario covered (ascending `server_seq`, each entry carrying `serverSeq`/`lamport`/`clientId`/`created`)? [Coverage, Spec FR-004, US1-AC4]
- [x] CHK032 Is the snapshot-anchored reconstruction path covered by an acceptance scenario (starts from snapshot, applies only ops after it, yields identical state)? [Coverage, Spec FR-002, US1-AC2]
- [x] CHK033 Is the reversible-restore round-trip (restore back, then restore forward) covered as an explicit scenario? [Coverage, Spec FR-009, US3-AC3]
- [ ] CHK034 Is the authorization-failure scenario specified (a principal WITHOUT `node:update` calling restore → typed 403), or only the success path? [Gap, Spec FR-012, US3-AC5]
- [ ] CHK035 Is concurrent/interleaved behavior addressed — a restore racing with a live op append (does restore reconstruct stale current state)? [Gap, Spec FR-007]

## Edge Case Coverage

- [x] CHK036 Is reconstruction below the first op / version 0 specified to yield the empty initial state, not an error? [Edge Case, Spec §Edge Cases]
- [x] CHK037 Is reconstruction above the latest op (version beyond head) specified to yield the current head state? [Edge Case, Spec §Edge Cases]
- [x] CHK038 Is a timestamp before any op exists specified (computed version 0, empty state, not an error)? [Edge Case, Spec FR-003, §Edge Cases]
- [x] CHK039 Is restoring to an empty prior state specified (delete current text via a new op, current becomes empty, history intact)? [Edge Case, Spec §Edge Cases]
- [x] CHK040 Is empty-history (no ops) specified to return an empty timeline array, not an error? [Edge Case, Spec FR-004, §Edge Cases]
- [ ] CHK041 Is the negative / non-integer version edge case for `asOfVersion` specified (e.g. version = -1, or a fractional version)? [Gap, Spec FR-001, §Edge Cases]
- [ ] CHK042 Is `fromVersion > toVersion` (reversed range) for the diff requirements specified? [Gap, Spec FR-005, FR-006]
- [ ] CHK043 Is a malformed/garbage op in the log (one that fails to apply during replay) addressed, or is faultless replay assumed? [Gap, Spec FR-002]

## Non-Functional Requirements

- [x] CHK044 Is the append-only / non-destructive guarantee stated as a hard requirement (restore deletes/updates/rewrites NO existing op)? [Non-Functional, Spec FR-007, Constitution V]
- [x] CHK045 Is the error-discipline requirement present (`{ data, meta }` envelope on all routes, no 500 for bad input)? [Non-Functional, Spec FR-013, FR-014, Constitution IX]
- [x] CHK046 Is the server-as-sole-authority authorization requirement stated for restore (`node:update` via policy service)? [Non-Functional, Spec FR-012, Constitution III]
- [ ] CHK047 Are observability requirements (structured logging with request ids, metrics) stated for the temporal routes, as the constitution requires for shippable services? [Gap, Constitution §Observability]
- [ ] CHK048 Is workspace-isolation (every read scoped to the principal's `workspace_id`) stated as a requirement for the history/as-of read routes? [Gap, Constitution II]
- [ ] CHK049 Is idempotency considered for the restore write (a retried restore with the same intent) or explicitly deemed out of scope (it is a new op each time)? [Ambiguity, Constitution VI, Spec FR-007]
- [ ] CHK050 Is an audit-log requirement stated for restore (a destructive-looking but auditable action), or is the op-log entry deemed the sole audit record? [Ambiguity, Spec FR-007, Constitution V]

## Dependencies & Assumptions

- [x] CHK051 Is the dependency on the existing append-only DB triggers (001/006) stated rather than re-implemented? [Assumption, Spec §Assumptions]
- [x] CHK052 Is the reuse of `@novaflow/crdt`, `OpLogStore`, `PolicyService`, and principal resolution documented as a no-new-persistence assumption? [Assumption, Spec §Assumptions]
- [x] CHK053 Is the deferred scope (workspace/node-level NovaQL `asOf`) explicitly called out so it is not read as in-scope? [Assumption, Spec §Assumptions]
- [x] CHK054 Is the server-assigned (not client-supplied) nature of `created` stated as an assumption? [Assumption, Spec §Assumptions, FR-010]
- [ ] CHK055 Is the assumption that all ops in a doc's log apply cleanly (no corruption, no schema drift in the binary op format) stated? [Assumption, Spec §Assumptions]
- [ ] CHK056 Does the dev-header principal stand-in dependency (per constitution) get acknowledged as an assumption that auth is real-at-the-boundary-swappable? [Assumption, Constitution §Security]

## Ambiguities & Conflicts

- [x] CHK057 Is the scope boundary unambiguous that restore covers the TEXT field only (list/structured restore out of scope for v1)? [Clarity, Spec §Assumptions]
- [ ] CHK058 Does the spec resolve whether "restore to current state" no-op and "restore to an empty state" are distinguishable in the response (both vs. only one returns a change)? [Ambiguity, Spec FR-008, §Edge Cases]
- [ ] CHK059 Is the meaning of the as-of route's returned `version` field clarified when the caller requested a version above head or via timestamp (echoed input vs. resolved effective version)? [Ambiguity, Spec FR-011]
- [ ] CHK060 Is there a potential conflict between FR-009 "reversible" and the no-op rule FR-008 — restoring forward to a state identical to current would no-op; is that intended and stated? [Ambiguity, Spec FR-008, FR-009]
</content>
</invoke>
