# Contract — Webhook subscriptions + event catalog (FR-011, FR-012, FR-014; US2)

Owner/Admin registration of org webhook subscriptions. All routes `@OrgScoped()`; reads `integration:read`, writes `integration:manage` (MFA-gated). The signing secret is shown **once** at registration, encrypted-at-rest, never logged.

Base path: `/orgs/{orgId}/integrations/webhooks`

## Event catalog (the single source of truth, R1)

The subscribable types are the closed `WEBHOOK_EVENT_TYPES` union in `packages/shared/src/integrations.ts` (shared with the admin SPA so the form offers exactly these):

```
meeting.created   meeting.updated   meeting.cancelled
session.started   session.ended
recording.ready
consent.accepted
```

A subscription requesting any other type → **400 UNKNOWN_EVENT_TYPE** (default-deny). Each type's payload carries **only** minimum non-sensitive metadata (ids/type/timestamp) — see [webhook-deliveries.md](./webhook-deliveries.md). `GET /orgs/{orgId}/integrations/webhooks/event-catalog` returns the catalog (`integration:read`) for the admin form.

## `POST /orgs/{orgId}/integrations/webhooks` — register (`integration:manage`)

**Request** (`CreateWebhookSubscriptionDto`):

| Field | Type | Rules |
| --- | --- | --- |
| `url` | string (URL; https in prod) | required; max length bounded |
| `eventTypes` | string[] | required; non-empty; each ∈ catalog |

**Response 201** (`IssuedWebhookSubscriptionDto`) — signing secret shown **once**:

```jsonc
{
  "id": "uuid",
  "url": "https://hooks.example.com/vm",
  "eventTypes": ["session.started", "recording.ready"],
  "status": "ENABLED",
  "signingSecret": "whsec_…",     // SHOWN ONCE — encrypted at rest, never returned/logged again
  "createdAt": "2026-06-14T…"
}
```

**Errors:** unknown event type → **400 UNKNOWN_EVENT_TYPE**; bad URL/empty types → **400 VALIDATION_FAILED**; non-Owner/Admin → **403**; no MFA → **403 MFA_ENROLLMENT_REQUIRED**. Audited `integration.webhook_subscription_created` (url redacted to host, eventTypes — **no secret**).

## `GET /orgs/{orgId}/integrations/webhooks` — list (`integration:read`)

**Response 200** (`WebhookSubscriptionListDto`): array of `WebhookSubscriptionItemDto` (`id, url, eventTypes, status, createdAt`) — **never** the signing secret. Org-scoped.

## `PATCH /orgs/{orgId}/integrations/webhooks/{id}` — update / enable / disable (`integration:manage`)

**Request** (`UpdateWebhookSubscriptionDto`, all optional): `url?`, `eventTypes?` (each ∈ catalog), `status?` (`ENABLED | DISABLED`). **Response 200** (`WebhookSubscriptionItemDto`). A `DISABLED` subscription delivers nothing. Audited `integration.webhook_subscription_updated` (before/after).

## `DELETE /orgs/{orgId}/integrations/webhooks/{id}` — delete (`integration:manage`)

Soft-tombstones (`deletedAt`) so the delivery log stays readable; stops all future delivery. **Response 204**. Audited `integration.webhook_subscription_deleted`.

## Delivery semantics (summary; full detail in webhook-deliveries.md)

When a subscribed event occurs, the platform enqueues one signed `WebhookDelivery` per matching ENABLED subscription. Only subscribed types deliver (an unsubscribed type → nothing). Payloads are HMAC-signed over canonical bytes with the subscription secret and carry a stable idempotency key; failures retry with exponential backoff up to a bound, then mark FAILED (still replayable).

## Authorization matrix (negative tests)

| Actor | register/update/delete | list/read |
| --- | --- | --- |
| Owner/Admin (MFA) | ✅ | ✅ |
| Auditor | ❌ 403 (recorded) | ✅ |
| Host/Assistant/Participant | ❌ 403 | ❌ 403 |
| Cross-org actor | ❌ 404 | ❌ 404 |
