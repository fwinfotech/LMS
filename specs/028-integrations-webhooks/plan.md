# Implementation Plan: Integrations & Webhooks

**Feature ID:** `028-integrations-webhooks`
**Inputs:** `speckit-prompts/028-integrations-webhooks/plan.md` · spec: `specs/028-integrations-webhooks/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS) on backend; React 19 + Vite for the admin UI.
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), `@nestjs/swagger`, `class-validator`
  (internal DTOs), Node `crypto` (HMAC-SHA256 signing, SHA-256 key hashing, constant-time compare);
  admin UI: TanStack Query v5, React Router v7, `@repo/ui-web`, `@repo/design-tokens`, `@repo/api-client`.
  *(BullMQ/Redis were the planned queue substrate; the shipped delivery queue is a Postgres
  `FOR UPDATE SKIP LOCKED` durable queue driven by a worker step — no Redis dependency for outbound
  delivery. (inferred))*
- **Storage:** PostgreSQL — models `InboundWebhookEvent` (dedup ledger), `WebhookEndpoint`,
  `WebhookDelivery`, `ApiKey`; raw SQL (`UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`) for the
  due-delivery picker; unique `(source, external_id)` for inbound at-most-once; key stored as SHA-256
  hash with an indexed non-secret `prefix` for point-read verification.
- **Testing:** Vitest — unit (HMAC sign/verify, replay window, backoff ladder, API-key gen/parse/match),
  integration (publish→deliver, retry→DLQ, inbound accept/duplicate, key create/verify/revoke against
  local Postgres), and security invariants (forgery, replay, no-plaintext, tenant isolation, authz).
- **Target Platform:** api (admin management routes + public inbound route), worker (the `deliverDue`
  step that drains the durable delivery queue), admin SPA (Integrations console).
- **Project Type:** SpecKit "Web application" (backend `apps/api` + `apps/worker` + frontend `apps/admin`);
  the 4-app monorepo extension applies for the admin UI only — no `apps/mobile` for this feature.
- **Performance Goals:** outbound delivery dispatched p95 < 5s after the producing event, p99 < 30s;
  inbound signature+freshness+dedup check p95 < 50ms; verifier round-trip p95 < 10s (bounded by the
  external service, with timeout + circuit guard).
- **Constraints:** tenant isolation (IV) on all integration data; consent gate (VI) before PII
  verification; append-only audit (II/IX) for credential/verification events; pagination + /v1 + typed
  errors (X); Zod/validated DTOs at the external boundary (XVIII); secrets hashed/never logged (V);
  per-tenant + per-key rate limiting (IV/X).
- **Scale/Scope:** tens of subscriptions and a handful of API keys per org; outbound volume tracks the
  outbox event rate (enrollments/grades/certificates); inbound and verification volumes modest at launch;
  design for retry storms and a slow/unavailable external verifier.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Validated DTOs at the boundary (XVIII) is the headline
  Article; no domain logic in controllers (XII/III); outbound side-effects via the durable queue, single
  owner (VII/XIV); inbound idempotent + replay/freshness dedup (X); typed errors + /v1 (X); tenant
  isolation (IV); consent gate before PII verification (VI); secrets hashed, never logged (V).
- [x] Gate 2 (post-design): re-checked. **Deviation:** outbound queue uses Postgres SKIP LOCKED rather
  than BullMQ/Redis (recorded in Complexity Tracking). No other deviations.

## Design notes

- **data-model.md:** entities/VOs/invariants/events — `WebhookEndpoint` (targetUrl, secret, subscribed
  event-type set, active/soft-deleted), `WebhookDelivery` (signed payload, status lifecycle, attempts,
  next-attempt, last error, parked/dead), `InboundWebhookEvent` (source + externalId + receivedAt, unique
  key for at-most-once), `ApiKey` (name, scopes[], keyHash, prefix, revokedAt, lastUsedAt). VOs:
  `WebhookSecret`, `Signature`, `ApiKeyScope`, `FreshnessWindow` (±300s), `BackoffLadder`
  (60/300/1800/7200/21600s). Invariants: a revoked key is never accepted; an inbound message is acted on
  at most once; every integration record carries `tenant_id`; a forged/stale inbound is never recorded.
  Outbound is published from a fan-out (`publish`) keyed on subscribed event types — integrations is the
  single subscriber owner for outbound delivery.
- **contracts/:** REST routes — `POST/GET/DELETE /v1/integrations/webhooks/endpoints`,
  `POST/GET/DELETE /v1/integrations/api-keys`, `POST /v1/integrations/credentials/verify`, and the public
  `POST /v1/webhooks/inbound/:source` (signature is the auth). Typed errors: 401 (forged/stale inbound —
  `UnauthorizedError`), 403 (non-admin management — `ForbiddenError`), 409 (inbound duplicate is returned
  as an accepted no-op, not an error). Regenerate `@repo/api-client`.
- **application:** use cases on `IntegrationsService` — `registerEndpoint`, `listEndpoints`,
  `deleteEndpoint`, `publish`, `deliverDue` (worker step), `receiveInbound`, `createApiKey`,
  `listApiKeys`, `revokeApiKey`, `verifyApiKey`, `verifyCredential`. Transactional boundaries: the inbound
  dedup-insert is the atomic at-most-once gate (unique violation = duplicate); delivery lifecycle advances
  per-row. Outbound delivery is never inline on the producing request.
- **infrastructure:** Prisma over `getClient('primary')`; raw SQL SKIP LOCKED picker; ports —
  `OutboundHttpPort` (default `FetchOutboundHttp`), `CredentialVerifierPort` (default
  `StubCredentialVerifier`; DigiLocker/CRS adapters are a follow-up). Inbound signing secret resolved per
  source from env (`WEBHOOK_SECRET_<SOURCE>`).
- **presentation:** thin controllers; `class-validator` DTOs; `JwtAuthGuard` + admin policy
  (`canManageMembers`) on management routes; the inbound controller has **no** JWT guard — auth is the
  HMAC signature plus the global rate-limit guard.
- **frontend:** `apps/admin` Integrations console (built in 031) over `@repo/api-client` — endpoints
  list/create/delete and API-key manager (create-shows-secret-once, revoke); role-gated, typed-error
  handling, i18n, light/dark, WCAG 2.1 AA.
- **observability:** spans for inbound verification, outbound dispatch, queue draining; log fields for
  tenant id, endpoint id, delivery attempt, source, externalId (no secrets/PII); SLO signals for delivery
  success/failure, retry counts, DLQ depth, inbound rejection counts.
- **quickstart.md:** register a subscription, fire a publish, watch a signed delivery + retry/DLQ on a
  down endpoint, post a signed inbound message and watch dedup reject the replay, create+verify+revoke a
  scoped API key.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Outbound delivery queue is Postgres `FOR UPDATE SKIP LOCKED` rather than BullMQ/Redis | Keeps delivery durable and transactional with the source data, no extra infra to run for tests/local; survives a Redis outage | A separate Redis/BullMQ queue adds a moving part and a second source of truth for delivery state; SKIP LOCKED gives the same at-least-once claim with one store |
| Credential verifier ships as a stub adapter (returns "not confirmed") | Real DigiLocker/CRS integration needs external onboarding/credentials not available at build time; the port keeps callers decoupled | Hard-coding a specific government API would couple the platform and block building/testing without live access |
