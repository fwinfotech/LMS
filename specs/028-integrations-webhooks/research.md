# Research: Integrations & Webhooks

**Feature ID:** `028-integrations-webhooks`

Key decisions and the alternatives considered, grounded in the shipped implementation.

## D1 — Outbound delivery: Postgres durable queue (SKIP LOCKED) vs BullMQ/Redis
**Decision:** A `WebhookDelivery` table drained by a worker step (`deliverDue`) that claims due rows with
`UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`, then advances delivered / retry-with-backoff /
dead.
**Why:** Delivery state lives transactionally next to the source data; no second store to run for
tests/local; survives a Redis outage; SKIP LOCKED gives the same concurrent at-least-once claim.
**Alternative rejected:** BullMQ/Redis (the plan's first sketch) — extra infra and a second source of
truth for delivery state.

## D2 — Outbound signing: HMAC-SHA256 over `<timestamp>.<body>`
**Decision:** Sign `${timestamp}.${body}` with the endpoint secret; ship the hex digest in
`x-lumen-signature`.
**Why:** Binding the timestamp to the body means a captured signature can't be replayed against a
different body; the subscriber holds the same secret to verify.
**Alternative rejected:** Signing the body alone (no timestamp binding) — allows replay; asymmetric
signing — heavier and unnecessary for a shared-secret partner relationship.

## D3 — Inbound at-most-once: unique `(source, externalId)` as the dedup gate
**Decision:** Insert an `InboundWebhookEvent`; a `P2002` unique-violation is treated as
`{ accepted: true, duplicate: true }`.
**Why:** The database is the single source of truth for "already handled"; race-free under concurrency
without an app-level lock.
**Alternative rejected:** A Redis idempotency key / in-memory set — non-durable, racy, and a second store.

## D4 — Inbound freshness before signature work
**Decision:** Reject a timestamp outside ±300s **before** computing the HMAC; then constant-time-compare.
**Why:** Cheap rejection of stale replays first; constant-time compare avoids a signature timing oracle.
**Alternative rejected:** Verifying signature first — wastes secret-dependent work on obviously-stale
requests.

## D5 — API keys: hash-only storage with a non-secret prefix
**Decision:** Key is `lk_<8hex>.<48hex>`; store `sha256(plaintext)` and the `prefix`; verify by prefix
point-read then constant-time hash compare; plaintext shown once.
**Why:** A DB disclosure never yields usable keys; the indexed prefix makes verification a point read, not
a table scan.
**Alternative rejected:** Storing the plaintext, or hashing without a prefix (forces a scan), or
argon2/bcrypt (the plan named these; SHA-256 of a high-entropy 48-hex secret is sufficient and far
cheaper per request). *(deviation from plan — (inferred))*

## D6 — Inbound endpoint authenticates by signature, not JWT
**Decision:** The public `POST /v1/webhooks/inbound/:source` carries **no** `JwtAuthGuard`; the HMAC
signature is the auth, and the global rate-limit guard still applies.
**Why:** External providers can't carry our JWTs; the signature + freshness window is the standard
partner-auth model.
**Alternative rejected:** Requiring a JWT or an API key on inbound — providers can't supply either.

## D7 — Credential verification behind a port, shipped as a stub
**Decision:** `CredentialVerifierPort` (DigiLocker / CRS shape) with a `StubCredentialVerifier` returning
`{ verified: false, detail: 'no verifier configured' }`.
**Why:** Real government integration needs onboarding/credentials unavailable at build time; the port
keeps callers decoupled and the slice testable.
**Alternative rejected:** Hard-coding a specific government API — couples the platform and blocks building
without live access.

## D8 — Retry/backoff ladder and DLQ depth
**Decision:** `60, 300, 1800, 7200, 21600`s backoff, dead-letter at 5 attempts (`status = 'dead'`).
**Why:** Meets SC-002 (≥5 retries spread over ≥6h before parking) with zero silent loss.
**Alternative rejected:** Fixed-interval retry — either hammers a down endpoint or recovers too slowly.
