# API Contracts: Integrations & Webhooks

**Feature ID:** `028-integrations-webhooks`
**Base:** `/v1` · OpenAPI 3.1 · regenerate `@repo/api-client`

All `/v1/integrations/*` routes require a JWT and **organization-admin** authority
(`PolicyService.canManageMembers`); a non-admin gets `403`. The public inbound route has **no** JWT —
authentication is the HMAC signature plus the global rate-limit guard.

## Management — Webhook endpoints (admin)

### POST /v1/integrations/webhooks/endpoints
Register an outbound destination.
- Body: `{ url: string (URL), eventTypes: string[] }`
- Returns `{ id, url, eventTypes, secret }` — **secret returned exactly once**.
- Errors: `403` non-admin (`ForbiddenError`); `422` invalid URL / body.

### GET /v1/integrations/webhooks/endpoints
List the org's active endpoints `{ id, url, eventTypes, active, createdAt }[]` (tenant-scoped,
`deletedAt = null`).
- Errors: `403` non-admin.

### DELETE /v1/integrations/webhooks/endpoints/:id
Soft-delete (set `active=false`, `deletedAt=now`). Cross-tenant id is a no-op. Returns
`{ id, deleted: true }`.
- Errors: `403` non-admin.

## Management — API keys (admin)

### POST /v1/integrations/api-keys
Issue a scoped key.
- Body: `{ name: string (1..120), scopes?: string[] }`
- Returns `{ id, name, prefix, plaintext }` — **plaintext shown once**; only the hash is stored.
- Errors: `403` non-admin; `422` invalid body.

### GET /v1/integrations/api-keys
List keys `{ id, name, prefix, scopes, lastUsedAt, revokedAt, createdAt }[]` — never the secret.
- Errors: `403` non-admin.

### DELETE /v1/integrations/api-keys/:id
Revoke (set `revokedAt`). Effective on the next use. Returns `{ id, revoked: true }`.
- Errors: `403` non-admin.

## Credential verification (admin)

### POST /v1/integrations/credentials/verify
Verify an official credential via the `CredentialVerifierPort`.
- Body: `{ kind: string, reference: string }`
- Returns `{ verified: boolean, detail?: string }` (stub returns `{ verified: false, detail: "no
  verifier configured" }`).
- Errors: `403` non-admin; `422` invalid body. *(Consent gate `403` lands with the real verifier
  adapter. (inferred))*

## Public — Inbound ingestion (signature-authenticated)

### POST /v1/webhooks/inbound/:source
Receive a signed message from an approved external system. **No JWT**; the HMAC signature over
`<timestamp>.<canonical JSON of data>` is the authentication, verified with the per-source secret
(`WEBHOOK_SECRET_<SOURCE>` env), plus a ±300s freshness window.
- Body: `{ externalId: string, eventType: string, timestamp: number, signature: string, data: object }`
- Returns `{ accepted: true, duplicate: false }` on first receipt, `{ accepted: true, duplicate: true }`
  on an idempotent redelivery (same `source`+`externalId`).
- Errors: `401` (`UnauthorizedError`) for a forged signature (`bad_signature`) or stale timestamp
  (`stale`) — **no data is recorded**; `422` invalid body; `429` rate-limited.

## Typed-error summary
- `401` — forged/stale inbound message (auth failure on the public route).
- `403` — non-admin attempting integration management (consent gate, once live).
- `422` — DTO/payload validation failure (invalid URL, body, types).
- `429` — rate limit on the public inbound endpoint.
- Inbound duplicate is **not** an error: returned as an accepted no-op (`duplicate: true`).
