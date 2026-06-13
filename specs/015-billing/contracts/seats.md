# Contract: Seats & temporary grants (US1; FR-008…FR-010)

Conventions: [README.md](./README.md). 015 owns the **seat entitlement count** and
**temporary/seasonal grants**; it relates to 001's membership (a seat backs an active
member) but does **not** own the user lifecycle. Temporary grants **expire server-side**
(the `BillingTrialSweeper`, Article X).

---

## GET /orgs/:orgId/billing/seats

Permission `billing:read` (Owner, Admin, Auditor). Returns the base seat count, the
active grants, the resolved allowance, and the active-member count.

**200**
```json
{
  "baseSeats": 5,
  "seatAllowance": 7,
  "activeMembers": 4,
  "grants": [
    { "id": "…", "type": "TEMPORARY", "status": "ACTIVE", "seats": 2,
      "startsAt": "2026-06-13T00:00:00.000Z", "expiresAt": "2026-09-13T00:00:00.000Z",
      "reason": "Summer intern cohort" }
  ]
}
```
- `seatAllowance` = `baseSeats` + Σ(ACTIVE grant seats).

**Errors**: `401`, `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## PUT /orgs/:orgId/billing/seats

Permission `billing:manage` (Owner; **mutating + privileged → MFA-gated**). Adds/removes
**base** seats self-serve (no support contact). Idempotent via `Idempotency-Key`.

**Request body**
```json
{ "seats": 8 }
```

**200** the seats view (same shape as GET) reflecting the new base count.

- A reduction whose resulting **allowance < active-member count** is **rejected** →
  **409 SEAT_FLOOR_BREACH** with a clear localized explanation (free a seat first);
  **nothing changes** — never silently de-provisioning a member (FR-010, SC-013).

**Audit** (FR-027): `seat.count_changed` with `oldValue`/`newValue` (`{ seats }`),
`targetType: "Subscription"`, `targetId: <subscriptionId>`, actor, correlation id —
**in the same transaction**.

**Errors**: `400 VALIDATION_FAILED` (seats < 1), `403 PERMISSION_DENIED` (incl.
Auditor/Host/Assistant/Participant, recorded), `403 MFA_ENROLLMENT_REQUIRED`,
`404 NOT_FOUND`, `409 SEAT_FLOOR_BREACH`.

---

## POST /orgs/:orgId/billing/seats/grants

Permission `billing:manage` (Owner; **mutating + privileged → MFA-gated**). Places a
**temporary/seasonal seat grant** valid for a bounded window (FR-009).

**Request body**
```json
{ "seats": 2, "expiresAt": "2026-09-13T00:00:00.000Z", "reason": "Summer intern cohort" }
```
- `expiresAt` must be in the future; `seats` ≥ 1.

**201** the created grant (the grant object shape from GET).

**Audit**: `seat.grant_placed` with `newValue` (`{ seats, expiresAt, type: "TEMPORARY" }`),
`targetType: "SeatGrant"`, `targetId: <grantId>`, actor, correlation id — in-tx.

**Server-driven expiry** (FR-009, SC-004): when `expiresAt` passes, the sweeper
transitions the grant `ACTIVE → EXPIRED` exactly once, withdraws the extra seats, and
audits `seat.grant_expired` with a **"system"** actor — an expired grant never lingers
as a free entitlement.

**Errors**: `400 VALIDATION_FAILED` (past `expiresAt` / seats < 1),
`403 PERMISSION_DENIED`, `403 MFA_ENROLLMENT_REQUIRED`, `404 NOT_FOUND`.

---

## DELETE /orgs/:orgId/billing/seats/grants/:grantId

Permission `billing:manage` (Owner; **mutating + privileged → MFA-gated**). Revokes an
**active** grant early. The revocation respects the seat floor (revoking seats below the
active-member count is rejected).

**200**
```json
{ "id": "…", "status": "REVOKED", "revokedAt": "2026-07-01T00:00:00.000Z" }
```

**Audit**: `seat.grant_expired` (status `REVOKED` in `newValue`) — actor = the Owner,
correlation id — in-tx. (Revocation and expiry share the audit action; the
`newValue.status` distinguishes them.)

**Errors**: `403 PERMISSION_DENIED`, `403 MFA_ENROLLMENT_REQUIRED`,
`404 NOT_FOUND` (foreign org / unknown grant / another org's grant),
`409 SEAT_GRANT_STATE_CONFLICT` (revoking an already EXPIRED/REVOKED grant),
`409 SEAT_FLOOR_BREACH` (revocation would drop below active members).
