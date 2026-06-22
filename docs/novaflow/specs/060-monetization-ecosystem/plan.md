# Implementation Plan: Monetization & Ecosystem — Billing, Entitlements, Outbound Webhooks, Connectors & Marketplace

**Branch**: `060-monetization-ecosystem` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/060-monetization-ecosystem/spec.md`

## Summary

This epic commercializes NovaFlow and opens its ecosystem in six slices, all riding the keystones from
041 (real principal + API keys), 042 (audit ledger wired into routes), and 043 (observability +
rate-limit floor + validated config boundary).

1. **Billing, plans & seats (P1)** — a new framework-agnostic `@novaflow/billing` package owns a
   `BillingPort` (Stripe adapter behind it, per the spec assumption) plus a `SubscriptionService` that
   reconciles a durable `Subscription` node (workspace-scoped) against provider events. A new signed
   billing-webhook receiver route applies each provider event exactly once (dedup by provider event id
   via `idempotency_keys`), never `500`s on a forged/unsigned event, and writes an audit entry per
   transition.
2. **Entitlements (P1)** — `Plan` nodes carry boolean flags + numeric limits; a new
   `EntitlementService` (in `@novaflow/permissions`) resolves a workspace's effective entitlements from
   its current `Subscription` (free plan when none) and evaluates numeric-limit checks as **NovaQL
   aggregates** over the graph. Enforcement plugs into the *existing* authorization seam:
   `PolicyService.assertCan` gains an entitlement-aware overload so an action succeeds only when BOTH
   role AND entitlement permit it — no plan-gated route bypasses the seam.
3. **Usage metering (P2)** — a new append-only `usage_records` table (Art. V triggers) + a
   `MeteringService` records billable events idempotently (natural key in `idempotency_keys`), feeds the
   entitlement consumption aggregates and a per-period usage dashboard, and reports usage-metered periods
   to the provider reconcilably.
4. **Outbound webhooks (P2)** — `WebhookEndpoint` nodes + a durable `webhook_deliveries` queue table.
   Delivery reuses the workflow sandbox as the egress/quota/quarantine transport, signs each payload,
   carries a stable per-(event,endpoint) idempotency key, retries with bounded backoff, and quarantines
   persistent failures. Payload templating runs inside the sandbox and cannot read cross-workspace data.
5. **Connector SDK (P2)** — a new `@novaflow/connectors` package exposing a typed `ConnectorDefinition`
   port (declared auth, declared egress, external-object → node/edge mapping, sync entrypoint) plus
   first-party GitHub/Slack/Calendar implementations. Connectors run in the sandbox; a stable
   `(connector, external_id) → node` mapping (new `external_object_mappings` table) guarantees one node
   per external object on re-sync (Art. I + Art. VI). Connector-produced nodes/edges carry `workspace_id`.
6. **Governed marketplace (P3)** — `MarketplacePackage` (immutable per version) + `PackageInstallation`
   nodes. A package is installable only when cryptographically signed AND passed a static scan; its
   manifest's declared egress is the ceiling, mapped on install into the workspace's `EgressPolicy.
   allowedDomains` intersected with the admin allow-list; uninstall removes the grant with no orphan.

**Critical, explicit deviation handled here (not inherited):** the gap analysis flags that the workflow
sandbox sync-loop limit is **in-process** (`packages/workflow-engine/src/runner.ts`) — a synchronous
runaway competes for the API event loop. Because this epic is the first to host **third-party** code
(connectors, marketplace packages) and untrusted templating (webhooks), it MUST isolate the sandbox to a
worker before exposing those surfaces (Constitution Art. VII; spec Assumption + SC-015). This is the one
Complexity-Tracking item below; everything else is additive reuse of existing seams.

The approach is additive: all 9 existing tables are reused unchanged; new durable state lands as a small
set of new tables (subscriptions optionally as a node + a dedup table, usage records, webhook deliveries,
external-object mappings, package registry) plus new graph node types. No existing route handler signature
changes — handlers keep calling `requirePrincipal(req)` and `policy.assertCan(...)`; the entitlement gate
is a new argument on `assertCan`, defaulted off so existing call sites are untouched.

## Technical Context

**Language/Version**: TypeScript 5.7, `strict` everywhere; ESM (`"type": "module"`); Node >= 20 LTS
across the pnpm/Turborepo monorepo.

**Primary Dependencies**: Fastify 5 + `ws` (`apps/sync-server`); raw `pg` + the hand-written SQL
migration runner (`packages/database/src/migrations.ts`, `migrate.ts`); `stripe` (Node SDK) **only**
inside the `StripeBillingAdapter` behind `BillingPort` — never imported by domain or routes; Node
`crypto` (`createHmac` for webhook/delivery signatures, `randomBytes` for secrets, `sign`/`verify` +
`createPublicKey` for marketplace package signatures, `timingSafeEqual` for constant-time compare). Reuses
domain packages `@novaflow/permissions` (`PolicyService`, role matrix), `@novaflow/novaql`
(`NovaqlExecutor` for entitlement aggregates), `@novaflow/workflow-engine` (`WorkflowRunner`,
`EgressPolicy`, `Quotas` — extended to a worker host), `@novaflow/graph-core` (`GraphService` for typed
nodes/edges), `@novaflow/audit` (`AuditService`), `@novaflow/shared-kernel` (`DomainError` taxonomy,
`envelope`), `@novaflow/api-client` (typed client extended with billing/usage/webhook/connector/
marketplace methods), `@novaflow/view-blocks` (read-model helpers for the new management surfaces). Web:
React 19 + Vite + TanStack Query + Zustand (`apps/web`). Boundary validation via Fastify JSON-schema on
every new route.

**Storage**: PostgreSQL via raw `pg`. **Reused unchanged**: `workspaces`, `accounts`,
`workspace_members`, `nodes`, `edges`, `crdt_ops`, `crdt_snapshots`, `audit_log`, `idempotency_keys`.
**New migrations** (appended to `MIGRATIONS` in `packages/database/src/migrations.ts`, after 043's
latest):
- `subscriptions` (or `Subscription` as a workspace-scoped `nodes` row + a `provider_events` dedup table
  keyed by `(provider, provider_event_id)` for exactly-once event application). Plans are catalog `nodes`.
- `usage_records` — append-only (UPDATE/DELETE blocked by triggers reusing the `0002_append_only`
  pattern); columns `(id, workspace_id, metric, quantity, period, idempotency_key, source, created)` with
  a unique index on `(workspace_id, idempotency_key)` for exactly-once.
- `webhook_deliveries` — durable queue/state `(id, workspace_id, endpoint_id, logical_event_id,
  idempotency_key, attempt, status, response_code, next_retry, created)`, unique on
  `(endpoint_id, logical_event_id)` so a logical event is delivered to an endpoint exactly once.
- `external_object_mappings` — `(connector_id, external_id) → node_id`, unique on
  `(workspace_id, connector_id, external_id)` (stable, namespaced per connector → no cross-source clobber).
- `marketplace_packages` / `package_installations` may be `nodes` (catalog + workspace-scoped install)
  with package bytes + signature in a `bytea`/object-store reference; install records contributed egress
  domains so uninstall is exact.
  `WebhookEndpoint`, `Connector`, `Plan`, `MarketplacePackage`, `PackageInstallation`, and
  connector-produced objects (`GithubPullRequest`, `SlackMessage`, `CalendarEvent`, …) are `nodes`
  (Art. I — nodes/edges are the only model). The node-vs-table choice per entity is finalized in
  data-model.md; the rule: anything that participates in graph queries/edges is a node; pure
  append-only/queue/dedup ledgers are tables.

**Testing**: Vitest with the existing three projects — `unit`, `integration`, `invariants`
(`vitest.config.ts`). DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is
unset (via `packages/database/src/testing/harness.ts`). The provider is faked via an in-memory
`FakeBillingAdapter` implementing `BillingPort`; external connector HTTP is faked via the sandbox's
injectable `fetcher`. **Adversarial red-team pass is mandatory** — this epic touches idempotency, egress
safety (SSRF), sandbox isolation, third-party code, and payments, every one a constitution risky slice.

**Target Platform**: Linux/Node server (sync-server) + a sandbox worker thread/subprocess; modern
browsers (web SPA); mobile parity deferred (shared `api-client`/`view-blocks` keep it cheap later).

**Project Type**: Web service + web app (+ deferred mobile) in one monorepo (shared-core / thin-shell).

**Performance Goals**: An entitlement check adds at most one indexed NovaQL aggregate (count of
workspace-scoped nodes of a type) on top of the existing role check; boolean-flag checks are O(1) off the
resolved plan. Provider-event application is a single indexed dedup insert + state update. SC-015 budget:
a sandbox runaway must not move the API's p95 — guaranteed structurally by running third-party code off
the API event loop (worker), not merely by the async-only timeout the current in-process runner can offer.

**Constraints**: Never a `500` for bad input (Art. IX) — forged/unsigned provider event, over-limit
install, non-allow-listed/loopback webhook host, unknown scope, duplicate `Idempotency-Key`-with-different
-body all return typed errors. Egress is deny-by-default; declared egress is a ceiling intersected with
the admin allow-list, never an automatic grant. SSRF: a destination resolving to private/loopback/
link-local/internal addresses is refused *after DNS resolution*, not just by string match. Secrets
(provider keys, endpoint signing secrets, connector OAuth tokens) are stored only as non-reversible
hashes or secret-managed references — never plaintext in graph `properties`. Append-only usage records
are immutable (Art. V). Entitlement fallback uses the last durably-recorded plan on provider outage and
never silently grants unpaid access.

**Scale/Scope**: ~20–28 new `/v1` routes across billing, entitlements/usage, webhooks, connectors,
marketplace; 2 new packages (`@novaflow/billing`, `@novaflow/connectors`); 1 new metering helper
(may live in `@novaflow/billing` or a small `@novaflow/metering` — decided in research.md); extensions to
`@novaflow/permissions` (EntitlementService + `assertCan` overload), `@novaflow/workflow-engine` (worker
host + delivery transport), `@novaflow/novaql` (consumed, not changed), `@novaflow/api-client`,
`@novaflow/view-blocks`, sync-server `routes.ts`/`app.ts`/`config.ts`, and new web surfaces; ~5 DB
migrations. GitHub/Slack/Calendar connectors are first-party v1; further providers come via the SDK +
marketplace.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | Verdict | How this epic honors it |
|---|-----------|---------|--------------------------|
| I | Graph integrity & invariants (NON-NEGOTIABLE) | **PASS** | Plans, subscriptions, webhook endpoints, connectors, packages, installations, and all connector-produced entities are `nodes`/`edges` — no duplication. The keystone invariant: a connector re-sync of N external objects yields exactly N nodes (no duplicates), via the unique `(workspace_id, connector_id, external_id)` mapping (FR-032, SC-009). Named invariants: `connector-sync-idempotent.invariant.test.ts`, `external-id-mapping.invariant.test.ts`. |
| II | Multi-tenancy — workspace isolation (NON-NEGOTIABLE) | **PASS** | Every new row carries `workspace_id`; subscriptions, usage, endpoints, deliveries, connectors, mappings, installations, and connector-produced nodes/edges are workspace-scoped. Billing/usage reads, webhook history, connector status, and marketplace installs are filtered by the resolved `workspaceId` (FR-002/019/027/034/036). Webhook payload templating can reference only the triggering event's own workspace (FR-026). Invariant: `monetization-tenant-scope.invariant.test.ts` (SC-011) asserts an A-bound subscription/usage/endpoint/connector/install reads 0 rows of B. |
| III | Authorization — node/edge RBAC (NON-NEGOTIABLE) | **PASS** | Billing actions gate on a billing-admin ability (reusing `workspace:manage`, or a new `billing:manage` `Action`); all gated actions go through `PolicyService.assertCan`. Entitlements are evaluated *inside the same seam* — `assertCan(principal, action, { entitlement })` so success needs role AND entitlement; no plan-gated route bypasses it (FR-010, SC-003). The server stays the sole authority; client plan/entitlement state drives UI affordances only. Invariant: `entitlement-gate.invariant.test.ts` proves there is no path that grants a paid-only feature or exceeds a numeric limit when the plan forbids it, with a denial reason distinct from a role denial. |
| V | Temporal & append-only (NON-NEGOTIABLE) | **PASS** | `usage_records` is append-only via the same trigger pattern as `0002_append_only` — corrections are compensating records, never overwrites (FR-018, SC-006 invariant `usage-append-only.invariant.test.ts`). Every commerce/security event (subscription change, provider event applied, entitlement-limit denial, endpoint create/rotate/quarantine, connector connect/sync/quarantine, package install/uninstall/gate-failure) appends to `audit_log` via the existing `AuditService` (FR-047); revocation/uninstall are new states, never history deletes. Erased-workspace usage reconciles with the audit via crypto-shred/pseudonymize (deferred to the compliance epic, not history deletion). |
| VI | Idempotency & exactly-once | **PASS** | Provider events dedup by `(provider, provider_event_id)`; usage by `(workspace_id, idempotency_key)`; deliveries by `(endpoint_id, logical_event_id)`; connector sync by `(workspace_id, connector_id, external_id)`; installs/subscriptions/endpoint-creates via the existing `registerIdempotency` hook + natural keys. Reusing an `Idempotency-Key` with a different body is a `CONFLICT`, never an overwrite (FR-046, SC-014). Webhook delivery is exactly-once-per-logical-event on system retries (SC-008). Invariants: `provider-event-exactly-once.invariant.test.ts`, `webhook-delivery-exactly-once.invariant.test.ts`, `usage-idempotent.invariant.test.ts`. |
| VII | Sandbox & egress safety (NON-NEGOTIABLE for this epic) | **PASS (with deviation, see Complexity Tracking)** | Webhook delivery, connector execution, payload templating, and marketplace package code all run under the sandbox's CPU/wall-clock/memory/external-call quotas with deny-by-default egress; runaways are killed and quarantined. Declared egress (connector/package) is a *ceiling* intersected with the admin allow-list, extending `EgressPolicy.allowedDomains` only by what was declared and approved (FR-031/039). SSRF: destinations resolving to private/loopback/link-local are refused after DNS resolution (FR-023). **Because this is the first epic to host third-party code, the in-process runner (`runner.ts`) is moved off the API event loop to a worker (Complexity Tracking) so a synchronous runaway cannot starve the API (SC-015).** Invariants: `egress-deny-by-default.invariant.test.ts`, `webhook-ssrf.invariant.test.ts`, `connector-egress-ceiling.invariant.test.ts`, `sandbox-isolation.invariant.test.ts`. |
| VIII | Privacy & E2EE | **PASS (bounded)** | No new collaborative/E2EE content surface. Secrets (provider keys, signing secrets, OAuth tokens) are non-reversible hashes / secret-managed references, never plaintext in graph properties (spec Assumption). Usage/audit PII erasure for an erased workspace is the compliance epic's crypto-shred responsibility, reconcilable with the append-only audit — reused, not re-implemented. |
| IX | API & error discipline | **PASS** | All new routes use `{ data, meta }`, machine-readable `ErrorCode`s (incl. distinct `ENTITLEMENT_DENIED`/limit-reached vs `FORBIDDEN` role denial, `SIGNATURE_INVALID`, `EGRESS_DENIED`), `/v1` versioning, `Idempotency-Key` on unsafe writes, and the existing error→envelope handler so bad input never `500`s (FR-045, SC-013). A workspace with no subscription resolves to the free plan and never blank-screens (FR-006). The web client unwraps `.data` and maps the new codes to typed errors and banners. |
| X | Clean / hexagonal architecture | **PASS** | The provider is abstracted behind `BillingPort` (Stripe adapter swappable without touching routes — spec Assumption). Connectors are a typed `ConnectorDefinition` port with no host-internal access beyond the sandbox surface (FR-029). Entitlement logic lives in `@novaflow/permissions`, billing/metering in `@novaflow/billing`, connector SDK + first-party connectors in `@novaflow/connectors` — all framework-agnostic domain packages; Fastify handlers stay thin. Cross-module extension (entitlements into PolicyService, delivery into the sandbox) goes through ports/overloads, never a back-edge. Client logic lands in `@novaflow/api-client`/`@novaflow/view-blocks`, reused by web + mobile. |
| IV | CRDT correctness | **N/A** | No new collaborative-content op surface; subscriptions/usage/endpoints/connectors/packages are non-collaborative durable state, not Yjs documents. Connector-produced node *properties* follow the existing scalar-LWW model already enforced by `@novaflow/crdt` when edited collaboratively — unchanged here. |

Re-check after Phase 1 design: the entitlement `assertCan` overload, the worker-isolated sandbox host,
and the durable delivery/usage tables must all be present in data-model.md/contracts before tasks; if any
slips to a port-only adapter (e.g. provider outage fallback), it is recorded as an assumption with a
chosen default in research.md, not left open.

## Project Structure

### Documentation (this feature)

```text
specs/060-monetization-ecosystem/
├── spec.md              # Feature specification (already written)
├── plan.md              # This file (/speckit.plan output)
├── research.md          # Phase 0 — BillingPort/Stripe primitives (Products/Prices/Subscriptions/usage records);
│                        #   sandbox isolation runtime (worker_threads vs subprocess vs isolate-vm) decision;
│                        #   entitlement-as-NovaQL-aggregate shape; webhook signing scheme; package signing
│                        #   (Ed25519 detached sig) + static-scan depth; metering home (billing vs metering pkg)
├── data-model.md        # Phase 1 — Plan/Subscription/Entitlement/UsageRecord/WebhookEndpoint/WebhookDelivery/
│                        #   Connector/ExternalObjectMapping/MarketplacePackage/PackageInstallation + new tables,
│                        #   node types, edge types, audit actions, idempotency keys, append-only triggers
├── quickstart.md        # Phase 1 — subscribe → entitlement gate hit → register webhook + receive delivery →
│                        #   connect GitHub + sync → submit/sign/scan/install/uninstall a package
├── contracts/           # Phase 1 — JSON-schemas: billing routes + provider-webhook receiver, entitlements/usage,
│                        #   webhook CRUD + delivery history, connector connect/sync/status, marketplace
│                        #   browse/install/uninstall; ConnectorDefinition + BillingPort + manifest contracts
└── tasks.md             # Phase 2 — /speckit.tasks output (NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
packages/billing/                                   # NEW @novaflow/billing (domain, framework-agnostic)
├── package.json
└── src/
    ├── index.ts                                    # barrel: BillingPort, SubscriptionService, MeteringService, types
    ├── billing-port.ts                             # PORT: subscribe/changePlan/cancel/reportUsage/verifyEvent + event types
    ├── stripe-adapter.ts                           # Stripe impl of BillingPort (ONLY file importing `stripe`)
    ├── fake-adapter.ts                             # in-memory BillingPort for tests
    ├── subscription-service.ts                     # reconcile Subscription node from provider events (exactly-once)
    ├── subscription-service.integration.test.ts    # DB-backed: subscribe → active → past-due → cancel
    ├── provider-event.invariant.test.ts            # provider-event-exactly-once + no stale regression (SC-002)
    ├── metering-service.ts                          # append-only usage record + idempotent report + period reconcile
    ├── metering.idempotent.invariant.test.ts        # replay same key → +0 (SC-005)
    └── metering.append-only.invariant.test.ts       # 0 successful UPDATE/DELETE of a usage record (SC-006)

packages/connectors/                                # NEW @novaflow/connectors (Connector SDK + first-party impls)
├── package.json
└── src/
    ├── index.ts                                    # barrel: ConnectorDefinition port, SyncEngine, providers
    ├── definition.ts                               # PORT: declared auth, declared egress, map(external→node/edge), sync()
    ├── sync-engine.ts                              # runs a ConnectorDefinition in the sandbox; idempotent upsert via mapping
    ├── sync-engine.integration.test.ts             # import 2 → re-sync 1 changed → still 2, field updated
    ├── connector-sync-idempotent.invariant.test.ts # N in → N nodes, 0 dup; resumable (SC-009)
    ├── connector-egress-ceiling.invariant.test.ts  # 0 calls outside declared∩adminAllowlist (SC-010)
    ├── providers/github.ts                          # first-party GitHub connector (issues/PRs → nodes, PR CLOSES task)
    ├── providers/slack.ts                           # first-party Slack connector (messages → nodes)
    └── providers/calendar.ts                        # first-party Calendar connector (events → nodes)

packages/permissions/src/                           # EXTEND @novaflow/permissions (entitlement seam)
├── entitlement-service.ts                          # NEW: resolve effective entitlements from Subscription (free default);
│                                                   #   numeric-limit checks as NovaQL aggregates; provider-outage fallback
├── entitlement-service.unit.test.ts                # NEW
├── entitlement-gate.invariant.test.ts             # NEW: no plan-gated bypass; entitlement reason ≠ role reason (SC-003)
├── policy.ts                                       # EDIT: assertCan(principal, action, opts?: { entitlement }) overload
├── roles.ts                                        # EDIT (if chosen): add 'billing:manage' to the Action union + MIN_ROLE
└── index.ts                                        # EDIT: export EntitlementService + entitlement types

packages/workflow-engine/src/                       # EXTEND @novaflow/workflow-engine (isolate + delivery transport)
├── runner.ts                                       # EDIT: keep API; back the run by a worker host (off the event loop)
├── sandbox-host.ts                                 # NEW: worker_threads/subprocess host so sync runaways can be killed
├── sandbox-isolation.invariant.test.ts            # NEW: a sync runaway is killed and does NOT block the host loop (SC-015)
├── webhook-transport.ts                            # NEW: sign + deliver one payload through EgressPolicy under quotas
├── webhook-ssrf.invariant.test.ts                 # NEW: 0 deliveries to private/loopback/non-allow-listed host (SC-007)
└── egress-deny-by-default.invariant.test.ts       # NEW/EXTEND: declared egress is a ceiling (Art. VII)

packages/marketplace/                               # NEW @novaflow/marketplace (signing + scan + egress mapping)
├── package.json
└── src/
    ├── index.ts                                    # barrel
    ├── signing.ts                                  # Ed25519 detached sign/verify over package bytes (constant-time)
    ├── signing.invariant.test.ts                  # tamper-after-sign → verify fails 100% (SC-012)
    ├── static-scan.ts                              # scan for disallowed capability / undeclared egress
    ├── manifest.ts                                 # manifest schema: publisher, permissions, declared egress, version
    ├── install-service.ts                          # gate (signed AND scanned), egress-grant on install, exact removal on uninstall
    └── egress-grant.invariant.test.ts             # install extends allowlist by exactly declared∩admin; uninstall → 0 orphan (SC-012)

packages/database/src/
├── migrations.ts                                   # EDIT: append new migrations (subscriptions/provider_events,
│                                                   #   usage_records + append-only triggers, webhook_deliveries,
│                                                   #   external_object_mappings, marketplace tables if not nodes)
├── schema.ts                                       # EDIT: add new TABLES + TRUNCATE_ORDER entries
└── append-only.invariant.test.ts                  # EDIT: extend to assert usage_records UPDATE/DELETE blocked

apps/sync-server/src/
├── routes.ts                                       # EDIT: mount billing, entitlements/usage, webhooks, connectors,
│                                                   #   marketplace routes (all { data, meta }, schema-validated, audited)
├── billing-webhook.ts                              # NEW: signed provider-event receiver (exactly-once, never 500, rate-limited)
├── billing-webhook.invariant.test.ts             # NEW: unsigned/forged → 0 state change, typed error (SC-002, SC-013)
├── app.ts                                          # EDIT: register billing-webhook + wire EntitlementService into PolicyService
├── config.ts                                       # EDIT (043's boundary): STRIPE_*, WEBHOOK_*, EGRESS_ADMIN_ALLOWLIST, sandbox worker opts
├── routes.integration.test.ts                     # NEW/EDIT: end-to-end route coverage per story
└── monetization-tenant-scope.invariant.test.ts    # NEW: A-bound subscription/usage/endpoint/connector/install reads 0 of B (SC-011)

packages/api-client/src/
├── client.ts                                       # EDIT: typed methods — billing, usage, webhooks, connectors, marketplace
├── types.ts                                        # EDIT: Plan/Subscription/Entitlement/UsageRecord/WebhookEndpoint/Connector/Package types
├── errors.ts                                       # EDIT: map ENTITLEMENT_DENIED / SIGNATURE_INVALID / EGRESS_DENIED codes
└── client.integration.test.ts                     # EDIT: cover the new endpoints

packages/view-blocks/src/
├── billing.ts                                      # NEW: read-model for billing/seats/invoices
├── entitlements.ts                                 # NEW: granted flags + per-limit consumption-vs-limit read-model
├── webhooks.ts                                     # NEW: endpoint list + delivery-history read-model
└── connectors.ts                                   # NEW: connector status/last-sync/item-counts read-model

apps/web/src/
├── components/billing-page.tsx                     # NEW: plan/seats/renewal/invoices + subscribe/change/cancel (role-gated)
├── components/entitlements-usage-page.tsx          # NEW: entitlements + per-period usage dashboard
├── components/webhooks-page.tsx                    # NEW: endpoint CRUD, delivery history, disable/rotate
├── components/connectors-page.tsx                  # NEW: connect/sync/status for GitHub/Slack/Calendar
├── components/marketplace-page.tsx                 # NEW: browse + signature/scan status + install/uninstall
├── hooks/use-billing.ts                            # NEW: TanStack Query hooks for the above
└── app.tsx                                         # EDIT: route the new surfaces into the shell
```

**Structure Decision**: Web-service + web-app monorepo (mobile deferred, kept cheap via shared packages).
Three new framework-agnostic domain packages (`@novaflow/billing`, `@novaflow/connectors`,
`@novaflow/marketplace`) hold the provider/connector/marketplace logic behind ports; the entitlement
engine extends the existing `@novaflow/permissions` so it plugs into the *one* `PolicyService.assertCan`
seam; the sandbox extension extends the existing `@novaflow/workflow-engine` so webhooks/connectors/
packages all reuse one egress+quota+quarantine transport. New durable state is a handful of new tables
(append-only usage, durable delivery queue, dedup/mapping ledgers) + new graph node types; all 9 existing
tables are reused unchanged. Routes mount onto the existing flat `apps/sync-server/src/routes.ts` (plus a
dedicated `billing-webhook.ts` receiver), reusing 041's principal, 042's `AuditService`, and 043's
config boundary + rate limiter + observability.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| **Sandbox moved off the API event loop to a worker (`sandbox-host.ts`), beyond the current in-process `runner.ts`.** | This is the first epic to execute **third-party** code (connectors, marketplace packages) and untrusted templating (webhooks). The in-process runner cannot preempt a *synchronous* runaway (its own file comment + the gap-analysis risk note), so a hostile package could starve the API event loop — a direct Art. VII violation and an SC-015 failure. Isolation to a `worker_threads`/subprocess host is the minimum that makes third-party hosting safe. | Reusing the in-process runner as-is was rejected: it knowingly cannot kill a synchronous CPU runaway, so it cannot satisfy "MUST NOT starve the API event loop" once untrusted code runs. A full external isolate runtime (isolate-vm/Deno) was deferred (constitution "ports before runtimes"): we build the worker host + port now and can swap the heavier isolate behind the same `SandboxHost` port later without changing connector/webhook/marketplace callers. |
| **3 new domain packages (`billing`, `connectors`, `marketplace`) rather than folding into existing packages.** | Each is a distinct bounded context with its own port (`BillingPort`, `ConnectorDefinition`, package signing/scan) and its own third-party dependency surface (Stripe SDK; per-provider HTTP; crypto signing). Keeping the `stripe` import isolated to one adapter file and connector/marketplace code out of the API process honors Art. X (domain has no infrastructure dependency) and Art. VII (third-party blast radius contained). | Folding billing/connectors/marketplace into `workflow-engine` or the sync-server was rejected: it would leak the Stripe SDK and per-provider HTTP into shared/API code, couple unrelated bounded contexts, and make the provider non-swappable behind a port — violating Art. X and widening the third-party surface the constitution requires us to contain. |
