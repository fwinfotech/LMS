# Contract — Webhook deliveries: signing, retry, log, replay (FR-013…FR-017; US2, US6)

The signed, at-least-once, idempotent, retried, replayable delivery pipeline + the org-scoped delivery log. Deliveries themselves are an OUTBOUND HTTP POST (via `WebhookSenderPort`, mock/no-live in tests); the endpoints here are the admin LOG + REPLAY surface.

Base path: `/orgs/{orgId}/integrations/webhooks/deliveries`

## Delivered payload format (the receiver's view)

A delivery is an HTTP `POST` to the subscription `url` with:

**Headers:**

| Header | Value |
| --- | --- |
| `Content-Type` | `application/json` |
| `X-VideoMeet-Event-Id` | the stable `idempotencyKey` (same across retries + replay → de-dup key) |
| `X-VideoMeet-Event-Type` | the catalog event type |
| `X-VideoMeet-Timestamp` | the delivery timestamp (ISO) |
| `X-VideoMeet-Signature` | `sha256=<hex>` — HMAC-SHA256 over the **canonical JSON bytes** of the body, keyed by the subscription's signing secret |

**Body** (minimum non-sensitive metadata only — never bodies/files/media/secrets/tokens, FR-014):

```jsonc
{
  "id": "<idempotencyKey>",
  "type": "recording.ready",
  "occurredAt": "2026-06-14T10:00:00.000Z",
  "organizationId": "uuid",
  "data": { "recordingId": "uuid", "meetingId": "uuid" }   // ids only; NO media, NO URL
}
```

**Verification (receiver):** recompute `HMAC-SHA256(canonical(body), signingSecret)` and compare to `X-VideoMeet-Signature`. Any payload mutation changes the canonical bytes → the signature fails (SC-005). De-duplicate on `X-VideoMeet-Event-Id` (at-least-once).

## Delivery guarantees (server-side, Article X/XII)

- **At-least-once:** every retry + replay of one event→subscription reuses the same `idempotencyKey`.
- **Retry/backoff:** a non-2xx / unreachable attempt increments `attempt`, schedules `nextAttemptAt = now + backoff(attempt)` (exponential + jitter), status `RETRYING`. At `attempt >= maxAttempts` (env `WEBHOOK_MAX_ATTEMPTS`, default 6) → `FAILED` (+`failedAt`), not retried forever, still replayable.
- **Server-authoritative dispatch:** a `@Cron(EVERY_MINUTE)` sweeper claims due rows with `FOR UPDATE SKIP LOCKED`, idempotent, missed-tick health-monitored. Disabled under `NODE_ENV=test`; covered by direct invocation.
- **Per-attempt log:** each attempt appends a `WebhookDeliveryAttempt` (attemptNumber, responseCode, outcome, occurredAt).
- A persistently dead endpoint never blocks the platform or the event source.

## `GET /orgs/{orgId}/integrations/webhooks/deliveries` — log (`integration:read`)

**Query:** `subscriptionId?`, `status?`, `eventType?`, `cursor?`, `limit?`. **Response 200** (`WebhookDeliveryListDto`): cursor-paginated `WebhookDeliveryItemDto` (`id, subscriptionId, eventType, idempotencyKey, status, attempt, maxAttempts, nextAttemptAt, lastResponseCode, deliveredAt, failedAt, replayOfDeliveryId, createdAt`). Org-scoped (cross-tenant never visible, SC-013). Read-only — no secret, no full payload bytes beyond the minimum-metadata `data`.

## `GET /orgs/{orgId}/integrations/webhooks/deliveries/{id}` — one (`integration:read`)

**Response 200** (`WebhookDeliveryDetailDto`): the item + its `attempts[]`. **404** for a foreign/nonexistent id.

## `POST /orgs/{orgId}/integrations/webhooks/deliveries/{id}/replay` — replay (`integration:manage`)

Mints a NEW `WebhookDelivery` (same `eventType`, `payload`, `idempotencyKey`; `replayOfDeliveryId = {id}`; `status=PENDING`, `nextAttemptAt=now`) so the next sweep re-sends it (signed, same idempotency key). **Response 202** (`WebhookDeliveryItemDto` of the new row). Audited `integration.webhook_delivery_replayed`.

**Errors:** replay of a foreign/nonexistent delivery → **404**; replay targeting a soft-deleted subscription → **409 DELIVERY_NOT_REPLAYABLE**; non-Owner/Admin → **403**; no MFA → **403 MFA_ENROLLMENT_REQUIRED**.

## Delivery-outcome audit (no unaudited path, SC-011)

Each terminal outcome emits in-tx with the delivery transition: `integration.webhook_delivery_succeeded` / `integration.webhook_delivery_failed` (status, lastResponseCode, attempt — **no secret, no payload bytes**). Replay emits `integration.webhook_delivery_replayed`.
