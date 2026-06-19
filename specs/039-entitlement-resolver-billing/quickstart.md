# Quickstart: Paid Entitlement Resolver

**Feature ID:** `039-entitlement-resolver-billing`

Demonstrates the slice end-to-end: a payment grants a live entitlement (exactly once) and the resolver
flips to allow; a refund revokes it and suspends the enrollment; a second source keeps access open while
any one is live; a seat is assigned and revoked; and free courses / cross-tenant access are never
constrained.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory).
- A published course (011/012) priced via 029 (`POST /v1/billing/products`), an org admin, and a learner.
- This module registered as the `ENTITLEMENT` provider (replaces 029's interim `BillingEntitlementService`).

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- entitlement
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/entitlement/entitlement.integration.test.ts`) and the invariant
suite (`entitlement.invariant.test.ts`, included in `pnpm test:invariants:gate`) run against
`TEST_DATABASE_URL` and are skipped when no test DB is configured.

## Demo over HTTP
Authenticate as the learner (and separately as the org admin) via `/v1/auth/login`; set `Authorization` as
usual. Price a course first as admin: `POST /v1/billing/products { courseId, priceCents }`.

1. Before payment — the resolver denies the paid course:
   ```
   POST /v1/enrollments { "courseId": "<paidCourseId>" }
   → 403 { "code": "ENTITLEMENT_REQUIRED" }   # distinct from not-enrolled (404) and not-authorized (FORBIDDEN)
   ```
2. Open and settle a course invoice (029) — the entitlement is granted and access opens:
   ```
   POST /v1/billing/courses/<paidCourseId>/checkout   → 201 { invoiceId }
   POST /v1/billing/pay { invoiceId, idempotencyKey: "k1", amountCents }   → 200 { invoiceStatus: "paid" }
   POST /v1/enrollments { "courseId": "<paidCourseId>" }   → 201   # EntitlementGranted emitted once
   ```
3. Re-send the settle signal (simulates a retried provider webhook) — idempotent:
   ```
   POST /v1/billing/pay { invoiceId, idempotencyKey: "k1", amountCents }
   → 200 { duplicate: true }   # still one Entitlement row, no second EntitlementGranted event
   ```
4. Add a second covering source (a subscription whose plan covers the course) and prove multi-source:
   settle a subscription invoice → a second live entitlement; revoke the purchase entitlement (refund the
   course invoice) → access **stays open** because the subscription source is still live (FR-006).
5. Refund the remaining covering source → the last entitlement is revoked and the enrollment is suspended:
   ```
   # 029 reports the refund line items → revokeForRefundedResources
   GET /v1/enrollments/mine
   → the course no longer appears as active; the enrollment is access_suspended (record preserved)
   POST /v1/enrollments { "courseId": "<paidCourseId>" }   → 403 ENTITLEMENT_REQUIRED
   ```
   Re-grant any covering source → the enrollment auto-restores to `active`; learner progress is retained.

## Seat-grant path (P4)
As the org admin:
```
POST /v1/entitlements/seats/<courseId>/assign
     Idempotency-Key: seat-1
     { "learnerId": "<accountId>" }
→ 201 { seatGrantId, entitlementId, state: "assigned" }   # learner gains a live `seat` entitlement
```
Re-send with the same `Idempotency-Key` → same seat grant, no duplicate entitlement. Then revoke:
```
DELETE /v1/entitlements/seats/<seatGrantId>   → 204   # EntitlementRevoked; enrollment suspended if no other source
```

## Negative & isolation paths
- **Free course** — no active `BillingProduct`: enroll/open proceeds with no entitlement consulted
  (`200`/`201`); the resolver never constrains it (FR-003, SC-006).
- **Revoked source never grants** — after a refund/expiry/seat-revoke, the resolver answers `false` for
  that source 100% of the time (SC-003).
- **Grace window** — set `ENTITLEMENT_GRACE_WINDOW_HOURS=0` (default): a subscription entitlement is revoked
  the instant its period ends; set a non-zero value and prove access holds until the window elapses (FR-014).
- **Cross-tenant** — a paid entitlement (or seat) in org B is never read or granted to an org-A principal;
  a resolve under a different organization returns `false` (FR-010, SC-007).
- **Seat revoke idempotency** — `DELETE` on an already-released seat is a `204` no-op (no duplicate event).

## Cross-module check
After step 2, content access (012/016 gates) and enrollment (015) both defer to the same resolver via the
008 `ENTITLEMENT` port — no call-site change. The interim default-allow/derived check grants zero paid
resources once this resolver is registered (SC-008). Each grant/revoke appends exactly one outbox event and
one hash-chained `AuditRecord`.
