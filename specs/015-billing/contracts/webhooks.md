# Contract: Inbound payment-processor webhook (US5; FR-017…FR-021)

Conventions: [README.md](./README.md). The processor calls this endpoint with payment
events. It is **public** (no session) but **authenticated by signature** and
**validated by Zod before any billing logic runs** (Article XVII), and handled
**idempotently / exactly-once** (Article XII). All against the **mock processor at the
port boundary** — no live calls.

---

## POST /billing/webhooks/:processor

No session (public). `:processor` ∈ `{ razorpay }`. The raw request body is read **before
parsing** so the signature is computed over the exact bytes.

**Headers**
- `X-Webhook-Signature` (the processor's HMAC; `WEBHOOK_SIGNING_SECRET` / mock secret).

**Request body** (processor-shaped; normalized by `PaymentProcessorPort.parseWebhookEvent`)
```json
{
  "id": "evt_abc123",
  "type": "payment.succeeded",
  "created_at": 1750000000,
  "payload": { "subscription": { "id": "mock_sub_…" }, "amount": 589410 }
}
```

**Processing pipeline** (in order — fail-closed):
1. **Signature check** — `PaymentProcessorPort.verifyWebhookSignature(rawBody, sig)`.
   Invalid → **400 WEBHOOK_VALIDATION_FAILED**, nothing applied.
2. **Zod parse** — `webhookEventSchema.parse(body)` (in `packages/shared/billing.ts`).
   Malformed/untrusted shape → **400 WEBHOOK_VALIDATION_FAILED**, nothing applied
   (validated before billing logic, FR-019).
3. **Org mapping** — resolve the subscription via
   `Subscription.processorSubscriptionRef` (never a client-supplied org id). Unmappable
   → **404 NOT_FOUND**, recorded `payment.event_rejected` (reason `unmappable`).
4. **Stale guard** — if the event's `created_at` is older than the subscription's
   `lastAppliedEventAt`, **reject** → **409 WEBHOOK_STALE_EVENT**, recorded
   `payment.event_rejected` (reason `stale`); newer state is **not** overwritten
   (FR-020).
5. **Exactly-once apply** — in one transaction: insert `ProcessedWebhookEvent(processor,
   eventId)` (the unique constraint makes a duplicate a caught no-op → **200** idempotent
   ack), apply the effect (status/period/payment-method update), advance
   `lastAppliedEventAt`, and emit `payment.event_applied` (before/after, correlation id,
   org-scoped) — all atomic (FR-021).

**Applied effects by event type**:
- `PAYMENT_SUCCEEDED` → if `TRIALING`/`PAST_DUE` → `ACTIVE`; clears `pastDueSince`;
  rolls/sets the current period; issues the period `Invoice`.
- `PAYMENT_FAILED` → `ACTIVE` → `PAST_DUE` (sets `pastDueSince`); entitlements then
  follow the grace policy (see [entitlements.md](./entitlements.md)).
- `SUBSCRIPTION_UPDATED` → reconcile plan/seats from the processor payload.
- `SUBSCRIPTION_CANCELLED` → `CANCELLED`; paid entitlements withdrawn.

**200** (valid-applied OR duplicate idempotent no-op)
```json
{ "received": true, "applied": true, "eventId": "evt_abc123" }
```
A duplicate returns `{ "received": true, "applied": false, "eventId": "evt_abc123" }`.

**Errors**:
- `400 WEBHOOK_VALIDATION_FAILED` — bad signature OR malformed payload (rejected before
  billing logic, never partially applied).
- `404 NOT_FOUND` — unmappable to an org.
- `409 WEBHOOK_STALE_EVENT` — older than the last applied event (no overwrite).

**Privacy** (FR-018, SC-007): the payload may carry a payment-method token/ref only —
**never raw card data**; the stored `ProcessedWebhookEvent` + `PaymentMethodRef` keep
tokens/refs only; financial/PII fields are redacted in logs. A negative test asserts no
stored/logged record contains a card number.

**Tests** (SC-006): valid-apply, duplicate (re-deliver same `eventId` → not
double-applied), stale (older `created_at` → rejected, state intact), malformed
(rejected, nothing applied), bad-signature (rejected), unmappable (rejected) — all
through the controller + mock adapter; no live call.
