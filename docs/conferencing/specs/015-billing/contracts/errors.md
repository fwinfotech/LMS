# Contract: Error codes — Billing & Subscriptions (015)

Conventions: [README.md](./README.md). Clients branch on the stable machine-readable
`code` (never the message), per the 001 error-code catalog
(`apps/api/src/common/error-codes.ts`). The codes below are **added** to that catalog.
Every error response is `{ "code": "<CODE>", "message": "<localized>", "correlationId":
"<id>" }` (the standard `AppException` shape).

## Added codes

| Code | HTTP | When | Notes |
|---|---|---|---|
| `WEBHOOK_VALIDATION_FAILED` | **400** | Inbound webhook signature invalid OR payload fails the Zod schema | Rejected **before** billing logic runs; nothing applied (Article XVII, FR-019) |
| `PLAN_NOT_SELECTABLE` | **409** | Plan change to a retired (`isActive:false`) plan | Existing subs keep a retired plan; it is not selectable going forward |
| `SEAT_FLOOR_BREACH` | **409** | A seat reduction / grant revocation / downgrade would drop the allowance below the active-member count | Rejected with a clear explanation (free a seat first); never silently de-provisions a member (FR-010, SC-013) |
| `INVALID_SUBSCRIPTION_STATE` | **409** | A commercial action incompatible with the current subscription status (e.g. an action requiring an active subscription on a `CANCELLED` one) | Invalid transition rejected explicitly, never coerced (Article XII) |
| `ADDON_STATE_CONFLICT` | **409** | An add-on toggle the design chooses to reject as a no-op (default behavior is an idempotent no-op) | Optional — most toggles are idempotent no-ops returning current state |
| `SEAT_GRANT_STATE_CONFLICT` | **409** | Revoking an already `EXPIRED`/`REVOKED` grant | Invalid transition (Article XII) |
| `WEBHOOK_STALE_EVENT` | **409** | An out-of-order/stale webhook (older than `lastAppliedEventAt`) | Newer state not overwritten; recorded `payment.event_rejected` (reason `stale`) (FR-020) |

## Reused existing codes

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Any DTO/param validation failure (global `ValidationPipe`) |
| `PERMISSION_DENIED` | 403 | A role lacking the route permission (Host/Assistant/Participant on any billing route; **Auditor on any write**); recorded `access.denied` |
| `MFA_ENROLLMENT_REQUIRED` | 403 | A privileged write (`billing:manage`) by an Owner/Admin without MFA enrolled |
| `NOT_FOUND` | 404 | Foreign org / unknown plan / add-on / invoice / grant / unmappable webhook — **indistinguishable** from nonexistent (tenant isolation, Article VII) |
| `INTERNAL_ERROR` | 500 | Unexpected server fault |

## 403 vs 404 vs 409 semantics (the disambiguation contract)

- **403 PERMISSION_DENIED** — the actor is authenticated and in the org but lacks the
  permission (e.g. an Auditor attempting `PUT .../subscription/plan`). Recorded as an
  `access.denied` audit event (default-deny, Article VI).
- **404 NOT_FOUND** — the org/plan/add-on/invoice/grant does not exist **or belongs to
  another org** (cross-tenant access is indistinguishable from nonexistent — Article
  VII). A cross-org billing read/write never reveals existence.
- **409 (the family above)** — the request is authorized and the target exists, but the
  **commercial transition is invalid** (seat floor, stale event, retired plan, bad
  grant state). Rejected explicitly, never silently coerced (Article XII).

## Webhook-specific (public route)

The webhook route (`POST /billing/webhooks/:processor`) does not use the org-scoped
401/403/404 path. It fails closed with **400 WEBHOOK_VALIDATION_FAILED** (bad
signature/shape), **404 NOT_FOUND** (unmappable to an org), or **409
WEBHOOK_STALE_EVENT** (out-of-order); a duplicate is a **200** idempotent ack
(`applied:false`).
