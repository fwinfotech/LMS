# Contract: Subscription — status, period, trial & plan change (US1, US3; FR-002…FR-007)

Conventions: [README.md](./README.md). 015 **owns** the per-organization subscription
(status, current period, trial) and the self-serve **plan change**. Status/period
transitions are **server-authoritative** (the `BillingTrialSweeper`, Article X) — this
surface reads them and changes the **plan**; it does **not** let a client set the status.

---

## GET /orgs/:orgId/billing/subscription

Permission `billing:read` (Owner, Admin, Auditor). Returns the org's subscription, or a
synthesized **no-plan-configured** view when none exists yet.

**200**
```json
{
  "planKey": "therapy_pro",
  "status": "TRIALING",
  "seats": 5,
  "seatAllowance": 7,
  "activeMembers": 4,
  "trialEndsAt": "2026-06-27T00:00:00.000Z",
  "currentPeriodStart": null,
  "currentPeriodEnd": null,
  "pastDueSince": null,
  "hasPaymentMethod": true,
  "paymentMethodHint": { "brand": "visa", "last4": "4242" }
}
```
- `seatAllowance` = base `seats` + Σ(active seat grants).
- `activeMembers` = count of `Membership(status='ACTIVE')` (the seat-floor input).
- No subscription row → `{ "planKey": null, "status": "NONE", "seats": 0,
  "seatAllowance": 0, … }` (the safe-permissive numeric default applies to limits —
  see [entitlements.md](./entitlements.md)).
- `paymentMethodHint` is **display-only** (brand + last4 the processor returns) — never
  a card number; absent when no payment method.

**Errors**: `401`, `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## PUT /orgs/:orgId/billing/subscription/plan

Permission `billing:manage` (Owner; **mutating + privileged → MFA-gated**). Changes the
org's plan self-serve (upgrade/downgrade/switch). Entitlements update accordingly at the
appropriate point in the period (resolved on read — see research B4). Idempotent: an
`Idempotency-Key` header de-dupes a retried submit.

**Request body**
```json
{ "planKey": "legal_enterprise" }
```

**200** the subscription view (same shape as GET) reflecting the new plan, plus a
**downgrade-conflict notice** when the new plan's limits are below current usage:
```json
{
  "planKey": "free",
  "status": "ACTIVE",
  "seats": 5,
  "seatAllowance": 5,
  "downgradeNotice": {
    "exceeds": ["maxConcurrentActiveMeetings", "maxSeats"],
    "policy": "clamp_forward"
  }
}
```
- A **downgrade** that the org currently exceeds is **accepted** and **clamps going
  forward** (the consuming features enforce the new value on new actions); it does **not**
  retroactively destroy existing data; the conflict is surfaced via `downgradeNotice`
  (FR-007).
- A change that reduces the seat allowance below the active-member count is **rejected**
  → **409 SEAT_FLOOR_BREACH** (see [seats.md](./seats.md)) — nothing changes.

**Audit** (FR-027): `subscription.plan_changed` with `oldValue`/`newValue`
(`{ planKey }`), `targetType: "Subscription"`, `targetId: <subscriptionId>`, actor,
correlation id — **in the same transaction**.

**Entitlement-update proof** (SC-001): after a PUT the `entitlements` GET and the four
plan-limit seams reflect the new plan's values (a test asserts the resolved seat
allowance + a numeric limit + a feature gate change).

**Errors**: `400 VALIDATION_FAILED`, `403 PERMISSION_DENIED` (incl. **Auditor/Host/
Assistant/Participant**, recorded), `403 MFA_ENROLLMENT_REQUIRED`,
`404 NOT_FOUND` (foreign org / unknown `planKey`), `409 PLAN_NOT_SELECTABLE`
(retired plan), `409 SEAT_FLOOR_BREACH`.

> The subscription **status** (trialing/active/past-due/lapsed/cancelled) is **never**
> client-settable — it transitions only via the server-authoritative sweeper or an
> applied processor webhook (Article X/XII). There is deliberately no `PUT
> .../subscription/status`.
