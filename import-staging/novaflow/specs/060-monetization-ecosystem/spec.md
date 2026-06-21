# Feature Specification: Monetization & Ecosystem — Billing, Entitlements, Outbound Webhooks, Connectors & Marketplace

**Feature Branch**: `060-monetization-ecosystem`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-3 billing + Lens-E ecosystem: Stripe billing/plans/seats + usage metering (workspaces has only generic properties jsonb today); plans/entitlements as nodes where entitlement checks become NovaQL aggregates plugged into PolicyService.assertCan; OUTBOUND webhooks reusing the sandbox egress allow-list + quotas + quarantine as transport with idempotency_keys for exactly-once; a Connector SDK (GitHub/Slack/Calendar) turning external objects into typed nodes+edges (the sandbox was built to host these, roadmap 017); a governed Marketplace with package signing + static-scan + declared-egress mapped to EgressPolicy.allowedDomains (roadmap 020)."

## User Scenarios & Testing *(mandatory)*

<!--
  This epic commercializes NovaFlow and opens its ecosystem. Today `workspaces` carries only a generic
  `properties` jsonb and there is no billing package, no plan/entitlement concept, no outbound delivery,
  no connector framework, and no marketplace. Five capabilities ride on the keystones from 041 (real
  principal + API keys), 042 (audit ledger), and 043 (observability + rate-limit floor): (1) Stripe-backed
  billing with plans and seats, (2) usage metering, (3) plan-derived entitlements enforced through the
  existing PolicyService, (4) governed outbound webhooks reusing the sandbox egress allow-list + quotas +
  quarantine with exactly-once delivery, (5) a Connector SDK that turns external objects into typed
  nodes+edges, and (6) a governed Marketplace gating installable packages by signing, static scan, and
  declared egress. Every untrusted/third-party surface (webhook payload templating, connector code,
  marketplace packages) MUST honor Constitution Art. VII (sandbox & egress safety) and Art. VI
  (idempotency & exactly-once).
-->

### User Story 1 - Subscribe a workspace to a paid plan with seats (Priority: P1)

A workspace owner opens billing, picks a paid plan, and pays via the payment provider (Stripe). The
workspace's subscription becomes active with a recorded plan and a seat count derived from the chosen tier.
The owner sees the current plan, the renewal date, the seats in use versus seats purchased, and an invoice
history. When the payment provider reports a state change (payment succeeded, payment failed, subscription
canceled, plan upgraded/downgraded), the workspace's subscription reflects it without manual intervention.

**Why this priority**: Billing is the foundation of commercialization and the prerequisite for every other
story in this epic — entitlements derive from the plan, metering reconciles against the subscription, and
marketplace/connector availability can be plan-gated. The gap analysis flags "Billing / plans / metering /
seats" as the single XL commercialization blocker (`workspaces` has only generic `properties` jsonb today).
Without a durable, provider-reconciled subscription there is nothing to enforce.

**Independent Test**: Create a workspace on the free plan. As the owner, start a subscription to a paid
plan; complete the provider checkout in a test mode. Confirm the workspace shows the active plan, renewal
date, and seat count. Simulate a provider webhook for "payment failed" and confirm the subscription moves to
a past-due state; simulate "subscription canceled" and confirm it reverts to free. Confirm a non-owner
cannot change billing.

**Acceptance Scenarios**:

1. **Given** a workspace owner on the free plan, **When** they choose a paid plan and complete provider checkout, **Then** the workspace's subscription is recorded as active with the plan's tier, seat allotment, and renewal date, and an audit entry is written.
2. **Given** an active paid subscription, **When** the owner views billing, **Then** they see current plan, status, renewal/period-end date, seats purchased, seats in use, and invoice history — scoped to that workspace only.
3. **Given** an active subscription, **When** the payment provider sends a verified state-change event (succeeded / failed / canceled / updated), **Then** the workspace subscription is updated to match and the change is auditable, with each provider event applied exactly once even if delivered twice.
4. **Given** a workspace whose payment fails, **When** the provider reports the failure, **Then** the subscription enters a past-due state (with a grace window) rather than immediately losing access.
5. **Given** a principal who is not a billing administrator, **When** they attempt to start, change, or cancel a subscription, **Then** the request is denied `403`.
6. **Given** an inbound provider event with an invalid or missing signature, **When** it reaches the billing webhook endpoint, **Then** it is rejected with a machine-readable error and no subscription state is changed.

---

### User Story 2 - Plan entitlements gate features through the existing authority (Priority: P1)

Each plan grants a set of entitlements (feature flags and numeric limits such as max seats, max active
connectors, max webhook endpoints, monthly metered-event allowance, marketplace install allowance). When a
principal attempts a plan-gated action, the server checks the workspace's current entitlements as part of
the same authorization path that already enforces role-based access, and denies the action with a clear,
machine-readable reason when the plan does not permit it (or a limit is exhausted). An admin can see, for
the current plan, which entitlements are granted and how much of each limited resource is consumed.

**Why this priority**: Entitlements are what make a plan mean something; without enforcement, paying and not
paying are indistinguishable. The gap analysis specifies entitlement checks as NovaQL aggregates plugged
into `PolicyService.assertCan`, reusing the single authorization seam rather than scattering plan checks
across routes (Constitution Art. III, Art. X). It is P1 alongside billing because billing without
enforcement delivers no commercial value.

**Independent Test**: Put a workspace on a plan whose entitlement is `max_webhook_endpoints = 1`. Create one
webhook endpoint (succeeds). Attempt to create a second (denied with a machine-readable "entitlement limit
reached" error, not a `500`). Upgrade the plan to one allowing 5; confirm the second endpoint can now be
created. Toggle a boolean entitlement off and confirm the gated feature is refused while role permits it.

**Acceptance Scenarios**:

1. **Given** a plan that grants a feature entitlement, **When** a permitted principal performs the gated action, **Then** the action succeeds because both role AND entitlement allow it.
2. **Given** a plan that does NOT grant a feature entitlement, **When** a principal whose role would otherwise permit the action attempts it, **Then** the action is denied `403` with a machine-readable entitlement reason distinct from a role denial.
3. **Given** a plan with a numeric limit (e.g. max active connectors), **When** the workspace is at the limit and a principal attempts to add one more, **Then** the action is denied with a machine-readable "limit reached" error and the current/limit counts are reported.
4. **Given** a workspace at a limit, **When** the plan is upgraded to a higher limit, **Then** the previously-blocked action now succeeds without any code change or restart.
5. **Given** any entitlement check, **When** it runs, **Then** it is evaluated through the same authorization seam (`PolicyService.assertCan`) as role checks — there is no plan-gated route that bypasses it.
6. **Given** an admin viewing the plan page, **When** they open entitlements/usage, **Then** they see each granted entitlement and, for each limited resource, current consumption versus the plan limit, scoped to that workspace.

---

### User Story 3 - Meter billable usage durably and reconcilably (Priority: P2)

The system records billable usage events (for example: seats occupied, metered actions such as workflow runs
or connector syncs, outbound webhook deliveries, API calls against the public `/v1` API) as durable,
append-only, idempotent records attributed to a workspace and a billing period. An admin sees a usage
dashboard for the current period. Where a plan meters usage to the provider, the recorded usage is reported
to the payment provider for the period and reconciles with what the provider invoices, with no double
counting on retries.

**Why this priority**: Metering turns activity into revenue and into the consumption numbers entitlement
limits compare against (US2). It is P2 because billing (US1) and entitlement enforcement (US2) deliver a
working commercial product on their own; metering for usage-based billing and reconciliation builds on top.
It must be durable and idempotent (Constitution Art. V append-only, Art. VI exactly-once) because usage that
is lost or double-counted is a billing-correctness defect.

**Independent Test**: Trigger a metered action (e.g. a connector sync) and confirm exactly one usage record
is written for the workspace/period. Re-deliver the same triggering event with the same idempotency key and
confirm the count does not increase. Open the usage dashboard and confirm the period total matches. Confirm
a workspace cannot see another workspace's usage.

**Acceptance Scenarios**:

1. **Given** a metered action occurs, **When** the system records it, **Then** exactly one durable usage record exists for that action, attributed to the correct workspace and billing period.
2. **Given** the same metered action is reported twice with the same idempotency key (retry), **When** both arrive, **Then** the period usage total increases by exactly one (no double count).
3. **Given** recorded usage, **When** an admin opens the usage dashboard, **Then** they see per-metric totals for the current period for their workspace only (Art. II).
4. **Given** a billing period with usage-based metering, **When** the period closes, **Then** the period's usage is reported to the payment provider and the reported total equals the durable recorded total (reconcilable).
5. **Given** usage records, **When** anyone attempts to update or delete a recorded usage event, **Then** the record cannot be mutated (append-only); corrections are new compensating records, never overwrites.

---

### User Story 4 - Deliver outbound webhooks safely and exactly-once (Priority: P2)

A workspace admin registers an outbound webhook endpoint (a destination URL, a set of subscribed event
types, and a signing secret). When a subscribed event occurs (e.g. a node is created, an edge is linked, a
subscription changes), the system delivers a signed payload to the destination through the existing egress
allow-list, under the sandbox's per-call quotas, retrying failed deliveries with backoff and quarantining an
endpoint that persistently fails or abuses. Each delivery carries an idempotency key so the receiver can
dedupe, and the system never sends the same logical event to the same endpoint more than once on its own
retries. The admin sees delivery history (attempts, status, response code) and can disable/rotate an
endpoint.

**Why this priority**: Outbound webhooks are the core integration primitive and the gap analysis names them
explicitly: "reuse the sandbox egress allow-list + quotas + quarantine as the delivery transport;
`idempotency_keys` for exactly-once." They depend on the API-key/real-principal keystone (041) and the audit
ledger (042). P2 because they are an ecosystem extension rather than the commercial floor (US1/US2). They
are a primary surface for Constitution Art. VII (egress safety) and Art. VI (exactly-once).

**Independent Test**: Register an endpoint pointing at an allow-listed test receiver subscribed to
`node.created`. Create a node and confirm exactly one signed delivery arrives, with a verifiable signature
and an idempotency key. Point an endpoint at a non-allow-listed host and confirm delivery is refused by the
egress policy. Make the receiver fail repeatedly and confirm retries with backoff, then quarantine; confirm a
quarantined endpoint stops receiving and is surfaced to the admin.

**Acceptance Scenarios**:

1. **Given** a registered endpoint subscribed to an event type, **When** an event of that type occurs, **Then** the system delivers exactly one signed payload to the destination and records the attempt.
2. **Given** a destination host not on the egress allow-list, **When** an endpoint targeting it is registered or a delivery is attempted, **Then** the request is refused by the egress policy with a machine-readable error and no call leaves the network (Art. VII deny-by-default).
3. **Given** a delivery that fails (timeout / 5xx / connection error), **When** the system retries, **Then** retries use bounded backoff under the per-call quota, and the same logical event carries a stable idempotency key across all attempts so the receiver can dedupe.
4. **Given** an endpoint that fails persistently past a threshold (or exceeds its quota / abuses), **When** the threshold is crossed, **Then** the endpoint is quarantined: further deliveries are suspended and the condition is surfaced to the admin (Art. VII quarantine).
5. **Given** delivered payloads, **When** the receiver validates the signature with the endpoint's secret, **Then** valid signatures verify and tampered payloads fail verification.
6. **Given** an admin, **When** they view an endpoint, **Then** they see delivery history (per-attempt timestamp, status, response code, next-retry) for their workspace only, and can disable, re-enable, or rotate the secret.
7. **Given** webhook payload templating that interpolates event data, **When** a delivery is built, **Then** the templating runs under sandbox constraints and cannot read data outside the event's workspace or exceed quotas.

---

### User Story 5 - Connectors turn external objects into typed nodes and edges (Priority: P2)

A workspace admin connects an external service (GitHub, Slack, or Calendar) by authorizing it and choosing
what to sync. A connector, running inside the quota-bound, egress-restricted sandbox, pulls external objects
(issues, pull requests, messages, events) and maps them into typed NovaFlow nodes with edges that capture
the real cross-tool relationships (e.g. a GitHub PR node linked to the task it closes). Syncs are idempotent:
re-running a sync updates the existing nodes rather than duplicating them. The connector can only reach the
external domains it declares, and the admin sees connector status, last sync, and item counts.

**Why this priority**: Connectors make NovaFlow's graph the system of record across tools and are called out
as a high-value Lens-E item ("external objects → typed nodes+edges; cross-tool relationships are native
edges; the sandbox was built to host these, roadmap 017"). They depend on the sandbox (egress + quotas), API
keys (041), and idempotency (Art. VI). P2 because they extend rather than establish the commercial product;
they are a primary Art. VII (sandbox/egress) and Art. VI (idempotent sync) surface, and Art. I (graph
integrity — no duplicate nodes for the same external object).

**Independent Test**: Connect a test GitHub source and run a sync that imports two issues; confirm two typed
nodes exist with the expected edges and no duplicates. Re-run the sync with one issue changed; confirm the
existing node is updated (still two nodes) and the changed field reflects the new value. Configure a connector
whose declared egress is only `api.github.com` and confirm an attempt to reach any other host is refused.
Confirm a synced node carries `workspace_id` and is unreachable from another workspace.

**Acceptance Scenarios**:

1. **Given** an authorized external source, **When** a sync runs, **Then** each external object becomes (or updates) exactly one typed node in the connecting workspace, with edges representing its real relationships, and no duplicate node is created for the same external object on re-sync (stable external-id mapping).
2. **Given** a connector, **When** it executes, **Then** it runs inside the sandbox under CPU/wall-clock/memory/external-call quotas, and a runaway is killed and quarantined (Art. VII).
3. **Given** a connector that declares a set of egress domains, **When** it attempts a network call, **Then** only calls to its declared (and admin-allow-listed) domains succeed and all others are refused (Art. VII deny-by-default).
4. **Given** a sync, **When** it is interrupted and retried, **Then** the retry produces exactly one set of nodes/edges (idempotent on external id), surviving reconnect (Art. VI).
5. **Given** synced nodes/edges, **When** any read/query/traversal runs, **Then** they are scoped to the connecting workspace and never reachable from another workspace (Art. II).
6. **Given** an admin, **When** they view connectors, **Then** they see each connector's status, declared egress, last sync time, item counts, and any quarantine/error state — for their workspace only.
7. **Given** a Connector SDK, **When** a developer defines a connector, **Then** the SDK exposes a typed contract for declaring source auth, declared egress domains, an external-object → node/edge mapping, and a sync entrypoint, with no access to host internals beyond the sandbox surface (Art. X ports).

---

### User Story 6 - A governed marketplace gates installable packages (Priority: P3)

A developer submits a package (a connector or workflow extension) to a marketplace with a manifest declaring
its required egress domains and permissions. Before the package becomes installable, it must be
cryptographically signed and pass a static scan; the package's declared egress is mapped to the egress
policy's allowed domains so that, once installed in a workspace, it can reach only the domains it declared. A
workspace admin browses the marketplace, sees each package's publisher, declared permissions, declared
egress, and signature/scan status, and installs an approved package — which provisions it within the
workspace's plan entitlements and the egress allow-list. An admin can uninstall a package, after which it can
no longer run or reach the network.

**Why this priority**: The marketplace is the governance layer over third-party code and the most advanced
ecosystem build (roadmap 020): "signing + static-scan + declared-egress." It depends on connectors (US5),
entitlements (US2), and the egress policy. It is P3 because it sits atop everything else and is the last
mile of the ecosystem; it is a critical Art. VII surface (third-party code) and must never widen egress
beyond what a package declares and an admin approves.

**Independent Test**: Submit a package with a manifest declaring egress `["api.example.com"]`. Confirm it is
not installable until it is signed and passes the static scan. Tamper with the package after signing and
confirm the signature no longer verifies and it cannot be installed. Install an approved package into a
workspace and confirm the workspace's effective egress allow-list now includes exactly `api.example.com`
(and nothing more from the package); attempt a call from the installed package to a non-declared host and
confirm it is refused. Uninstall and confirm the package can no longer run or reach the network.

**Acceptance Scenarios**:

1. **Given** a submitted package, **When** it has not been signed or has not passed the static scan, **Then** it is not installable and its marketplace listing shows the unmet gate.
2. **Given** a signed package, **When** the package bytes are altered after signing, **Then** signature verification fails and the package is rejected for install (Art. VI/VII integrity).
3. **Given** a package whose manifest declares a set of egress domains, **When** it is installed in a workspace, **Then** the workspace's egress policy `allowedDomains` is extended by exactly the package's declared domains (intersected with any admin allow-list), and the installed package can reach no other host.
4. **Given** the static scan finds a disallowed capability or undeclared egress in a package, **When** submission is evaluated, **Then** the package fails the gate with a machine-readable reason and is not listed as installable.
5. **Given** a workspace at its plan's install allowance, **When** an admin attempts to install one more package, **Then** the install is denied by the entitlement check (US2) with a machine-readable "limit reached" error.
6. **Given** an installed package, **When** an admin uninstalls it, **Then** the package can no longer execute, its contributed egress domains are removed from the workspace's allow-list, and the removal is auditable.
7. **Given** a marketplace browser, **When** an admin views a package, **Then** they see publisher identity, declared permissions, declared egress, signature status, and scan status before deciding to install.

---

### Edge Cases

- **Provider webhook replay / out-of-order**: a billing provider event delivered twice, or an older event arriving after a newer one, MUST be applied at most once and MUST NOT roll the subscription back to a stale state (event ordering / dedup by provider event id).
- **Unsigned or forged billing event**: an event at the billing webhook with a missing/invalid provider signature changes no state and returns a machine-readable error (never a `500`).
- **Seat over-allocation**: adding a member beyond the purchased seat count is refused (or flagged for proration per the plan's policy), and the seats-in-use count can never silently exceed seats-purchased without a recorded reason.
- **Downgrade below current usage**: downgrading to a plan whose limits are below current consumption (more connectors/endpoints than the new plan allows) is handled by a defined policy — blocked, or accepted with the excess disabled — never leaving the workspace in an unenforceable state.
- **Entitlement check during provider outage**: if the live subscription state is briefly unreachable, entitlement enforcement falls back to the last durably-recorded subscription/plan, never silently granting unpaid access.
- **Free/no subscription**: a workspace with no paid subscription resolves to the free plan's entitlements; absence of a subscription never throws or blank-screens (Art. IX).
- **Webhook to internal/loopback address**: a destination resolving to a private/loopback/link-local address is refused by the egress policy (SSRF protection), even if syntactically a URL.
- **Webhook payload contains cross-workspace data**: the payload templating can reference only the triggering event's own workspace data; any attempt to traverse to another workspace is blocked (Art. II).
- **Connector duplicate external id**: two external objects with the same external id (or a re-sync) MUST map to exactly one node; a colliding external id from a different source is namespaced so it does not clobber an unrelated node.
- **Connector token expiry / revocation**: an expired or revoked external credential fails the sync gracefully with a machine-readable error and a surfaced status, never a crash or partial duplicate import.
- **Sandbox runaway during connector/webhook templating**: a connector or template that exceeds CPU/wall-clock/memory/external-call quota is killed and quarantined and MUST NOT starve the API event loop (Art. VII; gap-analysis call-out that the sandbox sync-loop limit is in-process — isolation is required before exposing third-party code).
- **Marketplace package declaring no egress but calling out**: a package that attempts any network call without declaring the domain is refused at runtime (declared-egress is the ceiling).
- **Re-publishing a package version**: an already-published, signed version is immutable; a change requires a new version that is re-signed and re-scanned (no silent swap under a fixed version).
- **Uninstall while running**: uninstalling a package mid-execution terminates it safely and removes its egress grants; no orphaned egress remains.
- **Idempotency-Key reuse across different bodies**: reusing an `Idempotency-Key` with a different request body (subscription change, endpoint create, install) is a conflict, not a silent overwrite (Art. VI).
- **Metering for a deleted/erased workspace**: usage and audit for an erased workspace are reconcilable with the append-only audit and GDPR erasure (crypto-shred / pseudonymize, never history deletion — Art. V/VIII).

## Requirements *(mandatory)*

### Functional Requirements

#### Billing, plans & seats

- **FR-001**: System MUST let a workspace billing administrator subscribe the workspace to a plan via the payment provider (Stripe) and MUST record the resulting subscription (plan tier, status, seat allotment, current-period dates) durably against the workspace.
- **FR-002**: System MUST expose the current subscription state to authorized admins: plan, status, period/renewal date, seats purchased, seats in use, and invoice history — scoped to that workspace only (Art. II).
- **FR-003**: System MUST accept inbound payment-provider events only when their provider signature verifies, and MUST reject unsigned/forged events with a machine-readable error and zero state change (never a `500`).
- **FR-004**: System MUST apply each provider event exactly once (dedup by provider event id) and MUST NOT regress the subscription to a stale state on a replayed or out-of-order event (Art. VI).
- **FR-005**: System MUST reflect provider-driven lifecycle transitions (active, past-due/grace, canceled, upgraded, downgraded) in the durable subscription state without manual intervention.
- **FR-006**: System MUST treat a workspace with no paid subscription as being on the free plan and MUST never throw or blank-screen on the absence of a subscription (Art. IX).
- **FR-007**: System MUST restrict all billing actions (subscribe, change plan, cancel, manage payment method) to a billing-administrator role and MUST deny others `403`.
- **FR-008**: System MUST enforce the relationship between seats purchased and seats in use so that occupied seats never silently exceed purchased seats without a recorded reason (block or proration policy), and MUST surface seat usage to admins.

#### Entitlements

- **FR-009**: System MUST represent each plan's entitlements (boolean feature flags and numeric limits) and MUST derive a workspace's effective entitlements from its current subscription (free plan when none).
- **FR-010**: System MUST evaluate every plan-gated action through the existing authorization seam (`PolicyService.assertCan`) so that an action succeeds only when BOTH the role AND the entitlement permit it; no plan-gated route may bypass this seam (Art. III, Art. X).
- **FR-011**: System MUST express entitlement checks (especially numeric-limit checks against current consumption) as NovaQL aggregates over the graph, so limits compare live workspace state to the plan limit.
- **FR-012**: System MUST deny a plan-gated action that the plan does not permit (or whose numeric limit is exhausted) with a machine-readable reason distinct from a role denial, and MUST report current-versus-limit counts for numeric limits.
- **FR-013**: System MUST apply an upgraded plan's higher limits/flags on the next request after the subscription changes, with no restart or redeploy.
- **FR-014**: System MUST expose to admins, per current plan, the granted entitlements and per-limit consumption-versus-limit, scoped to that workspace.
- **FR-015**: System MUST, when live subscription state is briefly unavailable, fall back to the last durably-recorded plan for entitlement decisions and MUST never silently grant a paid-only entitlement to an unpaid workspace.

#### Usage metering

- **FR-016**: System MUST record billable usage events (at minimum: seats, metered actions such as workflow/connector runs, outbound webhook deliveries, and public `/v1` API calls) as durable, append-only records attributed to a workspace and billing period.
- **FR-017**: System MUST make usage recording idempotent via a natural/idempotency key so a retried report of the same event increments the period total by exactly one (Art. VI).
- **FR-018**: System MUST prevent mutation or deletion of recorded usage events (append-only, Art. V); corrections MUST be new compensating records, never overwrites.
- **FR-019**: System MUST present a per-period, per-metric usage dashboard to authorized admins, scoped to their workspace only (Art. II).
- **FR-020**: System MUST, for usage-metered plans, report a billing period's usage to the payment provider such that the reported total equals the durable recorded total (reconcilable, no double counting on retry).

#### Outbound webhooks

- **FR-021**: Workspace admins MUST be able to register an outbound webhook endpoint (destination URL, subscribed event types, signing secret) and to disable, re-enable, and rotate its secret.
- **FR-022**: System MUST sign every outbound delivery so a receiver can verify authenticity with the endpoint's secret, and a tampered payload MUST fail verification.
- **FR-023**: System MUST send outbound deliveries only to destinations permitted by the egress allow-list and MUST refuse destinations resolving to private/loopback/link-local/internal addresses (SSRF protection), with a machine-readable error and no network call on refusal (Art. VII deny-by-default).
- **FR-024**: System MUST attach a stable idempotency key to each logical event delivery so the system never re-sends the same logical event to the same endpoint on its own retries, and the receiver can dedupe (Art. VI).
- **FR-025**: System MUST retry failed deliveries with bounded backoff under the sandbox per-call quotas, and MUST quarantine an endpoint that fails persistently past a threshold or exceeds its quota/abuses, suspending further delivery and surfacing the condition to the admin (Art. VII quarantine).
- **FR-026**: System MUST run any webhook payload templating under sandbox constraints (quotas) and MUST prevent it from reading data outside the triggering event's workspace (Art. II, Art. VII).
- **FR-027**: System MUST record per-endpoint delivery history (attempt timestamp, status, response code, next-retry) and expose it to admins for their workspace only.
- **FR-028**: System MUST make the webhook delivery queue/state durable (not in-memory) so deliveries survive a restart and exactly-once guarantees hold across instances (Constitution Security Requirements: durable state).

#### Connectors

- **FR-029**: System MUST provide a Connector SDK exposing a typed contract for declaring source authentication, declared egress domains, an external-object → node/edge mapping, and a sync entrypoint, with no access to host internals beyond the sandbox surface (Art. X ports).
- **FR-030**: System MUST execute connectors inside the quota-bound, egress-restricted sandbox; a runaway MUST be killed and quarantined and MUST NOT be able to starve the API event loop (Art. VII; isolate before exposing — gap-analysis risk).
- **FR-031**: System MUST restrict a connector's network egress to its declared domains intersected with the admin allow-list, refusing all other hosts deny-by-default (Art. VII).
- **FR-032**: System MUST map each external object to exactly one typed node in the connecting workspace via a stable external-id mapping, creating real relationship edges, and MUST NOT create duplicate nodes for the same external object on re-sync (Art. I graph integrity, Art. VI idempotency).
- **FR-033**: System MUST make connector sync idempotent and resumable so an interrupted-and-retried sync produces exactly one set of nodes/edges, surviving reconnect (Art. VI).
- **FR-034**: System MUST scope all connector-produced nodes and edges to the connecting workspace so they are never reachable from another workspace (Art. II).
- **FR-035**: System MUST handle expired/revoked external credentials by failing the sync gracefully with a machine-readable error and a surfaced status, never crashing or producing a partial duplicate import.
- **FR-036**: System MUST surface per-connector status (last sync, item counts, declared egress, quarantine/error state) to admins for their workspace only, and MUST provide GitHub, Slack, and Calendar connectors as first-party implementations of the SDK.

#### Marketplace

- **FR-037**: System MUST require a submitted package to be cryptographically signed AND to pass a static scan before it becomes installable, and MUST show the unmet gate on the listing otherwise.
- **FR-038**: System MUST verify a package's signature at install time and MUST reject a package whose bytes were altered after signing (integrity, Art. VI/VII).
- **FR-039**: System MUST treat a package manifest's declared egress as the ceiling: on install, the workspace's egress `allowedDomains` is extended by exactly the package's declared domains intersected with the admin allow-list, and the installed package can reach no other host (Art. VII).
- **FR-040**: System MUST fail the gate, with a machine-readable reason, for a package whose static scan finds a disallowed capability or undeclared egress.
- **FR-041**: System MUST enforce plan install-allowance entitlements at install time (US2/FR-010), denying installs beyond the allowance with a machine-readable "limit reached" error.
- **FR-042**: System MUST let an admin uninstall an installed package such that it can no longer execute and its contributed egress domains are removed from the workspace allow-list with no orphaned grant, and the removal MUST be auditable.
- **FR-043**: System MUST treat a published, signed package version as immutable; a change MUST require a new version that is re-signed and re-scanned (no silent swap under a fixed version).
- **FR-044**: System MUST present, per package, publisher identity, declared permissions, declared egress, signature status, and scan status before an admin installs.

#### Cross-cutting (API, audit, idempotency, observability)

- **FR-045**: All new routes MUST use the `{ data, meta }` envelope, machine-readable error codes, `/v1` versioning, and MUST never return `500` for bad input (Art. IX).
- **FR-046**: All unsafe writes (subscribe/change/cancel, endpoint create/rotate, connector connect/sync trigger, package install/uninstall, usage report) MUST honor an `Idempotency-Key` so a retried write produces exactly one effect, and reuse of a key with a different body MUST be a conflict, not an overwrite (Art. VI).
- **FR-047**: System MUST append an audit-log entry for every security/commerce-relevant event (subscription change, provider event applied, entitlement-limit denial, endpoint create/rotate/quarantine, connector connect/sync/quarantine, package install/uninstall/gate-failure) to the append-only `audit_log` (Art. V).
- **FR-048**: System MUST emit structured logs with request ids and a metrics surface for delivery success/failure, sync outcomes, entitlement denials, and provider-event processing (Constitution: observability not optional).
- **FR-049**: Public/abusable surfaces introduced here (the billing webhook receiver, outbound delivery, public `/v1` API metering path) MUST be rate-limited with abuse controls before shipping (Constitution Security Requirements).

### Key Entities *(graph model)*

- **Plan** (node type `Plan`): a purchasable tier; attributes name, price reference (provider price/product id), seat allotment, and a set of entitlements (boolean flags + numeric limits). May be workspace-global catalog nodes. Entitlement values are read by `PolicyService` via NovaQL aggregates.
- **Subscription** (node type `Subscription`, lives in a workspace): the binding of a Workspace to a Plan; attributes provider subscription id, status (active/past-due/canceled/trialing), current-period start/end, seats purchased. Edge `SUBSCRIBES_TO` from the Workspace to a Plan. The durable source of truth reconciled against the provider.
- **Entitlement** (modeled on Plan + consumption aggregates): a named capability or limit; effective entitlement = the workspace's current Plan's grant, compared (for limits) against a NovaQL aggregate of current consumption (e.g. count of active `Connector` nodes). Consumed inside `assertCan`.
- **UsageRecord** (append-only record, workspace + period scoped): one billable event; attributes metric, quantity, timestamp, billing period, idempotency key, source. Append-only (Art. V); never mutated. Reported to the provider and reconciled.
- **WebhookEndpoint** (node type `WebhookEndpoint`, lives in a workspace): a delivery destination; attributes destination URL, subscribed event types, non-reversible signing secret reference, status (active/disabled/quarantined), failure counters. Edges may link it to the event sources it subscribes to.
- **WebhookDelivery** (durable delivery record): one attempt to deliver one logical event to one endpoint; attributes logical-event id, idempotency key, attempt number, status, response code, next-retry time. Durable queue/state (FR-028), feeds delivery history.
- **Connector** (node type `Connector`, lives in a workspace): an installed external integration; attributes provider (github/slack/calendar), source auth reference, declared egress domains, sync schedule/state, last-sync, item counts, status (active/error/quarantined). Runs in the sandbox.
- **ExternalObjectMapping** (record/edge keyed by external id): the stable `(connector, external id) → node` mapping guaranteeing one node per external object (FR-032); the anchor for idempotent re-sync.
- **Connector-produced nodes/edges**: typed nodes (e.g. `GithubPullRequest`, `SlackMessage`, `CalendarEvent`) and edges capturing real cross-tool relationships (e.g. PR `CLOSES` task), each carrying `workspace_id`.
- **MarketplacePackage** (node type, marketplace catalog): a submittable connector/extension; attributes publisher identity, version (immutable once published), manifest (declared permissions + declared egress), signature, signature-status, scan-status, install allowance impact. New versions are new immutable nodes.
- **PackageInstallation** (node type, lives in a workspace): an installed package in a workspace; attributes package+version reference, contributed egress domains, status. Edge from the Workspace; removal cleans up contributed egress grants (FR-042).
- **EgressPolicy / allowedDomains** (existing sandbox policy): the deny-by-default allow-list extended by connector/package declared egress intersected with the admin allow-list (Art. VII); the single ceiling for all outbound calls (webhooks, connectors, packages).
- **Audit entry** (`audit_log` row, append-only): the immutable record of each commerce/security-relevant event (FR-047).
- **Idempotency key** (`idempotency_keys` row): the natural-key guard giving exactly-once for provider events, deliveries, syncs, installs, and usage reports (Art. VI).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A workspace owner can complete a paid subscription (provider checkout to active subscription with recorded plan/seats/renewal) in under 3 minutes, and 100% of subscriptions are reflected in durable per-workspace state.
- **SC-002**: 100% of payment-provider events with a valid signature are applied exactly once (verified by replaying the same provider event id and observing one state change); 100% of events with an invalid/missing signature change zero state and return a typed error (0 `500`s).
- **SC-003**: Every plan-gated action is enforced through `PolicyService.assertCan` — an invariant test proves there is no plan-gated path that grants a paid-only feature or exceeds a numeric limit when the plan does not permit it (0 entitlement bypasses), with a denial reason distinct from a role denial.
- **SC-004**: An upgraded plan's higher limits/flags take effect on the next request after the subscription change, with 0 restarts required.
- **SC-005**: Recorded usage is exactly-once: replaying the same metered event with the same idempotency key increases the period total by 0; and a usage-metered period reported to the provider matches the durable recorded total to the unit (0 reconciliation drift).
- **SC-006**: Usage records are immutable — an invariant test confirms 0 successful UPDATE/DELETE of a recorded usage event (Art. V).
- **SC-007**: Outbound webhooks never breach egress policy: an invariant test confirms 0 deliveries leave the network to a non-allow-listed or private/loopback/internal host, across the adversarial pass (Art. VII, SSRF).
- **SC-008**: Outbound webhook delivery is exactly-once per logical event per endpoint on system-side retries (0 duplicate logical deliveries from internal retries), signatures verify for untampered payloads and fail for tampered ones (100%), and a persistently-failing endpoint is quarantined within its defined threshold.
- **SC-009**: Connector re-sync is idempotent: importing N external objects then re-syncing yields exactly N nodes (0 duplicates), and a changed external object updates its single existing node (verified by an invariant test on the external-id mapping).
- **SC-010**: Connector and package egress is bounded: an invariant test confirms 0 successful network calls from a connector/installed package to a host outside its declared (and admin-allow-listed) domains (Art. VII).
- **SC-011**: Cross-workspace isolation holds across every new surface: an account/connector/webhook/package bound to workspace A reads, queries, or mutates 0 rows of workspace B (Art. II invariant test).
- **SC-012**: An unsigned or scan-failing marketplace package is installable in 0 cases; a package tampered after signing fails verification in 100% of install attempts; uninstalling a package removes 100% of its contributed egress grants (0 orphaned grants).
- **SC-013**: No new route returns HTTP `500` for malformed input (bad provider event, over-limit install, non-allow-listed endpoint, unknown scope); every such case returns a typed, machine-readable error.
- **SC-014**: A retried unsafe write carrying the same `Idempotency-Key` produces exactly one effect (1 subscription change / 1 endpoint / 1 install / 1 usage record), 0 duplicates; reusing a key with a different body is rejected as a conflict.
- **SC-015**: A sandbox runaway in a connector or webhook template is killed within its quota and never blocks the API event loop — measured by API responsiveness staying within its latency budget while a runaway runs (Art. VII; in-process-sandbox risk mitigated).

## Assumptions

- **Payment provider = Stripe** for v1, integrated through a `BillingPort` so the provider can be swapped without touching routes (Art. X). Subscriptions, seats, invoices, and usage reporting use Stripe primitives (Products/Prices, Subscriptions, Subscription Items / usage records); the exact API surface is a HOW decision for plan.md.
- **Plans/entitlements are nodes** (per the gap analysis) so entitlement checks become NovaQL aggregates plugged into `PolicyService.assertCan`; the free plan is the implicit default for any workspace without an active subscription.
- **The billing-administrator role** is drawn from the existing role matrix (`packages/permissions/src/roles.ts`); it maps to `workspace:manage` (or a dedicated `billing:manage` action added to the `Action` union) — the exact gate is finalized in plan.md, reusing 041's principal/role authority, not a new claim.
- **The sandbox is reused as the egress/quotas/quarantine transport** for outbound webhooks, connectors, and marketplace packages, per the gap analysis. The gap analysis flags that the sandbox sync-loop limit is currently in-process (`runner.ts`); this epic ASSUMES the sandbox is (or is being) isolated to a worker/subprocess before third-party code is exposed, and the plan MUST address this isolation rather than inherit the API event-loop blast radius (Art. VII).
- **`EgressPolicy.allowedDomains`** is the single deny-by-default allow-list; connector and package declared egress extend it only by intersection with an admin allow-list — declared egress is a ceiling, never an automatic grant of arbitrary hosts.
- **Existing tables are reused**: `workspaces`, `accounts`, `workspace_members`, `nodes`, `edges`, `crdt_ops`, `crdt_snapshots`, `audit_log`, `idempotency_keys`. New durable state (subscriptions, usage records, webhook delivery queue, external-object mappings, package registry) is introduced by the plan as nodes and/or dedicated tables; durable delivery/usage state is NOT in-memory (Security Requirements).
- **Connectors ship as GitHub, Slack, and Calendar** first-party implementations of the Connector SDK for v1; additional providers come through the same SDK + marketplace. Connector auth (OAuth tokens etc.) is stored as a non-reversible/secret-managed reference, never plaintext in graph properties.
- **Marketplace governance v1** = package signing + a static scan + declared-egress mapping (roadmap 020). The static scanner's depth (and whether third-party code runs at all pre-approval) is a HOW decision for plan.md; the gate (signed AND scanned before installable) is fixed here.
- **Idempotency & audit reuse 041/042/043 infrastructure**: `idempotency_keys` gives exactly-once; `audit_log` (append-only triggers) records events; the observability/rate-limit floor from 043 backs metrics, structured logs, and the rate limiting on the billing webhook and public API surfaces. If the durable rate-limit/queue store is unavailable, this epic ships a minimal interim made durable when the shared store lands.
- **Dependencies 041 (real principal + API keys), 042 (audit ledger wired into routes), 043 (observability + rate-limit floor) are in place**; webhooks/connectors authenticate via API keys (041), every event is audited (042), and delivery/sync are observable and rate-limited (043).
- **GDPR coexistence**: usage and audit for an erased workspace/account reconcile with the append-only audit via crypto-shred/pseudonymize (Art. V/VIII), never by deleting history; this is handled by the compliance epic and reused here.
- **Mobile scope**: management UIs (billing, entitlements/usage, webhooks, connectors, marketplace) target web first; mobile parity follows via the shared `api-client`/`view-blocks` packages (Art. X) and is not gating for v1.
