# Tasks: Integrations & Webhooks

**Feature ID:** `028-integrations-webhooks` · plan: `specs/028-integrations-webhooks/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was actually shipped in
> `apps/api/src/modules/integrations`.

## Phase 1 — Setup
- [x] T001 [setup] Scaffold `modules/integrations` (`domain/`, `integrations.module.ts`); register
  `IntegrationsModule` in the API root and wire the worker `deliverDue` step. [INTG]

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma models `InboundWebhookEvent` (unique `(source, externalId)`), `WebhookEndpoint`
  (index `(tenantId, active)`, soft-delete), `WebhookDelivery` (index `(status, nextAttemptAt)`),
  `ApiKey` (unique `prefix`, index `tenantId`) + migration; update test-harness TRUNCATE/reset list. [INTG]
- [x] T011 [test] Schema/invariant test: inbound `(source, externalId)` unique-violation maps to an
  idempotent duplicate; tenant-scoped reads return nothing cross-tenant. *(covered in
  `integrations.invariant.test.ts` + `integrations.integration.test.ts`)* [INTG]

## Phase 3 — Domain (pure)
- [x] T020 [domain] `signature.ts` — `signPayload` (HMAC-SHA256 over `<ts>.<body>`), `safeEqualHex`
  (constant-time), `verifyInbound` (freshness ±300s then constant-time compare; `stale` before secret
  work), `backoffSeconds` ladder. [INTG]
- [x] T021 [test] `signature.test.ts` — round-trip verify, bad-signature rejection, stale rejection,
  backoff ladder values. [INTG]
- [x] T022 [domain] `api-key.ts` — `generateApiKey` (`lk_<8hex>.<48hex>`), `hashApiKey` (SHA-256),
  `parseApiKey` (prefix split + validation), `apiKeyMatches` (constant-time hash compare). [INTG]
- [x] T023 [test] `api-key.test.ts` — generated key parses, matches its own hash, mismatched/garbage
  plaintext rejected, prefix is non-secret. [INTG]
- [x] T024 [domain] `ports.ts` — `OutboundHttpPort`, `CredentialVerifierPort` + DI symbols. [INTG]

## Phase 4 — Application (use cases)
- [x] T030 [app] `IntegrationsService` — `receiveInbound` (verify → idempotent create → duplicate no-op),
  `publish` (fan-out signed deliveries to subscribed active endpoints), `deliverDue` (claim due rows
  SKIP LOCKED → POST → delivered/retry-with-backoff/dead@5), endpoint CRUD, API-key create/list/revoke/
  verify, `verifyCredential` (via port). Admin gate via `PolicyService.canManageMembers`. [INTG]
- [x] T031 [test] Use-case tests (clock injected, deterministic): publish→deliver delivered; no enqueue
  for unsubscribed event; retry→backoff→dead after 5 attempts; inbound first-accept/redelivery-duplicate;
  key create→verify→revoke→denied. *(`integrations.integration.test.ts`)* [INTG]

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `FetchOutboundHttp` (global `fetch` POST), `StubCredentialVerifier` (returns
  not-confirmed pending real DigiLocker/CRS); raw-SQL SKIP LOCKED claim in `deliverDue`; per-source
  inbound secret from `WEBHOOK_SECRET_<SOURCE>` env. [INTG]
- [x] T041 [test] Integration test against local Postgres exercises the SKIP-LOCKED claim and the durable
  retry/DLQ lifecycle via a `FakeHttp` adapter. [INTG]

## Phase 6 — Presentation
- [x] T050 [api] `IntegrationsController` (`/v1/integrations/*`, `JwtAuthGuard` + admin policy) with
  validated DTOs (`RegisterEndpointDto`, `CreateApiKeyDto`, `VerifyCredentialDto`); public
  `InboundWebhookController` (`/v1/webhooks/inbound/:source`, **no** JWT — signature is auth, global
  rate-limit applies) with `InboundWebhookDto`; OpenAPI tags. [INTG]
- [x] T051 [test] Contract/e2e coverage of management routes (admin-only 403) and inbound accept/duplicate
  via the service tests. [INTG]

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `IntegrationsModule` imports `AuthModule`; provides `OUTBOUND_HTTP`/`CREDENTIAL_VERIFIER`;
  exports `IntegrationsService` so producers can call `publish`. Admin SPA Integrations console wired in
  031 over `@repo/api-client`. [INTG]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 FORGERY: an inbound webhook with a bad signature is rejected and NOT recorded (0 rows).
- [x] INV-2 REPLAY/FRESHNESS: a correctly-signed but stale inbound webhook is rejected and NOT recorded.
- [x] INV-3 NO-PLAINTEXT: an API key is persisted only as a 64-hex SHA-256 hash; the stored row contains
  nothing equal to the secret.
- [x] INV-4 TENANT-ISOLATED: an admin cannot see or (soft-)delete another org's webhook endpoint.
- [x] INV-5 AUTHZ: a non-admin (learner) cannot manage integrations (create key / register endpoint).
