# Requirements Quality Checklist: Monetization & Ecosystem

**Purpose**: Unit-test the REQUIREMENTS for feature 060 (billing, entitlements, usage metering, outbound webhooks, connectors, marketplace) — are they complete, clear, consistent, measurable, and do they cover all scenarios and edge cases? This evaluates the spec itself, not the implementation. Feature is PLANNED (not yet built), so emphasis is on completeness/clarity/measurability so it is implementation-ready.
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: Items marked `[x]` are already satisfied by the spec; items left `[ ]` surface a genuine gap, ambiguity, or conflict to resolve before implementation.

## Requirement Completeness

- [x] CHK001 Are requirements defined for the full provider-driven subscription lifecycle (active, past-due/grace, canceled, upgraded, downgraded) and for the no-subscription→free-plan default that never throws/blank-screens? [Completeness, Spec FR-005, FR-006]
- [x] CHK002 Are requirements defined for rejecting unsigned/forged inbound provider events with zero state change and no `500`? [Completeness, Spec FR-003]
- [ ] CHK003 Is the grace-window duration for the past-due state quantified (e.g. N days), or is it left to plan.md without a stated default? [Gap, Spec FR-004]
- [ ] CHK004 Are requirements defined for proration on plan change (upgrade/downgrade mid-period) and on seat additions, rather than only referencing a "proration policy"? [Gap, Spec FR-008, Edge "Downgrade below current usage"]
- [x] CHK005 Are entitlement-fallback requirements defined for the provider-outage / live-state-unreachable case, never silently granting unpaid access? [Completeness, Spec FR-015]
- [x] CHK006 Is the set of meterable billable events enumerated and append-only with corrections via compensating records? [Completeness, Spec FR-016, FR-018]
- [x] CHK007 Are requirements defined for SSRF protection on outbound webhook destinations (private/loopback/link-local/internal refusal)? [Completeness, Spec FR-023]
- [x] CHK008 Are requirements defined for durable (non-in-memory) webhook delivery state so deliveries and exactly-once survive restart/multiple instances? [Completeness, Spec FR-028]
- [x] CHK009 Are requirements defined for the Connector SDK's typed contract (declared auth, declared egress, mapping, sync entrypoint, no host-internal access) and graceful handling of expired/revoked credentials? [Completeness, Spec FR-029, FR-035]
- [x] CHK010 Are requirements defined for the marketplace install gate (signed AND scanned before installable) and uninstall egress-grant cleanup with no orphan? [Completeness, Spec FR-037, FR-042]
- [ ] CHK011 Is the static-scan's required coverage specified at the requirement level (which "disallowed capability" categories must be detected), or only that a scan exists? [Gap, Spec FR-040, Assumption "Marketplace governance v1"]
- [ ] CHK012 Are requirements defined for who may publish/submit a marketplace package and how publisher identity is established/verified, beyond merely displaying it? [Gap, Spec FR-044]
- [x] CHK013 Are cross-cutting requirements defined for the `{ data, meta }` envelope, machine-readable codes, `/v1` versioning, never-`500`-on-bad-input, and observability (structured logs + metrics)? [Completeness, Spec FR-045, FR-048]
- [ ] CHK014 Are retention/lifecycle requirements defined for webhook delivery history and usage records (how long retained, when prunable given append-only usage)? [Gap, Spec FR-027, FR-018]

## Requirement Clarity

- [x] CHK015 Is the entitlement-denial reason required to be machine-readable and DISTINCT from a role denial (not a generic `403`)? [Clarity, Spec FR-012, SC-003]
- [ ] CHK016 Is the webhook "quarantine threshold" quantified (consecutive failures, failure window, or rate) rather than left as "persistently fails past a threshold", and is "abuses" given measurable criteria distinct from quota-exhaustion? [Ambiguity, Spec FR-025, US4 AS4]
- [ ] CHK017 Is the retry backoff schedule for webhook delivery quantified (max attempts, base/cap, total retry horizon) rather than only "bounded backoff"? [Ambiguity, Spec FR-025, US4 AS3]
- [ ] CHK018 Are the sandbox quota values (CPU, wall-clock, memory, external-call counts) quantified or referenced to a concrete budget, rather than only named as quota dimensions? [Ambiguity, Spec FR-026, FR-030, Art. VII]
- [x] CHK019 Is the billing-administrator authority defined and disambiguated (mapping to `workspace:manage` or a dedicated `billing:manage` action)? [Clarity, Spec FR-007, Assumption "billing-administrator role"]
- [x] CHK020 Is the declared-egress "ceiling intersected with admin allow-list" rule stated unambiguously for connectors and packages (never an automatic grant)? [Clarity, Spec FR-031, FR-039, Assumption "EgressPolicy.allowedDomains"]
- [ ] CHK021 Is "billing period" defined consistently (provider-derived period vs calendar month) for usage attribution and reporting, so a record's period is unambiguous at write time? [Ambiguity, Spec FR-016, FR-020]
- [ ] CHK022 Is the seat-counting basis defined (which members/roles consume a seat; do guests/bots count)? [Gap, Spec FR-008, US1 AS2]

## Requirement Consistency

- [x] CHK023 Is the single-authorization-seam requirement (`PolicyService.assertCan`) consistent across entitlement checks and marketplace install-allowance so no plan-gated path bypasses it? [Consistency, Spec FR-010, FR-041]
- [x] CHK024 Is the egress allow-list consistently described as the single deny-by-default ceiling for ALL outbound paths (webhooks, connectors, packages)? [Consistency, Spec FR-023, FR-031, FR-039]
- [x] CHK025 Is the idempotency model consistent across surfaces (provider events, usage reports, deliveries, syncs, installs, subscription changes), each with a stated natural key? [Consistency, Spec FR-004, FR-017, FR-024, FR-033, FR-046]
- [ ] CHK026 Is the rate-limiting requirement consistent with the assumption that the durable rate-limit/queue store may be unavailable and shipped as a "minimal interim" — does the spec state what guarantee holds in the interim? [Conflict, Spec FR-049 vs Assumption "Idempotency & audit reuse 041/042/043"]

## Acceptance Criteria Quality

- [x] CHK027 Are the success criteria measurable and technology-agnostic (exactly-once counts, 0 bypasses, 0 SSRF egress, 0 orphan grants)? [Measurability, Spec SC-002, SC-003, SC-007, SC-012]
- [ ] CHK028 Is SC-001's "under 3 minutes" target measurable independent of external provider checkout latency (what is in scope vs the provider), and is SC-015's "within its latency budget" backed by a defined numeric p95/p99 target elsewhere in the spec? [Gap, Spec SC-001, SC-015]
- [x] CHK029 Does each P1/P2 user story carry an Independent Test exercising both a happy path and a denial/failure path, in testable Given/When/Then form with explicit error codes? [Acceptance Criteria, Spec US1–US5 Independent Test, US1 AS5]

## Scenario Coverage

- [x] CHK030 Is the provider-webhook state-change flow (succeeded/failed/canceled/updated) covered, including exactly-once application on double delivery? [Coverage, Spec US1 AS3]
- [x] CHK031 Is the numeric-limit-reached → upgrade → now-allowed flow covered without restart? [Coverage, Spec US2 AS3-AS4, FR-013]
- [x] CHK032 Is the connector re-sync flow (N imported, re-sync changed → still N, field updated, no duplicates) covered? [Coverage, Spec US5 AS1]
- [x] CHK033 Is the full marketplace package lifecycle covered (submit → sign → scan → install → egress-grant → uninstall → grant removed)? [Coverage, Spec US6 AS1-AS7]
- [ ] CHK034 Is the partial-success connector sync (some objects succeed, some fail mid-run) covered, distinct from a fully-interrupted-and-retried sync? [Gap, Spec US5 AS4 covers interruption only]

## Edge Case Coverage

- [x] CHK035 Is provider event replay AND out-of-order arrival covered (apply at most once, never regress to stale state)? [Edge, Spec Edge "Provider webhook replay / out-of-order", FR-004]
- [x] CHK036 Is cross-workspace data leakage via webhook payload templating covered (templating may reference only the triggering event's workspace)? [Edge, Spec Edge "Webhook payload contains cross-workspace data", FR-026]
- [x] CHK037 Is the duplicate/colliding external-id edge covered (one node per external object; collisions namespaced per connector, no clobber)? [Edge, Spec Edge "Connector duplicate external id", FR-032]
- [x] CHK038 Is `Idempotency-Key` reuse with a DIFFERENT body covered as a conflict (not a silent overwrite)? [Edge, Spec Edge "Idempotency-Key reuse across different bodies", FR-046]
- [x] CHK039 Is the sandbox-runaway-starves-event-loop edge covered (killed + quarantined, must not starve API loop)? [Edge, Spec Edge "Sandbox runaway during connector/webhook templating", SC-015]
- [x] CHK040 Is package re-publish-under-fixed-version covered (published signed version immutable; change requires new re-signed/re-scanned version), and uninstall-while-running covered (terminate, remove grants, no orphan)? [Edge, Spec Edge "Re-publishing a package version", Edge "Uninstall while running"]
- [x] CHK041 Is metering/audit for a deleted/erased workspace covered via crypto-shred/pseudonymize rather than history deletion? [Edge, Spec Edge "Metering for a deleted/erased workspace", Art. V/VIII]
- [ ] CHK042 Is the seat-over-allocation edge resolved to a single deterministic behavior (block vs proration) rather than "refused (or flagged for proration per the plan's policy)"? [Ambiguity, Spec Edge "Seat over-allocation", FR-008]
- [ ] CHK043 Is a webhook destination whose DNS resolution CHANGES after registration (rebinding to a private address at delivery time) covered, beyond refusal at registration time? [Gap, Spec FR-023, Edge "Webhook to internal/loopback address"]

## Non-Functional Requirements

- [x] CHK044 Is tenant isolation specified as an invariant across every new surface (subscription/usage/endpoint/connector/install reads 0 rows of another workspace)? [NFR-Tenancy, Spec SC-011, FR-002/019/027/034/036, Art. II]
- [x] CHK045 Is authz specified such that gated actions require BOTH role AND entitlement, with the server as sole authority? [NFR-Authz, Spec FR-010, Art. III]
- [x] CHK046 Is exactly-once / idempotency specified as a measurable invariant for provider events, usage, deliveries, syncs, and installs, and append-only usage as an invariant (0 successful UPDATE/DELETE)? [NFR-Idempotency/Append-only, Spec SC-002/005/006/008/009/014]
- [x] CHK047 Is error/`{data,meta}` discipline specified so no new route `500`s on malformed input? [NFR-Error discipline, Spec FR-045, SC-013, Art. IX]
- [x] CHK048 Is auditing specified for every commerce/security-relevant event, and rate-limiting/abuse-control for the public/abusable surfaces (billing webhook, outbound delivery, public `/v1`)? [NFR-Observability/Abuse, Spec FR-047, FR-049]
- [x] CHK049 Is secret handling specified as non-reversible hash / secret-managed reference (provider keys, signing secrets, OAuth tokens), never plaintext in graph properties? [NFR-Privacy, Spec Assumption "Connectors ship as..."]
- [ ] CHK050 Are availability/degradation requirements for the durable delivery queue specified (what happens to pending deliveries when the worker/queue store is down — buffered, dropped, or delayed)? [Gap, Spec FR-028, Assumption "interim made durable"]

## Dependencies & Assumptions

- [x] CHK051 Are the dependencies on 041 (principal + API keys), 042 (audit ledger), 043 (observability + rate-limit floor) stated as explicit assumptions? [Assumption, Spec Assumption "Dependencies 041/042/043"]
- [x] CHK052 Is the sandbox-isolation prerequisite (move off the API event loop before exposing third-party code) called out as an assumption the plan MUST satisfy, not inherited, and is the `BillingPort`/Stripe swappability assumption stated? [Assumption, Spec Assumption "sandbox is reused...", Assumption "Payment provider = Stripe"]
- [ ] CHK053 Is the dependency between marketplace (US6) and connectors (US5) / entitlements (US2) reflected as an explicit ordering/prerequisite that an independent test of US6 must account for? [Assumption, Spec US6 "Why this priority"]
- [ ] CHK054 Is the assumption about GDPR erasure being "handled by the compliance epic and reused here" backed by a stated contract/interface this feature relies on, rather than an open hand-off? [Assumption, Spec Assumption "GDPR coexistence"]

## Ambiguities & Conflicts

- [ ] CHK055 Is the node-vs-table modeling decision for Subscription resolved at the requirement level, or deferred to data-model.md in a way that leaves entitlement-aggregate behavior ambiguous? [Ambiguity, Spec Key Entities "Subscription"]
- [ ] CHK056 Is there a resolved policy for in-flight metered usage when a subscription is canceled mid-period (still billed, voided, or reconciled)? [Gap, Spec FR-020, US3 AS4]
- [ ] CHK057 Is the interaction between an entitlement numeric limit and already-existing over-limit resources after a downgrade unambiguous (e.g. existing webhook endpoints above the new `max_webhook_endpoints`)? [Conflict, Spec FR-012 vs Edge "Downgrade below current usage"]
- [ ] CHK058 Is the precedence between role denial and entitlement denial defined when both fail simultaneously (which machine-readable reason is returned)? [Ambiguity, Spec FR-012, SC-003]
