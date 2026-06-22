# Tasks: Monetization & Ecosystem — Billing, Entitlements, Outbound Webhooks, Connectors & Marketplace

**Feature Branch**: `060-monetization-ecosystem`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/060-monetization-ecosystem/`

**Prerequisites**: `plan.md` (required), `spec.md` (required for user stories), `research.md`, `data-model.md`, `contracts/`

**Tests**: REQUIRED. The NovaFlow constitution mandates at least one named safety-invariant test per feature plus unit/integration coverage, run under the Vitest `unit` / `integration` / `invariants` projects. DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset.

**Organization**: Tasks are grouped by user story (US1–US6) to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US6); Setup/Foundational/Polish are unlabeled
- Every task includes an EXACT NovaFlow repository path

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the three new domain packages and wire them into the monorepo before any feature work.

- [ ] T001 [P] Create `@novaflow/billing` package skeleton: `packages/billing/package.json` (name, ESM `"type": "module"`, `tsup`/`tsc` build, Vitest), `packages/billing/tsconfig.json` (extends root, `strict`), and `packages/billing/src/index.ts` (empty barrel). Add `stripe` to `packages/billing/package.json` dependencies (used ONLY inside the adapter).
- [ ] T002 [P] Create `@novaflow/connectors` package skeleton: `packages/connectors/package.json`, `packages/connectors/tsconfig.json`, `packages/connectors/src/index.ts` (empty barrel). Declare dependency on `@novaflow/graph-core`, `@novaflow/workflow-engine`, `@novaflow/shared-kernel`.
- [ ] T003 [P] Create `@novaflow/marketplace` package skeleton: `packages/marketplace/package.json`, `packages/marketplace/tsconfig.json`, `packages/marketplace/src/index.ts` (empty barrel). No third-party deps (uses Node `crypto`).
- [ ] T004 Register the three new packages in the workspace: add them to `pnpm-workspace.yaml` (if not glob-covered), root `tsconfig.json` references, and `turbo.json` pipeline; run `pnpm install` so workspace links resolve. (Depends on T001–T003.)
- [ ] T005 [P] Add `vitest.config.ts` project entries (or confirm glob coverage) for `packages/billing`, `packages/connectors`, `packages/marketplace` under the existing `unit` / `integration` / `invariants` projects in the root `vitest.config.ts`.

**Checkpoint**: New packages typecheck/build empty and are visible to Turborepo + Vitest.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core durable schema, the worker-isolated sandbox host, the entitlement seam on `PolicyService`, new error codes, and config — all six stories depend on these. NO user-story work may begin until this phase is complete.

**⚠️ CRITICAL**: This phase contains the constitution-mandated sandbox-isolation deviation (plan Complexity Tracking) and the single authorization seam every story plugs into.

### Database migrations & schema (all append to existing files after 043's latest)

- [ ] T006 Add `provider_events` dedup migration (exactly-once for billing events) to `packages/database/src/migrations.ts`: table `(provider, provider_event_id, workspace_id, applied_at)` with PK `(provider, provider_event_id)`. Plans & subscriptions are graph `nodes` per data-model.md (no dedicated table). Register table name + `TRUNCATE_ORDER` entry in `packages/database/src/schema.ts`.
- [ ] T007 [P] Add `usage_records` append-only migration to `packages/database/src/migrations.ts`: columns `(id, workspace_id, metric, quantity, period, idempotency_key, source, created)`, unique index on `(workspace_id, idempotency_key)`, and UPDATE/DELETE-blocking triggers reusing the `0002_append_only` pattern. Register in `packages/database/src/schema.ts` (`TABLES` + `TRUNCATE_ORDER`).
- [ ] T008 [P] Add `webhook_deliveries` durable-queue migration to `packages/database/src/migrations.ts`: `(id, workspace_id, endpoint_id, logical_event_id, idempotency_key, attempt, status, response_code, next_retry, created)`, unique on `(endpoint_id, logical_event_id)` for exactly-once-per-logical-event, partial index on `(status, next_retry)` for the dispatcher. Register in `packages/database/src/schema.ts`.
- [ ] T009 [P] Add `external_object_mappings` migration to `packages/database/src/migrations.ts`: `(id, workspace_id, connector_id, external_id, node_id, last_seen)`, unique on `(workspace_id, connector_id, external_id)` (stable, namespaced per connector). Register in `packages/database/src/schema.ts`.
- [ ] T010 [P] Add marketplace persistence migration to `packages/database/src/migrations.ts` per data-model.md: package bytes + signature store (`bytea`/object-store reference) and any non-node install bookkeeping (contributed egress domains for exact uninstall). Register in `packages/database/src/schema.ts`.
- [ ] T011 Extend `packages/database/src/append-only.invariant.test.ts` to assert `usage_records` UPDATE and DELETE are both blocked by triggers (Art. V; SC-006). Add `packages/database/src/schema.integration.test.ts` assertions that all new tables + unique indexes exist after `migrate`. (Depends on T006–T010.)

### Sandbox isolation (plan Complexity-Tracking deviation; Art. VII; SC-015)

- [ ] T012 Add `SandboxHost` port + worker implementation in `packages/workflow-engine/src/sandbox-host.ts`: runs sandboxed code on a `worker_threads` host off the API event loop, enforcing CPU/wall-clock/memory/external-call quotas and killing+quarantining runaways. Export from `packages/workflow-engine/src/index.ts`.
- [ ] T013 Edit `packages/workflow-engine/src/runner.ts` to back the existing runner API by the `SandboxHost` worker (keep the public signature so current callers are untouched), routing synchronous runaways to the worker so they cannot starve the host loop.
- [ ] T014 [P] **Invariant** `packages/workflow-engine/src/sandbox-isolation.invariant.test.ts`: a synchronous CPU runaway inside the sandbox is killed within its quota and does NOT block the host event loop (host stays responsive within its latency budget) — names safety invariant **sandbox-isolation / event-loop-non-starvation** (SC-015). (Depends on T012, T013.)
- [ ] T015 [P] **Invariant** `packages/workflow-engine/src/egress-deny-by-default.invariant.test.ts`: deny-by-default egress holds and declared egress is a *ceiling* — 0 calls leave to a host outside `EgressPolicy.allowedDomains` — names invariant **egress-deny-by-default** (Art. VII). (Depends on T012.)

### Entitlement seam on the single authority (Art. III, Art. X; FR-009/010/011/015)

- [ ] T016 Create `packages/permissions/src/entitlement-service.ts`: `EntitlementService` resolves a workspace's effective entitlements from its current `Subscription` node (free plan when none), evaluates numeric-limit checks as NovaQL aggregates via `@novaflow/novaql`, and falls back to the last durably-recorded plan on provider outage (never grants unpaid access). Define entitlement key/limit types.
- [ ] T017 Edit `packages/permissions/src/policy.ts`: add the `assertCan(principal, action, opts?: { entitlement })` overload so an action succeeds only when BOTH role AND entitlement permit it; default opts off so all existing call sites are unchanged. Edit `packages/permissions/src/index.ts` to export `EntitlementService` + entitlement types. (Depends on T016.)
- [ ] T018 [P] Edit `packages/permissions/src/roles.ts`: add `billing:manage` to the `Action` union and its `MIN_ROLE` mapping (or finalize the chosen reuse of `workspace:manage` per research.md/data-model.md), keeping the server the sole authority.
- [ ] T019 [P] `packages/permissions/src/entitlement-service.unit.test.ts`: free-plan default resolution, boolean-flag grant/deny, numeric limit vs consumption, and provider-outage fallback to last-recorded plan. (Depends on T016.)
- [ ] T020 [P] **Invariant** `packages/permissions/src/entitlement-gate.invariant.test.ts`: there is NO plan-gated path that grants a paid-only feature or exceeds a numeric limit when the plan forbids it, AND the entitlement denial reason is distinct from a role denial — names invariant **entitlement-gate / no-bypass** (Art. III; SC-003). (Depends on T016, T017.)

### Cross-cutting error codes, config & audit actions

- [ ] T021 [P] Edit `packages/shared-kernel/src/` (the `DomainError`/`ErrorCode` taxonomy) to add machine-readable codes: `ENTITLEMENT_DENIED` (distinct from `FORBIDDEN`), `SIGNATURE_INVALID`, `EGRESS_DENIED`, `LIMIT_REACHED` (FR-012/045; SC-013). Re-export from the package barrel.
- [ ] T022 [P] Edit `apps/sync-server/src/config.ts` (043's validated config boundary) to add `STRIPE_*` (secret + webhook signing secret), `WEBHOOK_*` (delivery quotas/retry/quarantine thresholds), `EGRESS_ADMIN_ALLOWLIST`, and sandbox worker options — all validated, never `500` on missing/bad config at boundary.
- [ ] T023 [P] Add the new commerce/security audit action constants (subscription change, provider-event applied, entitlement-limit denial, endpoint create/rotate/quarantine, connector connect/sync/quarantine, package install/uninstall/gate-failure) to the `@novaflow/audit` action enum/registry consumed via `AuditService` (FR-047).

**Checkpoint**: Schema migrated + verified; sandbox runs off the API loop and is proven non-starving; `PolicyService.assertCan` accepts an entitlement gate; new error codes/config/audit actions exist. User stories can now begin (P1 first, or in parallel if staffed).

---

## Phase 3: User Story 1 — Subscribe a workspace to a paid plan with seats (Priority: P1) 🎯 MVP

**Goal**: A billing admin subscribes a workspace to a paid plan (seats, renewal) via Stripe; the durable `Subscription` node reconciles against provider events applied exactly-once; forged/unsigned events change nothing and never `500`.

**Independent Test**: On a free-plan workspace, the owner completes test-mode checkout → workspace shows active plan + renewal + seats; replaying the same provider event id changes state once; "payment failed" → past-due, "canceled" → free; a non-owner is denied `403`; an unsigned event is rejected with a typed error and zero state change.

### Tests for User Story 1 (write first; ensure they FAIL before implementation)

- [ ] T024 [P] [US1] **Invariant** `packages/billing/src/provider-event.invariant.test.ts`: a provider event applied twice (same provider event id) yields exactly one state change, and an out-of-order/older event never regresses the subscription to a stale state — names invariant **provider-event-exactly-once / no-stale-regression** (Art. VI; SC-002).
- [ ] T025 [P] [US1] **Invariant** `apps/sync-server/src/billing-webhook.invariant.test.ts`: an unsigned/forged provider event changes 0 subscription state and returns a typed `SIGNATURE_INVALID` error (never `500`) — names invariant **billing-webhook-signature** (SC-002, SC-013).
- [ ] T026 [P] [US1] `packages/billing/src/subscription-service.integration.test.ts`: DB-backed lifecycle subscribe → active → past-due (grace) → canceled → free, each with an audit entry.
- [ ] T027 [P] [US1] Add US1 route coverage to `apps/sync-server/src/routes.integration.test.ts`: subscribe, view billing (plan/status/renewal/seats purchased+in-use/invoices), non-billing-admin denied `403`, and an `Idempotency-Key` retry produces exactly one subscription change.

### Implementation for User Story 1

- [ ] T028 [P] [US1] Define `BillingPort` in `packages/billing/src/billing-port.ts`: `subscribe`/`changePlan`/`cancel`/`reportUsage`/`verifyEvent` + provider event types (framework-agnostic, swappable).
- [ ] T029 [P] [US1] Implement `StripeBillingAdapter` in `packages/billing/src/stripe-adapter.ts` — the ONLY file importing `stripe` (Products/Prices/Subscriptions/Subscription Items; signature verification via the webhook secret).
- [ ] T030 [P] [US1] Implement `FakeBillingAdapter` in `packages/billing/src/fake-adapter.ts` — in-memory `BillingPort` for unit/integration/invariant tests.
- [ ] T031 [US1] Implement `SubscriptionService` in `packages/billing/src/subscription-service.ts`: create/reconcile a workspace-scoped `Subscription` node (plan tier, status, current-period dates, seats purchased) from provider events, dedup by `(provider, provider_event_id)` against `provider_events` (T006), enforce seats-in-use ≤ seats-purchased (block/proration policy), write an `AuditService` entry per transition, free-plan default when none. (Depends on T006, T028, T030.)
- [ ] T032 [US1] Export `BillingPort`, `SubscriptionService`, adapters, and types from `packages/billing/src/index.ts`. (Depends on T028–T031.)
- [ ] T033 [US1] Implement the signed provider-webhook receiver in `apps/sync-server/src/billing-webhook.ts`: verify provider signature → reject forged/unsigned with `SIGNATURE_INVALID` (never `500`), apply exactly-once via `SubscriptionService`, rate-limited (043 floor). Register it in `apps/sync-server/src/app.ts` and wire `EntitlementService` into the `PolicyService` instance. (Depends on T017, T031.)
- [ ] T034 [US1] Mount billing routes in `apps/sync-server/src/routes.ts` (all `{ data, meta }`, JSON-schema validated, `/v1`, `Idempotency-Key` on unsafe writes, audited, gated on `billing:manage`): `POST /v1/billing/subscribe`, `POST /v1/billing/change-plan`, `POST /v1/billing/cancel`, `GET /v1/billing` (plan/status/renewal/seats/invoices, workspace-scoped). (Depends on T031, T032.)
- [ ] T035 [P] [US1] Add a billing read-model in `packages/view-blocks/src/billing.ts` (plan, status, renewal, seats purchased vs in-use, invoice history) + export from `packages/view-blocks/src/index.ts`.
- [ ] T036 [P] [US1] Extend `packages/api-client/src/client.ts` + `packages/api-client/src/types.ts` with billing methods and `Plan`/`Subscription`/invoice types; map new error codes in `packages/api-client/src/errors.ts`; cover in `packages/api-client/src/client.integration.test.ts`.
- [ ] T037 [US1] Build `apps/web/src/components/billing-page.tsx` (plan/seats/renewal/invoices + subscribe/change/cancel, role-gated affordances only) and the `apps/web/src/hooks/use-billing.ts` TanStack Query hooks; route it in `apps/web/src/app.tsx`. (Depends on T036.)

**Checkpoint**: US1 is independently functional — a workspace can subscribe, see state, and reconcile provider events exactly-once; forged events are safe.

---

## Phase 4: User Story 2 — Plan entitlements gate features through the existing authority (Priority: P1)

**Goal**: Plan entitlements (boolean flags + numeric limits) are enforced through `PolicyService.assertCan` so an action needs role AND entitlement; over-limit is a typed `LIMIT_REACHED`; an upgrade lifts limits on the next request with no restart; admins see grants + consumption-vs-limit.

**Independent Test**: On a plan with `max_webhook_endpoints = 1`, create one endpoint (ok), the second is denied with `LIMIT_REACHED` (not `500`); upgrade to 5 → second succeeds with no restart; toggling a boolean entitlement off refuses the gated feature while role permits.

**NOTE**: The entitlement seam (`EntitlementService`, `assertCan` overload, `entitlement-gate.invariant.test.ts`) was built in Phase 2 (T016–T020). This story wires plan entitlement data and the admin surface, and proves enforcement end-to-end through real routes.

### Tests for User Story 2 (write first; ensure they FAIL before implementation)

- [ ] T038 [P] [US2] Add US2 route coverage to `apps/sync-server/src/routes.integration.test.ts`: at a numeric limit the next create is denied `403`/`LIMIT_REACHED` with current-vs-limit counts; after a plan upgrade the same create succeeds with no restart; a boolean-off entitlement refuses a role-permitted action with `ENTITLEMENT_DENIED` distinct from role `FORBIDDEN`.
- [ ] T039 [P] [US2] `packages/permissions/src/entitlement-service.unit.test.ts` (extend T019): plan-derived flags + limits read from `Plan` nodes, consumption aggregates count live workspace-scoped nodes, upgrade takes effect on next resolve.

### Implementation for User Story 2

- [ ] T040 [P] [US2] Seed/define the `Plan` catalog node shape (boolean flags + numeric limits: max seats, max active connectors, max webhook endpoints, monthly metered-event allowance, marketplace install allowance) and the `SUBSCRIBES_TO` edge per data-model.md, via `@novaflow/graph-core` typed node/edge helpers used by `SubscriptionService`. (Touches `packages/billing/src/subscription-service.ts` plan resolution + a plan-catalog helper in `packages/billing/src/`.)
- [ ] T041 [US2] Wire entitlement checks at each plan-gated route call site in `apps/sync-server/src/routes.ts` via `assertCan(principal, action, { entitlement })` (webhook-endpoint create, connector add, package install, metered-event allowance) — every gated route goes through the one seam, none bypasses it. (Depends on T017, T040.)
- [ ] T042 [P] [US2] Add an entitlements/usage read-model in `packages/view-blocks/src/entitlements.ts` (granted flags + per-limit consumption-vs-limit) + export from `packages/view-blocks/src/index.ts`.
- [ ] T043 [P] [US2] Mount `GET /v1/entitlements` in `apps/sync-server/src/routes.ts` (granted entitlements + per-limit consumption-vs-limit, workspace-scoped, `{ data, meta }`). Extend `packages/api-client/src/client.ts`/`types.ts`/`errors.ts` with entitlement methods + `ENTITLEMENT_DENIED`/`LIMIT_REACHED` mapping; cover in `packages/api-client/src/client.integration.test.ts`.
- [ ] T044 [US2] Build `apps/web/src/components/entitlements-usage-page.tsx` (granted entitlements + per-limit consumption display) and route it in `apps/web/src/app.tsx`; reuse `apps/web/src/hooks/use-billing.ts`. (Depends on T043.)

**Checkpoint**: US1 + US2 work independently — paying vs not-paying is enforced through the single authority; over-limit returns a typed reason; upgrades lift limits live.

---

## Phase 5: User Story 3 — Meter billable usage durably and reconcilably (Priority: P2)

**Goal**: Billable usage (seats, metered actions, webhook deliveries, public `/v1` API calls) is recorded as durable append-only idempotent records per workspace+period; a dashboard shows per-period totals; usage-metered periods report to the provider with zero double-count and zero reconciliation drift.

**Independent Test**: A metered action writes exactly one usage record; re-reporting the same idempotency key increments the period total by 0; the dashboard total matches; another workspace's usage is unreadable; the reported provider total equals the durable recorded total.

### Tests for User Story 3 (write first; ensure they FAIL before implementation)

- [ ] T045 [P] [US3] **Invariant** `packages/billing/src/metering.idempotent.invariant.test.ts`: replaying the same metered event with the same idempotency key increases the period total by exactly 0 (+1 first time) — names invariant **usage-idempotent** (Art. VI; SC-005).
- [ ] T046 [P] [US3] **Invariant** `packages/billing/src/metering.append-only.invariant.test.ts`: 0 successful UPDATE/DELETE of a recorded `usage_records` row; corrections are new compensating records — names invariant **usage-append-only** (Art. V; SC-006).
- [ ] T047 [P] [US3] `packages/billing/src/metering-service.integration.test.ts`: DB-backed record → period total; period close reports to `FakeBillingAdapter` and the reported total equals the durable recorded total (reconcilable, no double-count on retry; SC-005 FR-020).

### Implementation for User Story 3

- [ ] T048 [US3] Implement `MeteringService` in `packages/billing/src/metering-service.ts`: append a `usage_records` row idempotently via unique `(workspace_id, idempotency_key)` (T007), per-period per-metric aggregation feeding US2 consumption aggregates, and `reportPeriod()` reconciling to the provider via `BillingPort.reportUsage`. Export from `packages/billing/src/index.ts`. (Depends on T007, T028.)
- [ ] T049 [US3] Instrument the metered surfaces to call `MeteringService` (seats, workflow/connector runs, webhook deliveries, public `/v1` API calls) at their emit points in `apps/sync-server/src/routes.ts` / `apps/sync-server/src/app.ts` (record-on-success, idempotent). (Depends on T048.)
- [ ] T050 [P] [US3] Mount `GET /v1/usage` in `apps/sync-server/src/routes.ts` (per-period, per-metric totals, workspace-scoped, `{ data, meta }`). Extend `packages/api-client/src/client.ts`/`types.ts` with usage methods + `UsageRecord` type; cover in `packages/api-client/src/client.integration.test.ts`.
- [ ] T051 [US3] Add the usage dashboard to `apps/web/src/components/entitlements-usage-page.tsx` (per-period per-metric totals) reusing `apps/web/src/hooks/use-billing.ts`. (Depends on T050.)

**Checkpoint**: Usage is durable, idempotent, immutable, reconcilable, and visible — and feeds US2's limit aggregates.

---

## Phase 6: User Story 4 — Deliver outbound webhooks safely and exactly-once (Priority: P2)

**Goal**: Admins register signed outbound endpoints; subscribed events deliver exactly-once-per-(event,endpoint) through the egress allow-list under sandbox quotas, retry with backoff, and quarantine persistent failures; payload templating runs sandboxed and cannot read cross-workspace data; delivery history is durable and visible; SSRF to private/loopback hosts is refused.

**Independent Test**: An allow-listed receiver on `node.created` gets exactly one signed delivery with an idempotency key; a non-allow-listed/loopback host is refused before any call leaves; a failing receiver triggers backoff then quarantine, surfaced to the admin; tampered payloads fail signature verification.

### Tests for User Story 4 (write first; ensure they FAIL before implementation)

- [ ] T052 [P] [US4] **Invariant** `packages/workflow-engine/src/webhook-ssrf.invariant.test.ts`: 0 deliveries leave the network to a private/loopback/link-local or non-allow-listed host, refused *after DNS resolution* with `EGRESS_DENIED` — names invariant **webhook-ssrf / egress-ceiling** (Art. VII; SC-007).
- [ ] T053 [P] [US4] **Invariant** `apps/sync-server/src/webhook-delivery-exactly-once.invariant.test.ts`: the same logical event to the same endpoint is delivered exactly once across system retries (unique `(endpoint_id, logical_event_id)`); signatures verify for untampered and fail for tampered payloads; a persistently-failing endpoint is quarantined within its threshold — names invariant **webhook-delivery-exactly-once** (Art. VI; SC-008).
- [ ] T054 [P] [US4] Add US4 route coverage to `apps/sync-server/src/routes.integration.test.ts`: register/disable/re-enable/rotate an endpoint, delivery-history read (workspace-scoped), and templating that cannot reference another workspace's data (Art. II).

### Implementation for User Story 4

- [ ] T055 [US4] Implement `webhook-transport.ts` in `packages/workflow-engine/src/webhook-transport.ts`: sign a payload (HMAC via Node `crypto`), deliver one payload through `EgressPolicy` under the sandbox per-call quotas with DNS-resolved SSRF refusal, run payload templating inside the `SandboxHost` worker scoped to the triggering event's workspace only. Export from `packages/workflow-engine/src/index.ts`. (Depends on T012, T015.)
- [ ] T056 [US4] Implement the durable delivery dispatcher/service in `apps/sync-server/src/` (e.g. `webhook-dispatcher.ts`): enqueue a `webhook_deliveries` row per subscribed event with a stable per-`(event,endpoint)` idempotency key (T008), exactly-once via the unique constraint, bounded-backoff retries, quarantine past threshold, audit each create/rotate/quarantine. (Depends on T008, T055.)
- [ ] T057 [US4] Mount webhook endpoint routes in `apps/sync-server/src/routes.ts` (`{ data, meta }`, schema-validated, `Idempotency-Key`, audited, entitlement-gated on `max_webhook_endpoints` via T041): `POST /v1/webhooks` (register: URL, event types, signing secret), `GET /v1/webhooks`, `GET /v1/webhooks/:id/deliveries` (history), `POST /v1/webhooks/:id/disable|enable|rotate`. (Depends on T056, T041.)
- [ ] T058 [P] [US4] Add a webhooks read-model in `packages/view-blocks/src/webhooks.ts` (endpoint list + delivery history: attempt, status, response code, next-retry) + export from `packages/view-blocks/src/index.ts`.
- [ ] T059 [P] [US4] Extend `packages/api-client/src/client.ts`/`types.ts` with webhook methods + `WebhookEndpoint`/`WebhookDelivery` types; map `EGRESS_DENIED`/`SIGNATURE_INVALID` in `packages/api-client/src/errors.ts`; cover in `packages/api-client/src/client.integration.test.ts`.
- [ ] T060 [US4] Build `apps/web/src/components/webhooks-page.tsx` (endpoint CRUD, delivery history, disable/enable/rotate, quarantine state) and route it in `apps/web/src/app.tsx`. (Depends on T059.)

**Checkpoint**: Outbound webhooks deliver exactly-once, never breach egress, quarantine abusers, and never starve the API loop.

---

## Phase 7: User Story 5 — Connectors turn external objects into typed nodes and edges (Priority: P2)

**Goal**: A typed Connector SDK + first-party GitHub/Slack/Calendar connectors run in the sandbox under declared egress (a ceiling ∩ admin allow-list); each external object maps to exactly one typed node via a stable `(connector, external_id)` mapping (idempotent, resumable re-sync, no duplicates); produced nodes/edges are workspace-scoped; status/last-sync/counts are visible; expired credentials fail gracefully.

**Independent Test**: Connect a test GitHub source, import 2 issues → 2 typed nodes + expected edges, no duplicates; re-sync with 1 changed → still 2 nodes, field updated; a connector declaring only `api.github.com` is refused on any other host; synced nodes carry `workspace_id` and are unreachable from another workspace.

### Tests for User Story 5 (write first; ensure they FAIL before implementation)

- [ ] T061 [P] [US5] **Invariant** `packages/connectors/src/connector-sync-idempotent.invariant.test.ts`: importing N external objects then re-syncing yields exactly N nodes (0 duplicates), a changed object updates its single existing node, and an interrupted-and-retried sync produces exactly one set of nodes/edges — names invariant **connector-sync-idempotent / external-id-mapping** (Art. I, Art. VI; SC-009).
- [ ] T062 [P] [US5] **Invariant** `packages/connectors/src/connector-egress-ceiling.invariant.test.ts`: 0 successful network calls from a connector to a host outside its declared ∩ admin-allow-listed domains; a runaway connector is killed and quarantined — names invariant **connector-egress-ceiling** (Art. VII; SC-010).
- [ ] T063 [P] [US5] `packages/connectors/src/sync-engine.integration.test.ts`: DB-backed import 2 → re-sync 1 changed → still 2 with field updated; expired/revoked credential fails gracefully with a machine-readable error (no crash, no partial duplicate).

### Implementation for User Story 5

- [ ] T064 [P] [US5] Define the `ConnectorDefinition` port in `packages/connectors/src/definition.ts`: typed contract for declared source auth, declared egress domains, an external-object → node/edge `map`, and a `sync` entrypoint — no host-internal access beyond the sandbox surface (Art. X).
- [ ] T065 [US5] Implement `SyncEngine` in `packages/connectors/src/sync-engine.ts`: run a `ConnectorDefinition` inside the `SandboxHost` worker under declared-egress (ceiling ∩ admin allow-list), upsert via the `external_object_mappings` table (T009) for one-node-per-external-object, create typed nodes/edges through `@novaflow/graph-core` carrying `workspace_id`, idempotent + resumable, handle credential expiry gracefully, surface status/counts. Export from `packages/connectors/src/index.ts`. (Depends on T009, T012, T064.)
- [ ] T066 [P] [US5] Implement the GitHub connector in `packages/connectors/src/providers/github.ts` (issues/PRs → typed nodes; PR `CLOSES` task edge; declared egress `api.github.com`).
- [ ] T067 [P] [US5] Implement the Slack connector in `packages/connectors/src/providers/slack.ts` (messages → typed nodes; declared egress `slack.com`/api host).
- [ ] T068 [P] [US5] Implement the Calendar connector in `packages/connectors/src/providers/calendar.ts` (events → typed nodes; declared egress calendar API host).
- [ ] T069 [US5] Mount connector routes in `apps/sync-server/src/routes.ts` (`{ data, meta }`, schema-validated, `Idempotency-Key`, audited, entitlement-gated on `max_active_connectors` via T041): `POST /v1/connectors` (connect/authorize + declared egress), `POST /v1/connectors/:id/sync` (trigger), `GET /v1/connectors` / `GET /v1/connectors/:id` (status, last sync, item counts, declared egress, quarantine/error state). Connector OAuth tokens stored as secret-managed references, never plaintext in graph properties. (Depends on T065, T041, T066–T068.)
- [ ] T070 [P] [US5] Add a connectors read-model in `packages/view-blocks/src/connectors.ts` (status, last-sync, item counts, declared egress, quarantine/error) + export from `packages/view-blocks/src/index.ts`. Extend `packages/api-client/src/client.ts`/`types.ts` with connector methods + `Connector` type; cover in `packages/api-client/src/client.integration.test.ts`.
- [ ] T071 [US5] Build `apps/web/src/components/connectors-page.tsx` (connect/sync/status for GitHub/Slack/Calendar) and route it in `apps/web/src/app.tsx`. (Depends on T070.)

**Checkpoint**: Connectors import external objects idempotently into one workspace's graph, bounded by declared egress, never starving the loop.

---

## Phase 8: User Story 6 — A governed marketplace gates installable packages (Priority: P3)

**Goal**: A package is installable only when cryptographically signed AND passed a static scan; its manifest's declared egress is the ceiling, mapped on install into the workspace `EgressPolicy.allowedDomains` (∩ admin allow-list); install is entitlement-gated (US2); uninstall removes the grant with no orphan; published versions are immutable; admins see publisher/permissions/egress/signature/scan status.

**Independent Test**: Submit a package declaring egress `["api.example.com"]` — not installable until signed + scanned; tamper after signing → verify fails, cannot install; install → workspace egress now includes exactly `api.example.com` and a call to a non-declared host is refused; at the install allowance the next install is denied `LIMIT_REACHED`; uninstall → package cannot run and its egress grant is removed.

### Tests for User Story 6 (write first; ensure they FAIL before implementation)

- [ ] T072 [P] [US6] **Invariant** `packages/marketplace/src/signing.invariant.test.ts`: tampering with package bytes after signing makes verification fail in 100% of cases (Ed25519 detached signature, constant-time compare) — names invariant **package-signature-integrity** (Art. VI/VII; SC-012).
- [ ] T073 [P] [US6] **Invariant** `packages/marketplace/src/egress-grant.invariant.test.ts`: install extends the workspace allow-list by exactly declared ∩ admin domains and no more; uninstall removes 100% of contributed grants (0 orphan); an unsigned/scan-failing package is installable in 0 cases — names invariant **marketplace-egress-grant / no-orphan** (Art. VII; SC-012).
- [ ] T074 [P] [US6] Add US6 route coverage to `apps/sync-server/src/routes.integration.test.ts`: submit→sign→scan→install→uninstall flow, install over the plan allowance denied `LIMIT_REACHED`, re-publishing a fixed version rejected (immutability), and a runtime call to an undeclared host refused.

### Implementation for User Story 6

- [ ] T075 [P] [US6] Implement `signing.ts` in `packages/marketplace/src/signing.ts`: Ed25519 detached sign/verify over package bytes via Node `crypto` (`sign`/`verify` + `createPublicKey`, `timingSafeEqual` constant-time compare).
- [ ] T076 [P] [US6] Implement `manifest.ts` in `packages/marketplace/src/manifest.ts`: manifest schema (publisher identity, declared permissions, declared egress, immutable version) with boundary validation.
- [ ] T077 [P] [US6] Implement `static-scan.ts` in `packages/marketplace/src/static-scan.ts`: scan for disallowed capability or undeclared egress, returning a machine-readable gate failure reason.
- [ ] T078 [US6] Implement `install-service.ts` in `packages/marketplace/src/install-service.ts`: enforce the gate (signed AND scanned before installable), verify signature at install, extend the workspace `EgressPolicy.allowedDomains` by declared ∩ admin on install, remove exactly those grants on uninstall (no orphan), treat published versions as immutable, audit install/uninstall/gate-failure. Export the public API from `packages/marketplace/src/index.ts`. (Depends on T010, T075–T077.)
- [ ] T079 [US6] Mount marketplace routes in `apps/sync-server/src/routes.ts` (`{ data, meta }`, schema-validated, `Idempotency-Key`, audited, install entitlement-gated on `marketplace_install_allowance` via T041): `POST /v1/marketplace/packages` (submit), `GET /v1/marketplace/packages` / `GET /v1/marketplace/packages/:id` (publisher, permissions, declared egress, signature + scan status), `POST /v1/marketplace/install`, `POST /v1/marketplace/uninstall`. (Depends on T078, T041.)
- [ ] T080 [P] [US6] Extend `packages/api-client/src/client.ts`/`types.ts` with marketplace methods + `MarketplacePackage`/`PackageInstallation` types; map gate/signature errors in `packages/api-client/src/errors.ts`; cover in `packages/api-client/src/client.integration.test.ts`.
- [ ] T081 [US6] Build `apps/web/src/components/marketplace-page.tsx` (browse + publisher/permissions/declared egress/signature/scan status + install/uninstall) and route it in `apps/web/src/app.tsx`. (Depends on T080.)

**Checkpoint**: All six stories are independently functional; third-party code is gated, signed, scanned, and egress-bounded.

---

## Phase 9: Polish & Cross-Cutting Concerns

**Purpose**: Cross-story isolation/observability invariants, adversarial sign-off, and the quickstart walkthrough.

- [ ] T082 [P] **Invariant** `apps/sync-server/src/monetization-tenant-scope.invariant.test.ts`: an A-bound subscription/usage/endpoint/connector/install reads, queries, or mutates 0 rows of workspace B across every new surface — names invariant **monetization-tenant-scope** (Art. II; SC-011). (Depends on US1–US6 routes.)
- [ ] T083 Add observability across new surfaces in `apps/sync-server/src/app.ts`/`routes.ts`: structured logs with request ids + a metrics surface for delivery success/failure, sync outcomes, entitlement denials, and provider-event processing (FR-048).
- [ ] T084 Apply rate limiting + abuse controls (043 floor) to the public/abusable surfaces in `apps/sync-server/src/`: billing-webhook receiver, outbound delivery, and the public `/v1` API metering path (FR-049).
- [ ] T085 [P] Adversarial red-team pass (constitution risky-slice requirement) over idempotency, egress/SSRF, sandbox isolation, third-party code, and payments; record findings + fixes in `specs/060-monetization-ecosystem/research.md` (Notes) and add regression tests where gaps surface.
- [ ] T086 [P] Validate `specs/060-monetization-ecosystem/quickstart.md` end to end (subscribe → entitlement gate hit → register webhook + receive delivery → connect GitHub + sync → submit/sign/scan/install/uninstall a package) and fix any drift.
- [ ] T087 Run the full gate (`pnpm turbo run typecheck lint build` + Vitest `unit` + `integration` + `invariants`) and resolve failures across all touched packages. (Final gate; depends on all prior tasks.)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1, T001–T005)**: no dependencies — start immediately.
- **Foundational (Phase 2, T006–T023)**: depends on Setup — **BLOCKS all user stories**. Contains migrations, the sandbox-isolation deviation, the entitlement seam, and shared error codes/config/audit actions.
- **User stories (Phases 3–8)**: all depend on Foundational. After it completes they can run in priority order (P1 US1/US2 → P2 US3/US4/US5 → P3 US6) or in parallel if staffed.
- **Polish (Phase 9, T082–T087)**: depends on the relevant user-story routes existing; T087 is the final gate.

### User-story dependencies

- **US1 (P1)**: depends only on Foundational (esp. T006, T017, T031-chain). MVP.
- **US2 (P1)**: depends on Foundational entitlement seam (T016–T020) and on US1 plan/subscription resolution (T031, T040) to have a plan to derive entitlements from; the seam itself is Phase 2 so US2 enforcement can be wired as soon as plans exist.
- **US3 (P2)**: depends on Foundational (`usage_records`, T007) and `BillingPort` (T028 from US1) for provider reporting; feeds US2 consumption aggregates.
- **US4 (P2)**: depends on Foundational sandbox host (T012–T015) and `webhook_deliveries` (T008); entitlement gate (T041) from US2.
- **US5 (P2)**: depends on Foundational sandbox host (T012) and `external_object_mappings` (T009); entitlement gate (T041) from US2.
- **US6 (P3)**: depends on US5 (connector packaging concept), US2 entitlement gate (T041), the egress policy (T015), and marketplace persistence (T010).

### Within each user story

- Write the story's tests first and confirm they FAIL before implementing.
- Ports/types → adapters/services → routes → read-models/api-client → web UI.
- Each story is independently completable and testable at its checkpoint.

### Parallel opportunities

- **Setup**: T001, T002, T003, T005 are `[P]` (different package files); T004 then links them.
- **Foundational**: migrations T007–T010 are `[P]` (distinct migration blocks/tables); T006 first establishes the dedup table the schema-test depends on. Sandbox invariants T014/T015 are `[P]`. Entitlement tests T019/T020 are `[P]`. Cross-cutting T021/T022/T023 are `[P]`.
- **Across stories**: once Foundational is done, US1, US3, US4, US5 can be staffed in parallel (US2 follows US1's plan resolution; US6 follows US5). Different developers own different package/component files.
- **Within a story**: all `[P]`-marked test tasks run in parallel; first-party connectors T066/T067/T068 are `[P]`; marketplace primitives T075/T076/T077 are `[P]`; every read-model/api-client/view-blocks task marked `[P]` is parallel-safe (distinct files).

### Parallel example — User Story 1

```bash
# Tests first (different files, all [P]):
Task: "provider-event.invariant.test.ts"            # T024
Task: "billing-webhook.invariant.test.ts"           # T025
Task: "subscription-service.integration.test.ts"    # T026

# Then ports/adapters in parallel (different files, all [P]):
Task: "billing-port.ts"     # T028
Task: "stripe-adapter.ts"   # T029
Task: "fake-adapter.ts"     # T030
```

---

## Notes

- `[P]` = different files, no dependency between them; same-file tasks are sequential.
- `[US#]` maps each task to its story for traceability; Setup/Foundational/Polish are cross-cutting (unlabeled).
- Every story ships at least one named safety-invariant test (constitution trust spine); invariant test files end in `.invariant.test.ts` and integration files in `.integration.test.ts`, run under the Vitest `invariants`/`integration` projects. DB-backed tests skip when `TEST_DATABASE_URL` is unset.
- Auth/authorization, idempotency, sandbox isolation, egress/SSRF, and payments are constitution risky slices — T085's adversarial pass is required sign-off beyond the invariant suites.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
