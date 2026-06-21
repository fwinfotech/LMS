# Contract: Error codes — Monetization Depth (040)

Conventions: [README.md](./README.md). Clients branch on the stable machine-readable `code` (never
the message), per the 001 error-code catalog (`apps/api/src/common/error-codes.ts`). Every error is
the standard `AppException` shape `{ "code": "<CODE>", "message": "<localized>", "correlationId":
"<id>" }`. This feature introduces two coupon-specific codes on its own routes and otherwise reuses
the established billing/RBAC codes.

## Added codes (this feature)

| Code | HTTP | When | Notes |
| --- | --- | --- | --- |
| `COUPON_ALREADY_REDEEMED` | **409** | The SAME coupon already redeemed by this org | The per-org `@@unique([organizationId, couponId])` guard → caught-P2002 → 409; exactly one redemption row persists; the SAME coupon CAN be redeemed by a DIFFERENT org (FR-007, SC-004) |
| `COUPON_INACTIVE` | **422** | A coupon that exists but is not currently redeemable (`isActive:false` OR before `validFrom` OR past `validUntil`) | The invalid state is rejected explicitly, never coerced (Article XII) |

## Reused existing codes

| Code | HTTP | When |
| --- | --- | --- |
| `VALIDATION_FAILED` | 400 | Any DTO/param validation failure (global `ValidationPipe`) — e.g. an empty/over-long coupon `code` |
| `PERMISSION_DENIED` | 403 | A role lacking the route permission (Host/Assistant/Participant on any 040 surface; **Auditor on the redeem write**); recorded `access.denied` (default-deny, Article VI) |
| `MFA_ENROLLMENT_REQUIRED` | 403 | The privileged redeem (`billing:manage`) by an Owner without MFA enrolled |
| `NOT_FOUND` | 404 | Foreign org / unknown coupon code — **indistinguishable** from nonexistent (tenant isolation, Article VII) |
| `INTERNAL_ERROR` | 500 | Unexpected server fault |

## 403 vs 404 vs 409 vs 422 semantics

- **403 PERMISSION_DENIED** — the actor is authenticated and in the org but lacks the permission
  (e.g. an Auditor or Participant attempting `POST …/coupons/redeem`, or any non-`billing:read` role
  on `usage`/`cogs`/`dunning`/`coupons/*`). Recorded as `access.denied`.
- **404 NOT_FOUND** — the org does not exist / belongs to another org (cross-tenant reads of
  `usage`/`cogs`/`dunning`/`redemptions` are indistinguishable from nonexistent — Article VII), or
  the coupon code is unknown.
- **409 COUPON_ALREADY_REDEEMED** — authorized + the coupon exists, but the org already redeemed it
  (an at-most-once-per-org transition; rejected explicitly, never silently coerced — Article XII).
- **422 COUPON_INACTIVE** — the coupon exists but is outside its active window; the request is
  well-formed and authorized but the target is not redeemable.

## Not surfaced on HTTP routes

The metering / COGS / dunning idempotency and exactly-once guarantees are enforced on the
server-authoritative sweeper + webhook paths (caught-P2002 no-ops, guarded transitions), not via HTTP
errors — they never reach a client as an error code. See [research.md](../research.md) R3/R5.
