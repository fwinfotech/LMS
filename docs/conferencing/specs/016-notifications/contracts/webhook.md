# Contract: Provider Delivery/Bounce Webhook

Inbound transactional-provider webhooks reconcile a delivery-log entry's status
(delivered / bounced / failed). External boundary → **Zod-validated before any business logic**
(Article XVII), **HMAC-signature authenticated**, matched to the originating send **by
identifier within the same org**, applied **idempotently + monotonically**, **never creates** a
send, **rejects** cross-tenant/unknown. Mirrors `apps/api/src/billing/webhooks.controller.ts`
(the proven `@Public()` + signature + Zod + exactly-once-by-stored-ref pattern). In NO-LIVE-SEND
mode no real provider calls this; it is exercised with **simulated, signed** payloads in tests.

Path: `/notifications/webhooks/{provider}` — PUBLIC (no session; the provider calls it).

---

## POST `/notifications/webhooks/{provider}`

**Path**: `provider` (e.g. `mock`, `ses`, `sendgrid` — the provider key; only `mock` exercised
tonight).

**Headers**: `x-webhook-signature` — HMAC over a canonical re-serialization of the parsed body
(the billing precedent: robust without a custom raw-body parser; any field mutation changes the
canonical bytes → signature fails).

**Body** (Zod schema `notificationWebhookSchema`, validated before logic)
```jsonc
{
  "event": "delivered",                 // "delivered" | "bounced" | "failed"
  "providerMessageId": "prov-msg-abc",  // matches NotificationLog.providerMessageId
  "occurredAt": "2026-06-13T08:05:00.000Z",
  "reason": "mailbox full"              // optional; PII-light; stored on bounce/failure
}
```

**200 `NotificationWebhookAckDto`**
```jsonc
{ "status": "applied" }   // "applied" | "noop" | "ignored"
```
- `applied` — the matching send's status advanced (e.g. RENDERED/SENT → DELIVERED/BOUNCED/FAILED).
- `noop` — a duplicate/stale webhook (status equal-to/behind current terminal) → no change
  (idempotent; `WEBHOOK_STALE_EVENT` semantics, surfaced as a 200 noop ack rather than an error
  so the provider does not retry forever).
- `ignored` — `providerMessageId` matched no send (or cross-tenant) → **nothing created**, 200
  ack (do not leak existence; never create).

**400 `WEBHOOK_VALIDATION_FAILED`** — bad signature OR a payload that fails the Zod schema;
rejected before any reconciliation logic runs.

---

## Idempotency + safety rules (FR-024 / SC-009 / Article XII / XVII)

1. **Validate first** — Zod parse + signature check before touching the DB. A malformed/forged
   payload never reaches business logic.
2. **Match by id within org** — find the `NotificationLog` by `providerMessageId`; the row's
   `organizationId` is authoritative. A `providerMessageId` from another tenant's row is treated
   as the row it belongs to (its org), never the caller's assumption — there is no caller org on
   a public webhook, so the match is purely by the unique provider id; an unknown id → `ignored`.
3. **Monotonic status** — `DELIVERED`/`BOUNCED`/`FAILED` are terminal; a webhook that would move
   a send backwards (e.g. `delivered` after `bounced`, or a second `delivered`) is a `noop`.
4. **Never create** — an unknown `providerMessageId` produces NO row (`ignored`).
5. **Idempotent** — replaying the exact same webhook yields the same final state (the second is a
   `noop`). `lastWebhookAt` records the reconciliation time.
6. **Audit** — a `bounced`/`failed` reconciliation emits `notification.bounced` (PII-minimized);
   a `delivered` updates the row but is delivery-log evidence (not a separate audit event).
