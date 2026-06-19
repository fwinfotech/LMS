# Contracts: Paid Entitlement Resolver — REST routes & internal ports

**Feature ID:** `039-entitlement-resolver-billing`

The **resolution** decision ("does this account hold a live entitlement to this course?") is an **internal
port**, not a public HTTP route — it backs the 008 `ENTITLEMENT` port consulted by enrollment (015) and
content access, so supplying the real resolver requires no change at those call sites (FR-007). The only
new HTTP routes are the **administrative seat-grant** path (P4). All routes are versioned under `/v1`,
require a valid access token (`JwtAuthGuard`), and derive the organization from the authenticated
principal. OpenAPI tag: `entitlements`.

## Assign a seat to a learner (admin)

```
POST /v1/entitlements/seats/{courseId}/assign
```

Assigns an organization seat for the course to a learner in the same organization, creating a `seat`
`Entitlement` and granting access. Idempotent on `(tenant, course, learner)` while a seat is assigned.

- **Auth:** organization admin (`PolicyService.canManageMembers`); the target learner must belong to the
  same organization.
- **Headers:** `Idempotency-Key` (required) — a retried assign returns the existing seat grant without a
  second grant or a second `EntitlementGranted` event.
- **Request body:**

  ```json
  { "learnerId": "<accountId>" }
  ```

- **Success:** `201 Created` with the seat grant and the entitlement it created:

  ```json
  {
    "seatGrantId": "<uuid>",
    "courseId": "<uuid>",
    "learnerId": "<accountId>",
    "entitlementId": "<uuid>",
    "state": "assigned"
  }
  ```

- **Errors:**
  - `403 Forbidden` — caller is not an org admin (`FORBIDDEN`), or the learner is not in the org.
  - `404 Not Found` — the course (or its paid product) does not exist in this org.
  - `409 Conflict` — no seats available for the course/plan (`NO_SEATS_AVAILABLE`). *(Seat-block capacity
    comes from 029; until that exists the admin path treats assignment as unbounded — see Deferred. (inferred))*
  - `422 Unprocessable Entity` — validation (missing/invalid `learnerId`).
  - `401 Unauthorized` — missing/invalid token.

## Revoke a seat (admin)

```
DELETE /v1/entitlements/seats/{seatGrantId}
```

Releases the seat and revokes its `seat` entitlement. If no other live source covers the course, the
learner's enrollment is set `access_suspended` (FR-013).

- **Auth:** organization admin.
- **Success:** `204 No Content`.
- **Errors:**
  - `403 Forbidden` — not an org admin.
  - `404 Not Found` — no such seat grant in this org (`SeatGrantNotFoundError`).
  - `401 Unauthorized` — missing/invalid token.
  - *Naturally idempotent — revoking an already-released seat is a `204` no-op (no duplicate
    `EntitlementRevoked`). (inferred)*

## Internal resolution decision (not an HTTP route)

`EntitlementResolverService.isAllowed(tenantId, accountId, courseId): Promise<boolean>` is the single
decision point. It returns `true` when the course is free (no active `BillingProduct`) or any live
`Entitlement` covers it, and `false` otherwise. It implements 008's `EntitlementPort` and is registered into
the 008 `EntitlementRegistry` (replacing 029's interim `BillingEntitlementService`), so:

- `EnrollmentsService.enroll` consults it unchanged via the rebound `ENTITLEMENT` token; a `false` answer
  surfaces as `403` with the distinct code `ENTITLEMENT_REQUIRED` (re-coded from `EntitlementDeniedError`,
  distinguishable from not-enrolled `404`/`CourseNotEnrollableError` and not-authorized `403 FORBIDDEN`).
- Content access (012/016 gates) consults the same answer.

No public "check entitlement" route is exposed (it would duplicate the in-process decision and risk drift).

## Internal ports & signals (non-HTTP)

- **`EntitlementGrantService`** — owns the lifecycle, called by 029 and the sweep:
  - `grantFromPurchase(tenantId, accountId, courseId, invoiceId)` — invoked from `BillingService.pay` on
    first settle of a course invoice (FR-004).
  - `grantFromSubscription(tenantId, accountId, planId, subscriptionId)` — invoked on subscription
    activation; fans out to the plan's covered courses (FR-002).
  - `revokeForRefundedResources(tenantId, refund: RefundReport)` — consumes 029's refund line items; a
    partial refund revokes only the refunded resource's entitlements, a full refund revokes all of the
    purchase's (FR-015).
  - `revokeExpiredSubscriptions(now)` — the periodic sweep; revokes subscription entitlements past
    `currentPeriodEnd + graceWindow` (FR-014).
  - `assignSeat(actor, courseId, learnerId)` / `revokeSeat(actor, seatGrantId)` — the seat routes above.
  - Each grant/revoke is idempotent and emits exactly one `EntitlementGranted`/`EntitlementRevoked`.
- **`RefundReportPort`** (029 → this) — exposes a settled refund's line items
  (`{ purchaseRef, refundedCourseIds, full: boolean }`). *(029 has not yet built refunds; this port is the
  seam where 029's refund slice plugs in. (inferred))*
- **`EnrollmentAccessPort`** (this → 015) — `suspend(tenantId, accountId, courseId)` /
  `restore(tenantId, accountId, courseId)`; flips `enrollment.status` between `access_suspended` and
  `active` (FR-013). Implemented by an adapter in this module, consumed via the 015 boundary.
- **Config:** `ENTITLEMENT_GRACE_WINDOW_HOURS` — optional non-negative integer env (validated in
  `env.schema.ts`), default `0` (immediate close at period end, fail-closed, FR-014).
- **Events:** `EntitlementGranted` `{ accountId, courseId, sourceKind }` and `EntitlementRevoked`
  `{ accountId, courseId, sourceKind, reason }`, appended to the 003 outbox in the grant/revoke tx,
  single-owner, exactly-once per transition (FR-009, SC-005). No PII in either payload.
- **Audit:** grant, revoke, seat-assign, seat-revoke each write an append-only hash-chained `AuditRecord`
  via `AuditRecordPort` (`entitlement.granted` / `entitlement.revoked` / `entitlement.seat.assigned` /
  `entitlement.seat.revoked`) attributable to the cause or acting principal (FR-012).

## Contract / client

OpenAPI 3.1 documents the two seat routes (the resolution decision is internal). `@repo/api-client` is
regenerated for the seat routes and for the re-coded enroll error (`ENTITLEMENT_REQUIRED` on the existing
`/v1/enrollments` route — no new route there).

## Deferred (not in this release)

Per the spec's scope notes and 029's ownership, not built here: the B2B seat-**block purchase** flow and
seat-capacity accounting (029); the producer side of `RefundReportPort` (029's refund slice); a public
entitlement-inspection/admin-list route; a learner-facing "access ended" notification consuming
`EntitlementRevoked`. (inferred)
