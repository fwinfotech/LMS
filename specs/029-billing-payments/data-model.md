# Data Model: Billing & Payments

**Feature ID:** `029-billing-payments`
Source: `apps/api/src/modules/billing/billing.module.ts` · `packages/database/prisma/schema.prisma`
(models `BillingProduct`, `BillingPlan`, `BillingSubscription`, `BillingInvoice`, `BillingPayment`).

## Aggregates & entities

- **BillingProduct** — the per-course paid offering. One per `(tenantId, courseId)`. Absent or `active=false`
  → the course is free (open access).
- **BillingPlan** — a recurring subscription offering for an organization. `coversAllCourses` or an explicit
  `courseIds[]`; `interval` is `month` or `year`.
- **BillingSubscription** — an account's subscription to a plan. Entitlement is live while `status='active'`
  and `currentPeriodEnd > now`.
- **BillingInvoice** — the bill for a purchase (`kind='course'` or `kind='subscription'`). Becomes `paid`
  only via a settled payment; a paid `course` invoice grants entitlement to that course.
- **BillingPayment** — a money movement against an invoice. Exactly-once on `(tenantId, idempotencyKey)`.

## Value objects / enumerations

- **Currency:** string, default `INR` (007 supplies locale-correct presentation). Amounts are integer
  `*_cents` — no floats.
- **Invoice.status:** `open` | `paid` | `void`.
- **Invoice.kind:** `course` | `subscription`.
- **Payment.status:** `succeeded` | `failed` (only `succeeded` is created on the settlement path).
- **Plan.interval:** `month` | `year` (→ 30-day / 365-day period on activation).
- **Subscription.status:** `active` | `canceled` | `past_due` (only `active` is produced in this build;
  `canceled`/`past_due` are modeled for cancel/dunning follow-ups).
- **buying-intent key (`idempotencyKey`):** the caller-supplied key that makes a settlement exactly-once;
  doubles as the provider/webhook idempotency key.

## Invariants (enforced)

- **INV-1 EXACTLY-ONCE:** at most one payment per `(tenantId, idempotencyKey)` — unique constraint; a
  retried settle returns the existing payment flagged `duplicate=true`, never re-charging.
- **INV-2 AMOUNT-INTEGRITY:** a payment's amount must equal its invoice amount, else `ConflictError` and
  no payment is recorded.
- **INV-3 ENTITLEMENT-CONSISTENCY:** entitlement is derived live from invoice/subscription state, so it is
  always consistent with payment state (no second source to drift): free product → allow; active unexpired
  covering subscription → allow; paid course invoice → allow; else deny.
- **INV-4 SINGLE-PAID-FLIP:** an invoice flips to `paid` (and a subscription activates) at most once — the
  flip is guarded by `status !== 'paid'`, so a duplicate settle is a no-op on invoice/subscription state.
- **INV-5 TENANT-ISOLATION:** every read/write is filtered by `tenantId`; a subscription/invoice in another
  organization never grants entitlement here.
- **PRODUCT-SINGULAR:** at most one product per `(tenantId, courseId)` — unique constraint; `setProduct`
  upserts.

## Domain events

- **Audit:** `billing.payment.settled` (append-only via the `AUDIT_RECORD` port) on the first settlement of
  an invoice — `resource: 'invoice'`, metadata `{ amountCents, kind }`.
- (inferred) Outbox business events (e.g. payment-succeeded, subscription-activated, entitlement-changed)
  are a documented follow-up; billing does not call notifications/enrollment/progress directly.

## Prisma models (as built)

```prisma
model BillingProduct {
  id, tenantId, courseId, priceCents, currency=INR, active=true, createdAt
  @@unique([tenantId, courseId])               // PRODUCT-SINGULAR
  @@map("billing_product")
}
model BillingPlan {
  id, tenantId, name, priceCents, currency=INR, interval=month,
  coversAllCourses=false, courseIds[]=[], active=true, createdAt
  subscriptions BillingSubscription[]
  @@index([tenantId, active])
  @@map("billing_plan")
}
model BillingSubscription {
  id, tenantId, subscriberId, planId, status=active, currentPeriodEnd, createdAt
  plan BillingPlan @relation(...)
  @@index([tenantId, subscriberId])
  @@map("billing_subscription")
}
model BillingInvoice {
  id, tenantId, subscriberId, kind, courseId?, planId?,
  amountCents, currency=INR, status=open, createdAt, paidAt?
  payments BillingPayment[]
  @@index([tenantId, subscriberId])
  @@map("billing_invoice")
}
model BillingPayment {
  id, tenantId, invoiceId, amountCents, currency=INR, status,
  idempotencyKey, providerRef?, createdAt
  invoice BillingInvoice @relation(...)
  @@unique([tenantId, idempotencyKey])         // INV-1 EXACTLY-ONCE
  @@index([tenantId, invoiceId])
  @@map("billing_payment")
}
```

## Indexes & constraints

- `billing_product` — `@@unique([tenantId, courseId])` (one price per course).
- `billing_payment` — `@@unique([tenantId, idempotencyKey])` (exactly-once money), `@@index([tenantId, invoiceId])`.
- `billing_plan` — `@@index([tenantId, active])`; `billing_subscription`/`billing_invoice` —
  `@@index([tenantId, subscriberId])`.
- No soft-delete columns on billing models in this build (the prompt's soft-delete default is a follow-up);
  products deactivate via `active=false`, invoices via `void`.
