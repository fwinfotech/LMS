# Quickstart: Integrations & Webhooks

**Feature ID:** `028-integrations-webhooks`

Demonstrates the slice end-to-end: outbound delivery + retry/DLQ, inbound dedup, and scoped API keys.
Module: `apps/api/src/modules/integrations`.

## Prerequisites
- Local Postgres reachable via `TEST_DATABASE_URL` (see memory: *Local Postgres DB tests*).
- API + worker running locally (see memory: *Run full stack locally*).
- An org-admin JWT (`org_admin` / super-admin) for the management routes.

## Run the tests (fastest path to see it work)
```sh
# unit (pure domain: signing, freshness, backoff, api-key)
pnpm --filter @repo/api test signature.test
pnpm --filter @repo/api test api-key.test

# integration (publish→deliver, retry→DLQ, inbound dedup, key lifecycle) — needs Postgres
pnpm --filter @repo/api test integrations.integration.test

# safety invariants (forgery, replay, no-plaintext, tenant isolation, authz)
pnpm test:invariants:gate
```

## Demo 1 — Outbound: register, publish, deliver
1. `POST /v1/integrations/webhooks/endpoints` with `{ "url": "https://x.test/hook", "eventTypes":
   ["course.published"] }` → returns `{ id, url, eventTypes, secret }` (save the `secret` — shown once).
2. A producer calls `publish(tenantId, "course.published", { courseId })` → enqueues one signed
   `WebhookDelivery` per subscribed active endpoint (`nextAttemptAt = now`).
3. The worker's `deliverDue()` claims due rows (SKIP LOCKED), POSTs them with `x-lumen-signature`, and on
   2xx marks `status = delivered`.

## Demo 2 — Retry → DLQ
- Point an endpoint at a URL that returns 500. Each `deliverDue()` increments `attempts`, sets
  `status = pending`, and pushes `nextAttemptAt` out by the backoff ladder (60/300/1800/7200/21600s).
- After 5 failed attempts the row becomes `status = 'dead'` with `lastError` retained — parked, never
  dropped.

## Demo 3 — Inbound: signed receipt + replay dedup
1. Build the body `JSON.stringify(data)` and sign `signPayload(secret, ts, body)` (secret from
   `WEBHOOK_SECRET_<SOURCE>` env, default `dev-inbound-secret`).
2. `POST /v1/webhooks/inbound/razorpay` with `{ externalId, eventType, timestamp: ts, signature, data }`
   → `{ accepted: true, duplicate: false }`.
3. Re-post the identical message → `{ accepted: true, duplicate: true }` (one row only).
4. Tamper with the signature or use a stale `timestamp` (> ±300s) → `401`, **no row recorded**.

## Demo 4 — API keys: create once, verify, revoke
1. `POST /v1/integrations/api-keys` with `{ "name": "partner-ci", "scopes": ["read"] }` → returns
   `{ id, name, prefix, plaintext }` (plaintext shown once; only the hash is stored).
2. Verify the presented key (prefix point-read → constant-time hash compare → not revoked).
3. `DELETE /v1/integrations/api-keys/:id` → the next verify returns denied.

## Demo 5 — Credential verification (stub)
- `POST /v1/integrations/credentials/verify` with `{ "kind": "digilocker_aadhaar", "reference": "…" }`
  → `{ verified: false, detail: "no verifier configured" }`. Swap `CredentialVerifierPort` for a real
  DigiLocker/CRS adapter to go live.
