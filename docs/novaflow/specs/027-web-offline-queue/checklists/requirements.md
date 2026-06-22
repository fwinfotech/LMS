# Requirements Quality Checklist: Route Web Writes Through the Offline Queue

**Purpose**: Unit-test the REQUIREMENTS for the web offline-queue feature — are they complete, clear,
consistent, measurable, and do they cover the offline-first scenarios and edge cases? This evaluates the
written spec (spec.md, supported by plan.md/tasks.md), NOT the shipped code. A checked box means the spec
already satisfies the quality question; an unchecked box flags a genuine gap/ambiguity/conflict in the
requirements.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is a requirement stated for the offline create path (optimistic accept, queue, no server contact)? [Completeness, Spec FR-004]
- [x] CHK002 Is a requirement stated for the online create path (enqueue then immediate flush, `synced: true` only when drained)? [Completeness, Spec FR-003]
- [x] CHK003 Is a requirement stated for durable persistence of queued writes across a page reload? [Completeness, Spec FR-005]
- [x] CHK004 Is a requirement stated for exactly-once replay on reconnect surviving reload and dropped ack? [Completeness, Spec FR-006]
- [x] CHK005 Is a requirement stated for the connectivity/queue indicator and its three states? [Completeness, Spec FR-008]
- [x] CHK006 Is a requirement stated for initial connectivity detection from `navigator.onLine`? [Completeness, Spec FR-010]
- [x] CHK007 Is a requirement stated for wiring browser `online`/`offline` events to the engine? [Completeness, Spec FR-011]
- [x] CHK008 Is a requirement stated for the localStorage-backed store adapter with an in-memory fallback? [Completeness, Spec FR-012]
- [ ] CHK009 Are requirements defined for the behavior of a write that PERMANENTLY fails replay (poison write) — surfaced to whom, and how does the user learn the write was dropped? The edge case mentions "dropped and reported" but no FR specifies the user-facing reporting surface. [Gap, Spec §Edge Cases "Transient vs permanent replay failure"]
- [ ] CHK010 Are requirements stated for a maximum queue size, retry-attempt cap, or backoff between flush retries, or is unbounded growth/retry explicitly accepted? [Gap]
- [ ] CHK011 Is a requirement defined for what the user sees if they close the tab while writes are still pending (warn-on-unload, or explicitly out of scope)? [Gap]

## Requirement Clarity

- [x] CHK012 Is "exactly one server effect" defined precisely enough to test (no duplicate node, no loss, across reload + dropped ack)? [Clarity, Spec FR-006, SC-001]
- [x] CHK013 Is the meaning of `synced` unambiguous (true only when the queue has drained, false when queued)? [Clarity, Spec FR-003, FR-004]
- [x] CHK014 Are the three indicator labels exactly specified ("Offline", "Syncing N", "Synced") with their trigger conditions? [Clarity, Spec FR-008]
- [x] CHK015 Is the client-minted id's dual role (resource id AND Idempotency-Key, stable across reloads/reconnects) stated unambiguously? [Clarity, Spec FR-002, §Key Entities "Queued mutation"]
- [ ] CHK016 Is the timing/phrasing "Syncing N" vs "Synced" disambiguated for the transient window where a flush is in progress but `pending` has not yet reached 0 — does "N" reflect in-flight writes? [Ambiguity, Spec FR-008]
- [ ] CHK017 Is the default-when-unavailable rule for `navigator.onLine` stated consistently (FR-010 says "defaulting to online when unavailable"); is "unavailable" defined (no `navigator` vs `navigator.onLine === undefined`)? [Ambiguity, Spec FR-010]

## Requirement Consistency

- [x] CHK018 Are FR-006 (exactly-once replay) and SC-001 (100% of replay cases, zero duplicates/loss) consistent in scope and wording? [Consistency, Spec FR-006, SC-001]
- [x] CHK019 Are the FRs consistent with the Assumptions that reuse the existing `OfflineMutationQueue` unchanged and introduce no new persistence logic? [Consistency, Spec §Assumptions, FR-005]
- [x] CHK020 Is the indicator's "subscribe + clean up on unmount" requirement (FR-009) consistent with the engine's subscribe contract (FR-007)? [Consistency, Spec FR-007, FR-009]
- [ ] CHK021 Is the scope of routed write paths consistent across spec and assumptions — FR-014 mandates `createEdge` "through the same queue and exactly-once mechanism," yet Assumptions say "the web hook routed in this feature is node create" and updates/deletes are out of scope; is the edge-create web routing in or out of scope? [Conflict, Spec FR-014, §Assumptions]
- [x] CHK022 Is the mobile no-regression requirement consistent between FR-013 (thin subclass, no behavior change) and SC-003 (mobile suite stays green)? [Consistency, Spec FR-013, SC-003]

## Acceptance Criteria Quality

- [x] CHK023 Are US1's acceptance scenarios written in testable Given/When/Then form with observable outcomes (`pending`, `synced`, server effects)? [Acceptance Criteria, Spec §US1 Acceptance Scenarios]
- [x] CHK024 Does the US1 Independent Test specify a concrete, reproducible procedure (fake transport, offline create, reload, drop ack, reflush)? [Acceptance Criteria, Spec §US1 Independent Test]
- [x] CHK025 Are the success criteria measurable with explicit targets (e.g., "EXACTLY ONE", "100% of replay cases", "zero duplicates, zero loss")? [Acceptance Criteria, Spec SC-001, SC-002]
- [ ] CHK026 Is SC-004 ("see at a glance ... updates automatically") given an objectively verifiable criterion, or does it rely on a subjective phrase ("at a glance")? [Clarity, Spec SC-004]
- [x] CHK027 Does each user story carry its own Independent Test so it can be validated in isolation? [Acceptance Criteria, Spec §US1/US2/US3 Independent Test]

## Scenario Coverage

- [x] CHK028 Is the primary offline-create-then-reconnect happy path covered by a requirement and scenario? [Coverage, Spec FR-006, §US1]
- [x] CHK029 Is the automatic-flush-on-browser-reconnect scenario covered (online window event triggers flush)? [Coverage, Spec FR-011, §US3]
- [x] CHK030 Is the indicator-updates-live-as-queue-drains scenario covered? [Coverage, Spec FR-009, §US2 Acceptance Scenario 4]
- [ ] CHK031 Is there a requirement/scenario covering multiple distinct writes queued while offline (ordering and N-effect exactly-once for N writes), or is only the single-write case specified? [Gap, Spec §US1]

## Edge Case Coverage

- [x] CHK032 Is the page-reload-mid-queue edge case captured as a requirement (state lives in the store, survives reload)? [Edge Case, Spec §Edge Cases, FR-005]
- [x] CHK033 Is the dropped-ack edge case captured (re-send under same Idempotency-Key, effect count stays one)? [Edge Case, Spec §Edge Cases, FR-006]
- [x] CHK034 Is the no-localStorage / no-navigator (SSR / non-browser) edge case captured with a defined fallback? [Edge Case, Spec §Edge Cases, FR-010, FR-012]
- [x] CHK035 Is the re-entrant/overlapping-flush edge case captured (concurrent flush is a no-op)? [Edge Case, Spec §Edge Cases]
- [x] CHK036 Is the duplicate-enqueue-of-the-same-logical-write edge case captured (dedup by key)? [Edge Case, Spec §Edge Cases]
- [ ] CHK037 Is the localStorage-quota-exceeded / write-failure edge case addressed (what happens if persisting a queued write throws because storage is full)? [Gap, Spec §Edge Cases]
- [ ] CHK038 Is the cross-tab / multi-tab edge case addressed (two tabs sharing one localStorage-backed queue flushing the same writes)? [Gap, Spec §Edge Cases]

## Non-Functional Requirements

- [x] CHK039 Is the offline-first durability/exactly-once property bound to a named safety invariant (OFFLINE-REPLAY) proven at two levels? [NFR, Spec §Assumptions, SC-001]
- [x] CHK040 Is the shared-core / thin-shells architectural constraint stated as a requirement (one engine, no per-platform duplication)? [NFR, Spec FR-001, FR-013, SC-003; Constitution X]
- [x] CHK041 Is accessibility specified for the indicator (`role="status"`, `aria-label`)? [NFR, Spec FR-008, §US2 Acceptance Scenario 1]
- [x] CHK042 Is resource cleanup (subscription + window listeners removed on unmount) stated as a requirement to prevent leaks? [NFR, Spec FR-009, FR-011]
- [ ] CHK043 Is workspace-tenancy isolation addressed for the persisted client queue (do queued writes carry/scope by `workspace_id`, and is the queue purged on workspace switch per Constitution II)? The spec is silent on tenancy for the offline store. [Gap; Constitution II]
- [ ] CHK044 Are observability requirements (structured logging / a metric for queue depth, replay failures, drop events) stated for this client write path, or explicitly deemed out of scope? [Gap; Constitution §Observability]

## Dependencies & Assumptions

- [x] CHK045 Is the dependency on the pre-existing `OfflineMutationQueue` (021) and its idempotency mechanism stated as a reused, unchanged assumption? [Assumption, Spec §Assumptions]
- [x] CHK046 Is the dependency on prior mobile `SyncEngine` (029) and web SPA foundation (023/024) documented? [Assumption, Spec §Assumptions]
- [x] CHK047 Is the out-of-scope boundary (conflict resolution, CRDT op replay, update/delete paths) explicitly recorded? [Assumption, Spec §Assumptions]
- [ ] CHK048 Does the assumption that the server already deduplicates by Idempotency-Key state an explicit dependency/precondition on the server contract this client relies on, rather than leaving it implicit? [Assumption, Spec FR-006, §Assumptions]

## Ambiguities & Conflicts

- [x] CHK049 Is the term "queued write" used consistently (the persisted `{ key, spec, createdAt, attempts }` intent keyed by client id) across FRs and Key Entities? [Clarity, Spec §Key Entities]
- [ ] CHK050 Does CreateResult return `id` and `synced` only — is it ambiguous what the caller should do/show when `synced: false` but the create later permanently fails (no error field on `CreateResult`)? [Ambiguity, Spec §Key Entities "CreateResult", FR-004]

## Notes

- Check items off as completed: `[x]` (spec already satisfies the quality question), leave `[ ]` to flag a
  genuine gap/ambiguity/conflict for the verify pass.
- Unchecked items here are requirement-quality gaps, not implementation bugs — the code may already handle the
  behavior even where the spec under-specifies it (this is an as-built feature).
- Highest-impact flags: CHK021 (edge-create scope conflict), CHK043 (tenancy isolation of the client queue
  silent), CHK009/CHK050 (permanent-failure reporting + CreateResult error surface), CHK037/CHK038
  (storage-quota and multi-tab edge cases).
