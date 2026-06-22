# Requirements Quality Checklist: Append-Only Hash-Chained Audit Log

**Purpose**: Unit-test the REQUIREMENTS for feature 019-audit — are they complete, clear, consistent, measurable, and do they cover all scenarios/edge cases? This evaluates the spec text itself (as-built), not the shipped code. An unchecked box means the spec under-specifies something even though the implementation exists.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is a requirement defined for the core append capability and its return shape? [Completeness, Spec FR-001]
- [x] CHK002 Is a requirement defined for chain verification and its failure-locating output? [Completeness, Spec FR-006]
- [x] CHK003 Is a requirement defined for listing a workspace's entries in deterministic order? [Completeness, Spec FR-008]
- [x] CHK004 Are the transactional boundaries of `append` (BEGIN/lock/read/INSERT/COMMIT, ROLLBACK + client release on error) specified? [Completeness, Spec FR-012]
- [x] CHK005 Is the package's dependency boundary (framework-agnostic, deps only on database `Pool` + shared-kernel `Clock`) stated as a requirement? [Completeness, Spec FR-013]
- [ ] CHK006 Is the maximum size or schema of the `payload` jsonb defined as a requirement (bound on size, allowed types, validation)? [Gap]
- [ ] CHK007 Are requirements defined for who/what may invoke `append` and `verify` (authorization/caller trust), or is it explicitly stated that authz is out of scope until route wiring? [Gap, Spec §Assumptions]
- [ ] CHK008 Is a requirement defined for handling a `prevHash` read that returns a stale/non-latest row if the advisory lock is not held (failure-mode of the locking guarantee)? [Coverage, Spec FR-005]
- [ ] CHK009 Are observability requirements (structured logging with request ids, metrics) for `append`/`verify` specified, or explicitly deferred? [Gap, Constitution §Observability]

## Requirement Clarity

- [x] CHK010 Is the canonical hash input tuple enumerated unambiguously (prevHash, workspaceId, actorId, action, target, payload, created)? [Clarity, Spec FR-003]
- [x] CHK011 Is the chain-head condition stated unambiguously (`prevHash = null` for the first entry)? [Clarity, Spec FR-002]
- [x] CHK012 Are the deterministic normalizations for absent optionals specified per-field (`null`, `null`, `{}`, `null`)? [Clarity, Spec FR-010]
- [x] CHK013 Is the timestamp source specified precisely (injectable `Clock`, default `systemClock`, `fixedClock` in tests)? [Clarity, Spec FR-011]
- [ ] CHK014 Is "canonical serialization" defined precisely enough to be reproducible by an independent reader (ordering, encoding, how `payload` jsonb key-order is canonicalized)? [Ambiguity, Spec FR-003]
- [ ] CHK015 Is the exact `created` representation that enters the hash defined (ISO string vs Date vs epoch), so `append` and `verify` provably feed identical bytes? [Ambiguity, Spec FR-003/FR-011]
- [ ] CHK016 Does the spec quantify "low collision probability" of `hashtext(workspaceId)` so the reader can judge it is acceptable? [Ambiguity, Spec §Assumptions]

## Requirement Consistency

- [x] CHK017 Do `append` and `verify` reference the same canonical hash contract so they cannot diverge? [Consistency, Spec FR-003/FR-006]
- [x] CHK018 Is the append-only model consistent across spec, edge cases, and assumptions (UPDATE/DELETE prevented at DB; forged INSERT detected by verify)? [Consistency, Spec FR-007 / §Edge Cases / §Assumptions]
- [x] CHK019 Is the workspace-scoping requirement (FR-009) consistent with the isolation edge case and SC-004? [Consistency, Spec FR-009/SC-004]
- [ ] CHK020 Is the field list hashed by `computeHash` (FR-003) consistent with the `ip` handling — FR-010 normalizes `ip` but FR-003's tuple omits it; is `ip` intentionally excluded from the hash and is that stated? [Conflict, Spec FR-003 vs FR-010]
- [x] CHK021 Is the `AuditRecord` read shape consistent between `append` and `list` return contracts? [Consistency, Spec §Key Entities, FR-001/FR-008]

## Acceptance Criteria Quality

- [x] CHK022 Are success criteria measurable and outcome-based rather than implementation-phrased? [Measurability, Spec SC-001..SC-005]
- [x] CHK023 Is the concurrency criterion quantified with a concrete count and exact expected outcome (12 appends → 12 entries, strictly increasing seq, single chain)? [Measurability, Spec SC-002]
- [x] CHK024 Is the determinism/sensitivity criterion stated as a verifiable property (same input → same hash; any changed field → different hash)? [Measurability, Spec SC-005]
- [ ] CHK025 Does SC-006 (builds/typechecks/lints/142-tests-green) state a requirement quality outcome rather than a point-in-time build snapshot that ages out? [Measurability, Spec SC-006]
- [x] CHK026 Does each user story carry an Independent Test that is concrete and falsifiable? [Acceptance Criteria, Spec US1/US2 Independent Test]

## Scenario Coverage

- [x] CHK027 Is the primary success path covered (append head, append linked second, verify ok)? [Coverage, Spec US1 AS-1/AS-2, US2 AS-1]
- [x] CHK028 Is the tampering-detection path covered (forged INSERT → verify ok:false with brokenAt)? [Coverage, Spec US2 AS-2]
- [x] CHK029 Is the reorder/broken-link scenario covered distinctly from a forged hash? [Coverage, Spec US2 AS-3]
- [x] CHK030 Is cross-workspace isolation covered as a scenario (each head null, independent verify)? [Coverage, Spec US2 AS-4]
- [ ] CHK031 Is a scenario covered for verify behavior when the chain breaks at an interior entry but later entries re-link validly (does verify stop at first break, or continue)? [Coverage, Spec FR-006]

## Edge Case Coverage

- [x] CHK032 Is the empty-workspace case specified for both verify (ok:true) and list (empty array)? [Edge Case, Spec §Edge Cases]
- [x] CHK033 Is concurrent-append serialization specified with the mechanism and the no-fork outcome? [Edge Case, Spec §Edge Cases, FR-005]
- [x] CHK034 Is the rollback/no-leak behavior of a failed append specified as an edge case? [Edge Case, Spec US1 AS-5, FR-012]
- [ ] CHK035 Is the behavior specified when an `action` is empty/missing or `workspaceId` is empty, since both are "required" but no validation/rejection requirement is stated? [Gap, Spec §Key Entities AuditInput]
- [ ] CHK036 Is the behavior specified for a duplicate or out-of-order `seq` (e.g., a forged INSERT supplying its own `seq`) — does verify rely on `seq` monotonicity, and what if it is violated? [Gap, Spec FR-006]
- [ ] CHK037 Is the behavior specified for a forged INSERT that copies a valid `prev_hash`/`hash` from a real entry (replay/duplicate), which may recompute consistently — can verify still detect it? [Edge Case, Spec FR-007]

## Non-Functional Requirements

- [x] CHK038 Is append-only (Art. V) stated as a binding constraint (service never UPDATE/DELETEs `audit_log`)? [NFR, Spec §Edge Cases / Constitution Art. V]
- [x] CHK039 Is per-workspace tenancy isolation stated as a requirement on every query (Art. II)? [NFR, Spec FR-009 / Constitution Art. II]
- [x] CHK040 Is the hexagonal/clean-architecture constraint expressed as a requirement (no HTTP/framework dependency; pure hash; injected clock)? [NFR, Spec FR-013 / Constitution Art. X]
- [ ] CHK041 Are performance expectations for `verify` over a large chain expressed as a requirement (it is O(n) full-scan; is there an upper bound or pagination need)? [Gap, Plan §Performance Goals]
- [ ] CHK042 Is the named safety invariant AUDIT-CHAIN stated with all four facets it must prove (links, linearity, forgery detection, isolation)? [NFR, Spec §Assumptions / Constitution Art. I]

## Dependencies & Assumptions

- [x] CHK043 Is the dependency on the pre-existing `audit_log` table + append-only triggers (migrations 0001/0002) stated, with "no migration in this feature"? [Assumption, Spec §Assumptions]
- [x] CHK044 Is the out-of-scope boundary (no route/UI wiring; no consumer imports the package yet) stated explicitly? [Assumption, Spec §Assumptions]
- [x] CHK045 Is the detective-vs-preventive tamper model documented as an intentional assumption rather than an oversight? [Assumption, Spec §Assumptions]
- [ ] CHK046 Does the spec state the assumption that `bigserial seq` is allocated strictly in commit order under the advisory lock, on which chain linearity depends? [Assumption, Spec FR-005]
- [x] CHK047 Is the freezing of the canonical serialization (changing it invalidates existing chains) stated as a binding assumption? [Assumption, Spec §Assumptions]

## Ambiguities & Conflicts

- [ ] CHK048 Is the relationship between `verify` reading via `list` and the integrity guarantee clear — could a tamperer who controls read order defeat verify, or is the `seq ASC` ordering a stated invariant? [Ambiguity, Spec FR-006/FR-008]
- [ ] CHK049 Is it unambiguous whether `ip` is part of the tamper-evident record at all (it is normalized but not hashed), so an altered `ip` on a forged INSERT would NOT break the chain — is that intended and stated? [Conflict, Spec FR-003 vs FR-010 / §Key Entities]
- [x] CHK050 Are the verify result variants unambiguous and mutually exclusive (`{ok:true}` vs `{ok:false, brokenAt}`)? [Clarity, Spec §Key Entities Verify result]

## Notes

- Check items off as completed: `[x]`
- `[x]` = the spec already satisfies this requirement-quality question; `[ ]` = a genuine gap/ambiguity/conflict to resolve.
- Items are numbered sequentially for easy reference; references point to real FR-/SC-/§ ids in this spec or carry a [Gap]/[Ambiguity]/[Conflict]/[Assumption] marker.
