# Contract: Coupons — catalog / redemptions / redeem (CouponsController; FR-007)

Conventions: [README.md](./README.md). The coupon surface under `/orgs/:orgId/billing/coupons`. The
two GETs are read-gated (`billing:read`, Owner/Admin/Auditor); the redeem is write-gated
(`billing:manage`, Owner — mutating + privileged + MFA-gated). Redemptions are **append-only** — there
is NO mutate/delete route. The redeem is idempotent-as-409 per `(org, coupon)`.

---

## GET /orgs/:orgId/billing/coupons/catalog

Permission `billing:read`. The ACTIVE platform coupon catalog (the same for every org; only coupons
that are `isActive` AND inside `[validFrom, validUntil]`), ordered by code.

**200**
```json
{
  "items": [
    { "code": "WELCOME10", "description": "billing.coupon.welcome10.desc",
      "discountType": "PERCENT", "discountValue": 10, "currency": null },
    { "code": "SAVE500INR", "description": "billing.coupon.save500inr.desc",
      "discountType": "FIXED", "discountValue": 50000, "currency": "INR" }
  ]
}
```
- `discountType` ∈ `{ PERCENT, FIXED }`. For `PERCENT`, `discountValue` is the integer percent off
  the subtotal (`currency` is `null` — applies in any currency). For `FIXED`, `discountValue` is the
  minor-unit amount off and `currency` binds it (a FIXED coupon in a different currency does not
  apply — FX is OUT).
- `description` is an i18n key (localized in the SPA; en + hi).

**Errors**: `401`, `403 PERMISSION_DENIED`.

---

## GET /orgs/:orgId/billing/coupons/redemptions

Permission `billing:read`. This org's coupon redemptions (newest first), read through the tenant
client → a foreign org's redemption is invisible.

**200**
```json
{
  "items": [
    { "id": "…", "code": "WELCOME10", "redeemedAt": "2026-06-21T00:00:00.000Z" }
  ]
}
```

**Errors**: `401`, `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## POST /orgs/:orgId/billing/coupons/redeem

Permission `billing:manage` (Owner; MFA-gated). Redeems a coupon for the org. Idempotent per
`(org, coupon)`: a double-redeem of the same coupon by the same org → **409**.

**Request body** (`RedeemCouponDto`)
```json
{ "code": "WELCOME10" }
```
- `code`: string, 1..64 chars (`@IsString @MinLength(1) @MaxLength(64)`). The service trims +
  upper-cases it before lookup.

**201**
```json
{ "id": "…", "code": "WELCOME10", "redeemedAt": "2026-06-21T00:00:00.000Z" }
```
- Writes one append-only `CouponRedemption`, increments the advisory `Coupon.redeemedCount`, and
  emits `coupon.redeemed` (ACCOUNT) in the SAME transaction.

**Errors**
- `400 VALIDATION_FAILED` — empty/over-long code.
- `401`.
- `403 PERMISSION_DENIED` — not `billing:manage` (incl. an Auditor — read-only). `403
  MFA_ENROLLMENT_REQUIRED` — a privileged write without MFA.
- `404 NOT_FOUND` — unknown coupon code (or foreign org).
- `409 COUPON_ALREADY_REDEEMED` — the SAME coupon already redeemed by this org (the per-org
  `@@unique([organizationId, couponId])` guard → caught-P2002 → 409; SC-004). Exactly one redemption
  row persists. The SAME coupon CAN be redeemed by a DIFFERENT org.
- `422 COUPON_INACTIVE` — the coupon is inactive / before `validFrom` / past `validUntil`.

> A redeemed-and-active coupon is applied at the next invoice issuance: the issuer's
> `CouponDiscountResolver` prices a pre-tax discount line on the invoice subtotal (per-currency;
> clamped to the subtotal; pro-rated across lines so the 024 split reconciles). The discounted invoice
> still reconciles `subtotal − discount + tax = total` — see [015 invoices.md](../../015-billing/contracts/invoices.md)
> + [data-model.md](../data-model.md) §8.
