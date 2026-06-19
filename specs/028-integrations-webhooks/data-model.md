# Data Model: Integrations & Webhooks

**Feature ID:** `028-integrations-webhooks`

## Entities

### WebhookEndpoint (aggregate — Outbound Destination)
A registered partner URL that receives signed event notifications.
- `id`, `tenantId`, `url`, `secret` (signing secret, shared with subscriber; returned once on create),
  `eventTypes` (string[] of subscribed event types), `active`, `createdAt`, `deletedAt` (soft delete).
- Relations: has many `WebhookDelivery`.

### WebhookDelivery (Delivery Attempt)
A durable per-endpoint delivery record driving the retry/backoff/DLQ lifecycle.
- `id`, `tenantId`, `endpointId`, `eventType`, `payload` (Json), `signature` (HMAC over the canonical
  body), `status` (`pending | processing | delivered | failed | dead`), `attempts`, `nextAttemptAt`,
  `lastError`, `deliveredAt`, `createdAt`.

### InboundWebhookEvent (Inbound Message — dedup ledger)
One row per accepted inbound event; the unique key is the at-most-once gate.
- `id`, `tenantId?`, `source` (provider key, e.g. `razorpay`/`digilocker`), `externalId` (provider event
  id), `eventType`, `receivedAt`.

### ApiKey (aggregate — Access Credential)
A scoped key issued to a partner; only the hash is stored.
- `id`, `tenantId`, `name`, `prefix` (non-secret lookup handle `lk_<8hex>`, unique), `keyHash`
  (`sha256(plaintext)`), `scopes` (string[]), `lastUsedAt`, `revokedAt`, `createdAt`.

### VerificationRequest (conceptual)
A credential-verification request against DigiLocker/CRS. *(No persisted Prisma model shipped — handled
via the `CredentialVerifierPort` returning `{ verified, detail }`; the stub returns not-confirmed.
Persisting outcomes is a documented follow-up. (inferred))*

## Value objects
- **Signature** — HMAC-SHA256 hex over `<timestamp>.<body>`; binds timestamp to body so a captured
  signature can't be replayed against a different body.
- **FreshnessWindow** — ±300s (default `toleranceSec`); a stale timestamp is rejected before any
  secret-dependent work.
- **BackoffLadder** — retry delays in seconds: `60, 300, 1800, 7200, 21600` (capped); spread ≥ 6h.
- **ApiKeyScope** — string scope entries on `ApiKey.scopes` constraining permitted actions.
- **WebhookSecret** — 48-hex random per endpoint (outbound); per-source env secret (inbound).

## Invariants
- **At-most-once inbound:** a redelivery with the same `(source, externalId)` is a unique-violation
  (`P2002`) returned as `{ accepted: true, duplicate: true }` — never re-handled. (INV via unique index)
- **No forged/stale write:** a bad-signature or stale inbound throws and records **zero** rows.
- **Revoked key never accepted:** `verifyApiKey` returns `null` once `revokedAt` is set.
- **Hash-only credential:** `keyHash` is a 64-hex SHA-256; plaintext is shown once and never stored.
- **Tenant isolation:** every record carries `tenantId`; reads/deletes are tenant-filtered; cross-tenant
  delete is a no-op (`updateMany` with `tenantId` predicate).
- **DLQ terminal:** a delivery reaching `attempts >= 5` is set `dead` and parked, not dropped.

## Domain events
- Outbound fan-out is driven by `publish(tenantId, eventType, payload)` — integrations is the single
  subscriber owner that turns producer events (e.g. `course.published`, `grade.calculated`,
  `certificate.issued`) into signed deliveries; it does not re-emit.

## Prisma models (actual)
`InboundWebhookEvent`, `WebhookEndpoint`, `WebhookDelivery`, `ApiKey`
(in `packages/database/prisma/schema.prisma`, ~lines 598–667).

## Indexes
- `InboundWebhookEvent`: `@@unique([source, externalId])` — idempotent ingestion.
- `WebhookEndpoint`: `@@index([tenantId, active])`.
- `WebhookDelivery`: `@@index([status, nextAttemptAt])` — backs the SKIP-LOCKED due picker.
- `ApiKey`: `prefix @unique` (indexed point-read for verification), `@@index([tenantId])`.
