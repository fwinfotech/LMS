# Quickstart: Coupons & B2B Seat Licensing

**Feature ID:** `041-coupons-seat-licensing`

Demonstrates the slice end-to-end: discount a checkout (including clamp-to-free), prove no-stacking and
cap refusals, buy and assign/revoke/reassign a seat pool, and run a free trial that lapses to no-access —
all org-scoped and member-gated.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory), with the trial
  lapse sweep available via the `scheduler`-mode worker (`WORKER_MODE=scheduler`).
- Feature 029 (billing) seeded: a paid `BillingProduct` for a course (e.g. `priceCents: 200000` INR).
- Feature 015 (enrollments) + 008 (auth) live: an org-admin principal and at least two **member** learners
  (active `Account`s in the same tenant) plus one learner in a **different** tenant (for isolation checks).

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- coupons-seats
# or run the whole gate (typecheck + lint + build + unit + integration + invariants)
pnpm gate
```
The integration suite (`apps/api/src/modules/coupons-seats/coupons-seats.integration.test.ts`) and the
invariant suite (`coupons-seats.invariant.test.ts`, in `test:invariants:gate`) run against
`TEST_DATABASE_URL` and are skipped when no test DB is configured. The `Clock` is injected so trial
expiry is deterministic.

## Demo over HTTP
Authenticate (`/v1/auth/login`); set `Authorization` as usual. Admin-gated calls use the org-admin token;
apply/trial calls use a learner token. Non-idempotent POSTs send an `Idempotency-Key`.

### Coupons (P2)
1. Create a 15% coupon (admin):
   ```
   POST /v1/coupons  { "code": "SAVE15", "kind": "percent", "percentBps": 1500, "scope": "any" }
   → 201 { "id": "...", "code": "SAVE15", ... }
   ```
2. Create an over-price fixed coupon that will clamp to free:
   ```
   POST /v1/coupons  { "code": "FREE", "kind": "fixed", "amountCents": 9999999, "scope": "course",
                       "courseId": "<courseId>", "maxRedemptions": 1, "maxPerLearner": 1 }
   → 201
   ```
3. Open a checkout (029) and apply the percentage code:
   ```
   POST /v1/billing/courses/{courseId}/checkout            → 200 open invoice (amountCents 200000)
   POST /v1/billing/courses/{courseId}/checkout/coupon  { "code": "SAVE15" }
   → 200 { "discountCents": 30000, "amountDueCents": 170000 }
   ```
4. Replace it with the FREE code (no stacking — the prior code is replaced, FR-005):
   ```
   POST /v1/billing/courses/{courseId}/checkout/coupon  { "code": "FREE" }
   → 200 { "discountCents": 200000, "amountDueCents": 0 }   # clamped to zero, never negative (FR-004)
   ```
5. Settle (029's existing exactly-once path) — one redemption recorded, entitlement granted at amount 0:
   ```
   POST /v1/billing/pay  { "invoiceId": "...", "idempotencyKey": "buy-1", "amountCents": 0 }
   → 200 { "paymentId": "...", "duplicate": false, "invoiceStatus": "paid" }
   ```

### Seat pool (P1, MVP)
6. Buy a pool of 2 seats (admin):
   ```
   POST /v1/seats/pools  { "courseId": "<courseId>", "totalSeats": 2 }
   → 201 { "id": "<poolId>", "totalSeats": 2, "assignedSeats": 0, "availableSeats": 2 }
   ```
7. Assign a seat to member learner A — gains entitlement + an active enrollment:
   ```
   POST /v1/seats/pools/{poolId}/assignments  { "learnerId": "<A>" }
   → 201 { "status": "assigned", "availableSeats": 1 }
   ```
   Re-send the same assignment (idempotent, FR-008/SC-003) → still `availableSeats: 1`, no extra seat.
8. Revoke A's seat — access withdrawn, **progress retained**, seat freed (FR-010):
   ```
   DELETE /v1/seats/pools/{poolId}/assignments/<A>
   → 200 { "status": "revoked", "availableSeats": 2 }
   ```
9. Reassign the freed seat to learner B immediately (no cooldown), then assign A again to confirm A
   resumes from retained `LessonCompletion` progress.

### Free trial (P3)
10. Start a trial of the paid course (learner-self), gaining temporary access:
    ```
    POST /v1/trials  { "courseId": "<courseId>" }
    → 201 { "status": "active", "startsAt": "...", "expiresAt": "..." }
    ```
11. Advance the injected `Clock` past `expiresAt` (in tests) — the entitlement check now returns refused
    **immediately** (computed-on-read), with **no charge** (FR-012); the scheduler sweep flips the row to
    `lapsed` and emits `TrialLapsed`.

## Negative paths
- Apply `FREE` a second time (cap reached) → `409 coupon_redemption_exhausted` /
  `coupon_per_learner_cap_reached`; amount due unchanged (SC-005).
- Apply an expired or out-of-scope code → `409 coupon_expired` / `coupon_out_of_scope`.
- Assign from an exhausted pool → `409 pool_exhausted` (SC-002).
- Assign to a **non-member** (an account not in this org) → `409 learner_not_member` (FR-018); no seat
  consumed, no member created.
- Start a second trial of the same offering → `409 trial_already_used` (SC-007).
- A non-admin creating a coupon / buying or assigning a seat / starting a trial for another learner →
  `403 Forbidden` (SC-008).

## Tenant isolation (SC-006)
- A learner in a **different** tenant who applies `SAVE15` → `422 coupon_not_found` (the code does not
  exist in their org); a pool/assignment/trial in one org is never read, applied, or modified from
  another. The `coupons-seats.invariant.test.ts` asserts 0 cross-tenant reads/writes.

## Cross-module check
After step 7, 015's paywall (the 008 `EntitlementRegistry` chain) grants the assigned learner access to
the course's paid content via the registered `SeatTrialEntitlementService` resolver — alongside the
billing resolver — so access is consistent however it was obtained (full price, discount, seat, or trial).
After step 8 the same check returns refused.
