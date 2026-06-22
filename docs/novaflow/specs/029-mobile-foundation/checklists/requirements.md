# Requirements Quality Checklist: Mobile Foundation — Offline Sync Engine Core

**Purpose**: Unit-test the REQUIREMENTS themselves (in spec.md, supported by plan.md/tasks.md) for completeness, clarity, consistency, measurability, and coverage — for the as-built `029-mobile-foundation` feature. A checked box means the spec already satisfies the quality question; an unchecked box surfaces a genuine gap/ambiguity/conflict in the requirement, even though the code exists.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Are requirements defined for the offline-create flow (queued, not sent, `synced: false`, zero server effect)? [Completeness, Spec FR-002]
- [x] CHK002 Are requirements defined for the durable-restart guarantee (fresh engine over the same store still reports pending)? [Completeness, Spec FR-004]
- [x] CHK003 Are requirements defined for the dropped-ack replay path (retain, replay under same key, exactly one effect)? [Completeness, Spec FR-005]
- [x] CHK004 Are requirements defined for the online-create flush-immediately path (`synced: true`, queue empty, one effect)? [Completeness, Spec FR-006]
- [ ] CHK005 Are requirements defined for a flush that FAILS for a reason other than a dropped ack (server rejects with a typed error, network timeout, 5xx)? The spec only covers commit-then-dropped-ack; permanent/transient flush failure handling is unspecified. [Gap]
- [ ] CHK006 Are requirements defined for queue bounds — a maximum pending-mutation count, eviction, or back-pressure when many writes are captured offline over a long disconnection? [Gap]
- [ ] CHK007 Are requirements defined for ordering of multiple queued mutations on flush (FIFO, dependency order, or unordered)? Only single-task scenarios are specified. [Gap]
- [ ] CHK008 Are requirements defined for the behaviour when the injected device store itself fails (`setItem`/`getItem` throws or storage is full)? FR-007/FR-008 assume faithful delegation but specify no error contract. [Gap, Spec FR-008]
- [x] CHK009 Are requirements defined for the `myDay` partition over edge inputs (undated, unparseable date) so no task is dropped or double-counted? [Completeness, Spec FR-011]
- [x] CHK010 Is the public export surface (barrel) enumerated as a requirement rather than left implicit? [Completeness, Spec FR-013]
- [x] CHK011 Is the gate-exclusion of the native shell stated as an explicit requirement (tsconfig/lint/build scope)? [Completeness, Spec FR-014]
- [ ] CHK012 Are requirements defined for what `createTask` does with invalid or empty `properties` (e.g. missing/blank `title`)? Validation of the create input is unspecified. [Gap, Spec FR-001]

## Requirement Clarity

- [x] CHK013 Is "exactly once" given a precise, testable meaning (one server effect across restart + two flushes + dropped ack)? [Clarity, Spec FR-005, SC-001]
- [x] CHK014 Is the client-minted id's dual role (node id AND `Idempotency-Key`) stated unambiguously? [Clarity, Spec FR-003]
- [x] CHK015 Are the four `myDay` buckets defined by explicit UTC day boundaries rather than a vague "today"? [Clarity, Spec FR-010, Edge Cases]
- [ ] CHK016 Is "survives an app restart" quantified beyond the in-memory-vs-store distinction — e.g. does it require an actual async write to have completed before the kill, or is a not-yet-flushed in-flight write acceptable to lose? [Ambiguity, Spec FR-004]
- [ ] CHK017 Is the `AsyncStorageLike` port contract specified for async semantics (do `getItem`/`setItem` return Promises; what does `getAllKeys` return when empty)? The port is named but its method signatures/return shapes are not pinned in the spec. [Ambiguity, Spec FR-007]
- [ ] CHK018 Is the prefix-filter semantics of `keys(prefix?)` defined precisely (exact `startsWith`, case sensitivity, empty-prefix == all)? Only an example (`mq:`) is given. [Clarity, Spec FR-008]
- [ ] CHK019 Is "an unparseable due value" defined with a concrete rule (which formats parse, which don't) rather than left to `readDate`'s undocumented behaviour? [Ambiguity, Spec FR-011]
- [ ] CHK020 Is the `dueField` parameter's default and meaning specified in the spec body (FR-010 mentions `dueField?` but not its default `'due'`, which appears only in tasks.md)? [Clarity, Spec FR-010]

## Requirement Consistency

- [x] CHK021 Do FR-003 and SC-001 use a consistent definition of the exactly-once / OFFLINE-REPLAY property? [Consistency, Spec FR-003, SC-001]
- [x] CHK022 Is the "no duplicated offline/replay logic; reuse `@novaflow/api-client`" rule applied consistently across FR-001, FR-012, and the Assumptions? [Consistency, Spec FR-012]
- [x] CHK023 Are the bucket names (`overdue`/`today`/`upcoming`/`noDate`) used consistently across FR-010, FR-011, SC-004, and the Key Entities? [Consistency, Spec FR-011]
- [ ] CHK024 Is the native-shell auth approach consistent — Assumptions cite `MemoryAuthProvider` as the principal stand-in, but no FR/SC governs auth for the shell, so the contract for "real device auth out of scope" has no requirement anchor. [Consistency, Spec §Assumptions]
- [x] CHK025 Do FR-006 (online create) and SC-003 agree on the post-condition (one effect immediately, queue drained)? [Consistency, Spec FR-006, SC-003]

## Acceptance Criteria Quality

- [x] CHK026 Are the US1 acceptance scenarios written in measurable Given/When/Then form with concrete pending counts and effect counts? [Acceptance Criteria, Spec US1 #1–#5]
- [x] CHK027 Is the PARTITION acceptance criterion stated as a verifiable equality (sum of buckets == input count; union of ids == input ids)? [Acceptance Criteria, Spec US3 #2, SC-004]
- [x] CHK028 Are success criteria expressed as measurable outcomes (100% / 0% / exactly-once) rather than implementation steps? [Acceptance Criteria, Spec SC-001..SC-006]
- [ ] CHK029 Does any success criterion address performance/latency bounds (e.g. flush time, selector cost on large lists), or is "no performance goals" an explicit, justified decision rather than an omission? plan.md states none; spec.md SC-001..SC-006 are silent. [Gap, Spec §Success Criteria]
- [ ] CHK030 Are the US4 acceptance scenarios (reference shell) measurable as requirements, or are they inspection-only assertions that cannot fail a gate (since `native/` is excluded)? [Acceptance Criteria, Spec US4 #1–#2]

## Scenario Coverage

- [x] CHK031 Is the primary offline-capture-then-reconnect happy path covered by a requirement and a named invariant? [Coverage, Spec US1, SC-001]
- [x] CHK032 Is the no-native-AsyncStorage fallback path (use in-memory default, import no native module) covered? [Coverage, Spec FR-009, US2 #3, SC-006]
- [ ] CHK033 Is the workspace-switch / multi-tenant scenario considered — does the spec state what happens to the durable offline queue when the device principal/workspace changes (constitution Principle II: switching workspace purges cached data)? No requirement addresses tenant scoping of the queued writes. [Gap, Constitution §II]
- [ ] CHK034 Is a concurrent-flush scenario covered (two flushes overlapping, or a flush triggered by `setOnline` while a manual `flush()` is in flight)? Edge Cases mention repeated/sequential flush but not concurrency. [Gap, Spec §Edge Cases]

## Edge Case Coverage

- [x] CHK035 Is the app-killed-mid-queue edge case captured as a requirement-backed scenario? [Edge Case, Spec §Edge Cases, FR-004]
- [x] CHK036 Is the UTC-day-boundary edge case (`...T23:00:00Z` is "today") explicitly specified? [Edge Case, Spec §Edge Cases, FR-010]
- [x] CHK037 Is the repeated-flush / already-drained-queue no-op behaviour specified? [Edge Case, Spec §Edge Cases, FR-006]
- [ ] CHK038 Is the duplicate-client-id edge case considered — two `createTask` calls (or a buggy `idGenerator`) yielding the same id, which is also the `Idempotency-Key`? Collision behaviour is unspecified. [Gap, Spec FR-003]

## Non-Functional Requirements

- [x] CHK039 Is the idempotency / exactly-once non-functional property bound to a named invariant test (constitution Principle VI)? [NFR, Spec SC-001, Constitution §VI]
- [x] CHK040 Is the hexagonal "durable state behind an injectable port, no native module in the gated core" property stated as a measurable requirement? [NFR, Spec FR-007, SC-006, Constitution §X]
- [ ] CHK041 Are observability requirements (structured logging of flush/replay outcomes, a sync-failure signal) specified, or deliberately deferred with a stated rationale? The constitution flags observability for shippable services; the spec is silent for the sync engine. [Gap, Constitution §Operability]

## Dependencies & Assumptions

- [x] CHK042 Is the reuse-unchanged dependency on `@novaflow/api-client` (offline queue, replay, KeyValueStore port, client) stated as an explicit assumption? [Assumption, Spec §Assumptions]
- [x] CHK043 Is the dependency on `@novaflow/view-blocks` for the view-node shape and `readDate` documented as an assumption rather than left implicit? [Assumption, Spec §Assumptions, FR-010]
- [x] CHK044 Is the scope boundary (tested core delivered; RN/Expo device packaging deferred) recorded as an explicit assumption? [Assumption, Spec §Assumptions, US4]
- [ ] CHK045 Is the assumption that `@novaflow/api-client`'s offline queue persists each mutation under a stable, restart-survivable key validated as a stated dependency contract (FR-004 relies on it but defers the key scheme to the reused package)? [Assumption, Spec FR-004]

## Ambiguities & Conflicts

- [ ] CHK046 Is it unambiguous whether `setOnline(true)` flushing and a manual `flush()` can both occur, and which one's `synced`/`pending` result the caller should trust? FR-006 and FR-005 describe both triggers without a precedence rule. [Ambiguity, Spec FR-005, FR-006]
- [ ] CHK047 Is the meaning of `CreateResult.synced` for an online create whose immediate flush dropped its ack defined — would it report `synced: true` or `false`? The online-success path (US1-5) and the dropped-ack path (US1-3) are specified separately but their intersection is not. [Conflict, Spec US1 #3, US1 #5]
