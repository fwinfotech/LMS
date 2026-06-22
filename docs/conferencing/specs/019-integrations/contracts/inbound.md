# Contract — Inbound third-party payloads (FR-023; US5)

Every inbound third-party payload (calendar callbacks now; connector inputs later) is validated and authenticated at the boundary BEFORE any business logic, mapped to its org via a STORED ref, and processed exactly-once. Mirrors the billing (`/billing/webhooks/:processor`) and notification provider-webhook precedents.

## `POST /integrations/inbound/calendar/{connectionId}` — `@Public()`

The inbound calendar callback endpoint (mock/no-live: exercised by tests + a future live provider).

**Auth + validation pipeline (fail-closed order, R9):**

1. **Sender authentication FIRST** — verify a signature header (`X-Calendar-Signature`, HMAC over canonical bytes with a per-connection inbound secret) of the SENDER. An unverified/missing signature → **401** (never trust the payload's self-asserted identity). No business logic runs before this.
2. **Zod validation** — parse + validate against the `inboundCalendarEventSchema` (`packages/shared/src/integrations.ts`). Malformed/extra-field/unverifiable → **400 INBOUND_VALIDATION_FAILED**, not acted upon (no partial effect, Article XVII).
3. **Org mapping via stored ref** — resolve the org from the `CalendarConnection` row (`{connectionId}`), NEVER from a client-supplied org id. Unknown connection / disconnected → ignored (no row created/mutated).
4. **Exactly-once apply** — inside one transaction: insert the unique `ProcessedInboundEvent (source='CALENDAR', externalEventId)` ledger row (a duplicate → caught `P2002` no-op), then apply the effect (record the external change; do NOT override VideoMeet authority for VideoMeet-owned meetings, R8), then audit.

**Request body** (Zod, illustrative):

```jsonc
{
  "externalEventId": "ext-evt-123",       // exactly-once key
  "changeType": "updated" | "cancelled",
  "externalCalendarId": "cal-abc",
  "occurredAt": "2026-06-14T10:00:00Z"
}
```

**Responses:**

| Outcome | Status | Body |
| --- | --- | --- |
| Applied | 200 | `{ "status": "applied" }` |
| Duplicate/stale (no-op) | 200 | `{ "status": "noop" }` (idempotent — no double effect) |
| Unknown / cross-tenant reference (ignored) | 200 | `{ "status": "ignored" }` (never creates/mutates a row) |
| Bad signature | 401 | `{ "code": "INVALID_TOKEN" }` |
| Malformed / failed Zod | 400 | `{ "code": "INBOUND_VALIDATION_FAILED" }` |

Returning 200 for noop/ignored (rather than an error) matches the notification-webhook precedent and prevents a sender from retry-storming on a benign duplicate; the rejection cases (bad sig / malformed) return 4xx. A rejected payload is recorded `integration.inbound_rejected` (reason, no payload secrets).

## Exactly-once guarantee (US5, SC-009)

- A valid payload is applied once; a duplicate/stale `externalEventId` is a no-op (`ProcessedInboundEvent` unique ledger).
- An unknown/cross-tenant reference is ignored — never creates or mutates a row (tenant isolation).
- A malformed/unverifiable payload is rejected before any logic — no partial effect.
- The sender is authenticated by a verifiable signature, not self-asserted identity.

## Future connectors

CRM / file-storage inbound follows the SAME boundary (`/integrations/inbound/connector/{connectorId}`) and the same `ProcessedInboundEvent (source='CONNECTOR', externalEventId)` ledger — stub/safe-default behavior tonight, live behavior a later slice behind the unchanged boundary (FR-022, V2).
