# Quickstart: Billing & Payments

**Feature ID:** `029-billing-payments`

Demonstrates the billing slice end-to-end: price a course, check out, settle exactly-once, gate access,
and activate a subscription.

## Run the tests (the authoritative demo)

```bash
# from repo root — needs a local Postgres test DB (see memory: local-postgres-db-tests.md)
pnpm --filter @repo/api test billing            # integration: checkout → settle → entitlement
pnpm test:invariants:gate                        # includes billing.invariant.test.ts (5 invariants)
```

`billing.integration.test.ts` and `billing.invariant.test.ts` skip themselves if no test DB is present
(`describe.skipIf(!hasTestDb)`).

## What the slice proves (mirrors the suites)

1. **Price a course (admin).** `setProduct(admin, { courseId, priceCents: 4999 })` — only an administrator
   may; a learner gets `ForbiddenError`.
2. **Paywall is live.** Before payment, `isEntitled(tenant, learner, courseId) === false` (paid + unpaid →
   denied). A course with no product is always entitled (free).
3. **Checkout is idempotent.** `checkoutCourse(buyer, courseId)` opens an invoice (`status='open'`); calling
   it again returns the same open invoice.
4. **Settle exactly-once.** `pay({ tenantId, invoiceId, idempotencyKey: 'k1', amountCents: 4999 })` →
   `{ duplicate: false, invoiceStatus: 'paid' }`; the invoice flips to paid and `isEntitled(...) === true`.
   Calling `pay` again with the same `idempotencyKey` → `{ duplicate: true }`, the same `paymentId`, and
   still exactly one payment row (no double-charge).
5. **Amount-integrity.** `pay(... amountCents: 1 ...)` against a 2500-cent invoice throws `ConflictError`
   and records 0 payments.
6. **Subscriptions.** Create a plan (`createPlan(admin, { name: 'Pro', priceCents: 9900,
   coversAllCourses: true })`), `checkoutSubscription(buyer, plan.id)`, then `pay(...)` → the subscription
   is created `active` for one period and `isEntitled(...)` is true for any covered course while unexpired.
7. **Tenant isolation.** An `active` subscription created under another organization never grants
   entitlement in this one.

## Routes (manual exercise)

```
POST /v1/billing/products                       # admin: set a course price
POST /v1/billing/plans                          # admin: create a subscription plan
GET  /v1/billing/plans                          # list active plans
POST /v1/billing/courses/:courseId/checkout     # open/reuse a course invoice
POST /v1/billing/plans/:planId/checkout         # open a subscription invoice
POST /v1/billing/pay                            # settle (idempotencyKey, amountCents, providerRef?)
```

All routes require a JWT (`JwtAuthGuard`). The web checkout + billing-management UI is feature 030.
