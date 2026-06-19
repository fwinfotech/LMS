# Contracts: Billing & Payments — REST routes

**Feature ID:** `029-billing-payments`
Base: `/v1/billing` · Auth: `JwtAuthGuard` on all routes · Tag: `billing`
Source: `apps/api/src/modules/billing/billing.module.ts` (`BillingController`).

> (inferred) These routes are implemented and exercised by the integration/invariant suites; publishing
> them in the OpenAPI 3.1 doc + regenerating `@repo/api-client` is a documented follow-up.

## Admin — catalog

### `POST /v1/billing/products`
Set (upsert) a course price. **Admin only.**
- Body `SetProductDto`: `courseId` (uuid), `priceCents` (int ≥ 0), `currency?` (string, default `INR`).
- 200 → the `BillingProduct` (reactivated/updated on upsert).
- **403 ForbiddenError** — caller is not an administrator (`canManageMembers` fails).
- 422 — DTO validation failure (bad uuid / negative price).

### `POST /v1/billing/plans`
Create a subscription plan. **Admin only.**
- Body `CreatePlanDto`: `name` (string, min 1), `priceCents` (int ≥ 0), `interval?` (`month`|`year`),
  `coversAllCourses?` (bool), `courseIds?` (string[]).
- 200 → the created `BillingPlan`.
- **403 ForbiddenError** — caller is not an administrator.
- 422 — DTO validation failure.

### `GET /v1/billing/plans`
List active plans for the caller's organization.
- 200 → `BillingPlan[]` (tenant-scoped, `active=true`).

## Checkout (learner or admin)

### `POST /v1/billing/courses/:courseId/checkout`
Open (or reuse) an open course invoice for the caller. Idempotent: at most one open invoice per
`(buyer, course)`.
- 200 → the open `BillingInvoice` (`kind='course'`, `status='open'`).
- **404 NotFoundError** — no active paid product exists for the course.

### `POST /v1/billing/plans/:planId/checkout`
Open a subscription invoice for a plan.
- 200 → the open `BillingInvoice` (`kind='subscription'`, `status='open'`).
- **404 NotFoundError** — plan not found / not active in this organization.

## Settlement (exactly-once)

### `POST /v1/billing/pay`
Settle an invoice. Manual/admin settlement path; the provider-webhook path (028) calls
`BillingService.pay` directly. Exactly-once on `(tenant, idempotencyKey)`.
- Body `PayDto`: `invoiceId` (uuid), `idempotencyKey` (string, min 1), `amountCents` (int ≥ 0),
  `providerRef?` (string).
- 200 → `{ paymentId, duplicate, invoiceStatus }`. On first settle: `duplicate=false`,
  `invoiceStatus='paid'`, the invoice flips to paid and any subscription invoice activates a subscription
  for one period. On retry with the same key: `duplicate=true`, the existing `paymentId`, no re-charge.
- **409 ConflictError** — `amountCents` does not match the invoice amount (amount-integrity; no payment
  recorded).
- **404 NotFoundError** — invoice not found in the caller's organization.
- 422 — DTO validation failure.

## Typed-error summary

| Status | Error | Where |
|---|---|---|
| 403 | `ForbiddenError` — admin required | `POST /products`, `POST /plans` (non-admin) |
| 404 | `NotFoundError` — missing product/plan/invoice | checkout + pay |
| 409 | `ConflictError` — amount mismatch | `POST /pay` |
| 422 | validation | all POSTs (class-validator `ValidationPipe`) |

## Cross-module contract (no inverted dependency)

Billing registers an entitlement resolver into the 008 `EntitlementRegistry` at module init:
`(tenantId, accountId, courseId) => Promise<boolean>`. Feature 015's paywall calls
`EntitlementRegistry.isAllowed(...)`, which delegates to billing once registered (default-allow until then).
This is the contract that turns the 015 paywall live without auth/enrollments depending on billing.
