# Requirements Quality Checklist: API Client — Typed Transport, Auth/Refresh Bridge & Offline Queue

**Purpose**: Unit-test the REQUIREMENTS themselves for feature 021-api-client — are they complete, clear, consistent, measurable, and do they cover every scenario/edge case? This is requirement-quality review, not implementation testing. The feature is already built; an unchecked box means the spec under-specifies something even though code exists.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

## Requirement Completeness

- [x] CHK001 Is a requirement defined for unwrapping the success envelope to `.data` on every 2xx response? [Completeness, Spec FR-004]
- [x] CHK002 Are requirements defined for mapping every error-envelope code to a typed `ApiError`, including the unknown-code and transport-failure fallbacks? [Completeness, Spec FR-005]
- [x] CHK003 Is the full set of typed client methods (health/nodes/edges/NovaQL/CRDT) enumerated as a requirement rather than left open-ended? [Completeness, Spec FR-003]
- [x] CHK004 Is a requirement defined for the REFRESH-ONCE behaviour on a 401 (one refresh, one retry, then throw)? [Completeness, Spec FR-008]
- [x] CHK005 Is a requirement defined for offline-queue dedup-on-enqueue and idempotent replay to exactly one server effect? [Completeness, Spec FR-013, FR-014]
- [x] CHK006 Is the flush outcome classification (`ok`/`retry`/`drop`) and its `FlushResult` shape specified? [Completeness, Spec FR-015, FR-016]
- [ ] CHK007 Are requirements defined for ALL CRDT methods named in FR-003 (`loadDoc`/`commitOp`/`listOps`/`history`/`docAt`/`restore`) at the same level of acceptance detail given only `createNode`/`getNode`/`query` get acceptance scenarios? [Gap, Spec FR-003 vs US1]
- [ ] CHK008 Is the behaviour when `AuthProvider.current()` returns `null` (no signed-in principal) specified — does the client still send, omit tenancy headers, or reject? [Gap, Spec FR-007]
- [ ] CHK009 Are requirements defined for what happens when a 2xx body is present but is NOT a `{ data, meta }` envelope (malformed/unexpected success shape), distinct from the 204/empty case? [Gap, Spec FR-004]
- [ ] CHK010 Is the queue's persistence-failure behaviour specified (what happens if `KeyValueStore.set`/`get` throws or the store is full)? [Gap, Spec FR-012, FR-018]
- [ ] CHK011 Is a maximum-attempts / give-up policy for a perpetually-transient (`retry`) mutation specified, or can a non-poison mutation be retained forever? [Gap, Spec FR-015, FR-017]

## Requirement Clarity

- [x] CHK002b Is the `position` field for parser errors quantified as 1-based `{ line, column }` rather than an unqualified "position"? [Clarity, Spec FR-006]
- [x] CHK012 Is "transport failure" defined concretely (DNS/offline/reset) so the `NETWORK_ERROR` (status 0) mapping is unambiguous? [Clarity, Spec FR-002, FR-005]
- [x] CHK013 Is "single-flighted refresh" defined precisely enough (concurrent 401s share one in-flight refresh call) to be testable? [Clarity, Spec FR-010]
- [x] CHK014 Is the meaning of `refresh()` "yielding usable credentials" defined (resolves `true` / mints a rotated bearer) so the retry-vs-throw branch is unambiguous? [Clarity, Spec FR-008, §Key Entities AuthProvider]
- [ ] CHK015 Is the exact set of transient (retry) error codes stated identically in every place it appears? FR-015 lists `NETWORK_ERROR, RATE_LIMITED, QUOTA_EXCEEDED, INTERNAL, CONFLICT`; US3-5 adds the qualifier "in-flight idempotency CONFLICT" — is "in-flight idempotency CONFLICT" vs a plain `CONFLICT` defined? [Ambiguity, Spec FR-015 vs US3-5]
- [ ] CHK016 Is the "robust fallback" id generator behaviour when `crypto.randomUUID` is absent specified beyond "deterministic-ish local id" (uniqueness/collision expectations)? [Ambiguity, Spec FR-019, Edge "No crypto.randomUUID"]
- [ ] CHK017 Is "stable replay order (oldest `createdAt` first, then by key)" fully ordered when two mutations share the same `createdAt` timestamp? [Clarity, Spec FR-017]
- [ ] CHK018 Are the `…` ellipses in the `ApiErrorCode` set (FR-005 / §Key Entities ApiErrorCode) resolved to a closed, enumerated list so consumers know the complete code surface? [Ambiguity, Spec §Key Entities ApiErrorCode]

## Requirement Consistency

- [x] CHK019 Is the "Idempotency-Key generated once per logical request" rule stated consistently across FR-009, FR-011, and the edge-case list? [Consistency, Spec FR-009, FR-011]
- [x] CHK020 Are the unsafe-write methods that accept an optional `{ idempotencyKey }` the same set (`createNode`/`createEdge`/`commitOp`) everywhere they are listed? [Consistency, Spec FR-011, FR-012, §Key Entities QueuedMutation]
- [ ] CHK021 Does the plan's invariant-to-constitution mapping match the spec? Plan §Constitution Check attributes REFRESH-ONCE to "Principles IX" and IDEMPOTENT-REPLAY to "Principle VI", while spec §Assumptions cites "Principles VI and IX" jointly — is the per-invariant attribution consistent? [Conflict, Spec §Assumptions vs plan.md §Constitution Check]
- [x] CHK022 Is the display-only nature of client auth (server is sole authority) stated consistently in US2, FR-007/FR-008, and §Assumptions? [Consistency, Spec US2, §Assumptions]

## Acceptance Criteria Quality

- [x] CHK023 Are the acceptance scenarios written in testable Given/When/Then form with concrete inputs and outputs? [Acceptance Criteria, Spec US1-US3]
- [x] CHK024 Does each named safety invariant (REFRESH-ONCE, IDEMPOTENT-REPLAY) have a measurable success criterion with an explicit "exactly one" / "0 loops" target? [Acceptance Criteria, Spec SC-003, SC-004]
- [x] CHK025 Are the success criteria expressed as measurable outcomes (100%/0% rates) rather than implementation steps? [Acceptance Criteria, Spec SC-001..SC-007]
- [ ] CHK026 Is there an acceptance criterion covering the caller-supplied `{ idempotencyKey }` path (vs auto-generated), beyond its mention in the edge-case list? [Gap, Spec SC-* vs Edge "Caller-supplied idempotency key"]
- [ ] CHK027 Is there a measurable acceptance criterion for the FlushResult `dropped` reporting (e.g. a dropped poison mutation appears in `dropped`), distinct from SC-006's "not retained"? [Gap, Spec SC-006, FR-016]

## Scenario Coverage

- [x] CHK028 Does the spec cover the happy-path read (envelope unwrap + header/URL stamping) as an acceptance scenario? [Coverage, Spec US1-1, US1-2]
- [x] CHK029 Does the spec cover the concurrent-401 single-flight scenario, not just the sequential 401? [Coverage, Spec US2-4]
- [x] CHK030 Does the spec cover the dropped-ack replay scenario yielding exactly one effect? [Coverage, Spec US3-2]
- [x] CHK031 Does the spec cover dedup surviving a restart (fresh queue over the same store)? [Coverage, Spec US3-3]
- [ ] CHK032 Is the workspace-switch scenario addressed for this package, or is it cleanly scoped out — and if scoped out, is the boundary unambiguous that THIS package only stamps headers and never caches? [Assumption, Spec §Assumptions (workspace context / cache purge)]

## Edge Case Coverage

- [x] CHK033 Is the 204 / empty-body 2xx edge case specified (resolves to `undefined`, no throw)? [Edge Case, Spec FR-004, Edge "Empty / 204 response body"]
- [x] CHK034 Is the unknown-server-error-code edge case specified (maps to `INTERNAL`, mapper does not crash)? [Edge Case, Spec FR-005, Edge "Unknown error code"]
- [x] CHK035 Is the no-platform-`fetch` construction edge case specified (throws a clear error at construction time)? [Edge Case, Spec Edge "No platform fetch"]
- [ ] CHK036 Is the edge case where `refresh()` itself throws or rejects (as opposed to resolving `false`) specified, distinct from the "resolves false / no onRefresh" path in US2-3? [Gap, Spec US2-3]
- [ ] CHK037 Is the edge case of a 401 on the RETRY (the rotated token is also stale) specified — does it throw or attempt a second refresh? [Gap, Spec FR-008, US2-2]
- [ ] CHK038 Are queue-size / store-capacity limits or an unbounded-growth edge case for the offline queue addressed? [Gap, Spec FR-012, FR-017]

## Non-Functional Requirements

- [x] CHK039 Is the multi-tenancy NFR reflected as a requirement that `x-workspace-id` (active workspace) is stamped on every request, making tenancy explicit per call? [NFR Tenancy, Spec FR-007; Constitution II]
- [x] CHK040 Is the framework-agnostic / hexagonal-ports NFR captured as an explicit requirement (no React/DOM; Transport/AuthProvider/KeyValueStore/IdGenerator are ports)? [NFR Architecture, Spec FR-001, FR-018, FR-019, FR-021; Constitution X]
- [x] CHK041 Is the idempotency/exactly-once NFR captured for both the on-wire POST path and the offline-replay path? [NFR Idempotency, Spec FR-009, FR-011, FR-014; Constitution VI]
- [ ] CHK042 Are observability requirements (structured request-id logging / a metrics hook) stated for this client, or is their absence justified as out-of-scope for a logic package? [Gap, Constitution "Observability is not optional"; Spec (none)]
- [ ] CHK043 Are requirements stated for handling sensitive data in errors/logs (e.g. not leaking the bearer token in an `ApiError` or thrown message)? [Gap, Spec FR-005; Constitution VIII]
- [ ] CHK044 Is the append-only constraint relevant to the CRDT `restore`/`history` methods reflected as a client-side requirement (client never mutates history, restore is a new op), or only assumed? [Assumption, Spec §Assumptions (WebSocket/CRDT); Constitution V]

## Dependencies & Assumptions

- [x] CHK045 Is the dependency on the existing sync-server `{ data, meta }` / `{ error }` contract over `/v1` stated as an explicit assumption? [Dependency, Spec §Assumptions]
- [x] CHK046 Is the assumption that the offline `key` is a stable client-minted id doubling as the `Idempotency-Key` documented? [Assumption, Spec §Assumptions]
- [x] CHK047 Is the assumption that the consuming app provides the real `KeyValueStore` (localStorage/AsyncStorage) and this package ships only the in-memory default stated? [Assumption, Spec §Assumptions, FR-018]
- [ ] CHK048 Is the assumption about which sync-server epics/routes (003/007/009) define the targeted contract pinned to a versioned/stable contract, so a later server-envelope change would be caught as a breaking dependency? [Assumption, Spec §Assumptions]
- [ ] CHK049 Is the dependency that the server actually enforces exactly-once via the `Idempotency-Key` (the client cannot guarantee it alone) called out as an external assumption the client relies on? [Assumption, Spec §Assumptions, FR-014]

## Ambiguities & Conflicts

- [ ] CHK050 Is `CONFLICT` consistently classified? It is listed as a transient (retry) code in FR-015/US3-5, yet `CONFLICT` is also a normal terminal error code in the `ApiErrorCode` set — is the distinction (in-flight idempotency conflict vs domain conflict) disambiguated so the queue does not retry a genuine conflict forever? [Conflict, Spec FR-015 vs §Key Entities ApiErrorCode]
- [ ] CHK051 Is it unambiguous whether `INTERNAL` (a 5xx server error) should retry indefinitely in the queue, given it is classed transient — could a persistently-failing server keep an `INTERNAL` mutation queued without bound? [Ambiguity, Spec FR-015]
- [x] CHK052 Is the boundary between this package and the consuming web/mobile epics (cache keying, workspace purge, component wiring) unambiguously drawn as out-of-scope? [Consistency, Spec §Assumptions]

## Notes

- Checked `[x]` = the spec already satisfies that requirement-quality question (this is a well-written as-built spec, so many do).
- Unchecked `[ ]` = a genuine gap/ambiguity/conflict in the REQUIREMENTS to feed the verify pass — not necessarily a code defect.
- Highest-risk open items: CHK015/CHK050/CHK051 (transient-code classification ambiguity around `CONFLICT`/`INTERNAL` could cause unbounded queue retention), CHK037 (401-on-retry behaviour under REFRESH-ONCE), and CHK011/CHK038 (no give-up / unbounded-queue policy).
