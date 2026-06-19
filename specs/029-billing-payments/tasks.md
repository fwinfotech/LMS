# Tasks: Billing & Payments

**Feature ID:** `029-billing-payments` · plan: `specs/029-billing-payments/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Add `apps/api/src/modules/billing` with `billing.module.ts` importing `AuthModule`
  (for `EntitlementRegistry`, `PolicyService`, `JwtAuthGuard`, `CurrentUser`); inject `CLOCK` and
  `AUDIT_RECORD` from `common/tokens`; use `getClient('primary')` from `@repo/database`.

## Phase 2 — Schema & data model
- [x] T010 [schema] [BILL] Prisma models `BillingProduct` (per-course price, `@@unique([tenantId, courseId])`),
  `BillingPlan` (`coversAllCourses`, `courseIds[]`, `interval`, `@@index([tenantId, active])`),
  `BillingSubscription` (`status`, `currentPeriodEnd`, `@@index([tenantId, subscriberId])`),
  `BillingInvoice` (`kind`, `courseId?`/`planId?`, `status` open|paid|void, `paidAt?`),
  `BillingPayment` (`status`, `idempotencyKey`, `providerRef?`, `@@unique([tenantId, idempotencyKey])`,
  `@@index([tenantId, invoiceId])`); update the test-harness TRUNCATE list.
- [x] T011 [test] [BILL] Invariant coverage that the unique `(tenantId, idempotencyKey)` constraint yields
  exactly one payment under a repeated settle (`billing.invariant.test.ts` EXACTLY-ONCE).

## Phase 3 — Domain (pure)
- [x] T020 [domain] [BILL] Domain rules expressed in `BillingService`/`BillingEntitlementService`:
  exactly-once settlement (unique-key guard), amount-integrity (payment amount must equal invoice amount,
  else `ConflictError`), subscription period math (month→30d / year→365d), and the entitlement rule
  (free if no/inactive product → allow; active unexpired covering subscription → allow; paid course
  invoice → allow; else deny). Typed errors reused from `@repo/shared-kernel`: `ForbiddenError` (403),
  `ConflictError` (409), `NotFoundError` (404). (inferred: no separate aggregate classes — this slice keeps
  the rules in the service; see Complexity Tracking.)
- [x] T021 [test] [BILL] Rules covered via the invariant suite (amount-integrity rejection with 0 payments;
  paywall deny on unpaid paid course; expired-period subscription denies).

## Phase 4 — Application (use cases)
- [x] T030 [app] [BILL] `BillingService` methods (Clock + AuditRecordPort + PolicyService injected):
  `setProduct`/`createPlan`/`listPlans` (assert admin via `PolicyService.canManageMembers`),
  `checkoutCourse` (open or reuse the learner's open course invoice — idempotent), `checkoutSubscription`
  (open a subscription invoice for a plan), `pay` (exactly-once settle: create payment under the unique
  key with a P2002 duplicate-catch returning the existing payment, flip invoice to paid once, activate the
  subscription once for one period, audit `billing.payment.settled`). `BillingEntitlementService.isEntitled`
  backs the entitlement resolver. No HTTP/SQL outside the Prisma client (Art. III).
- [x] T031 [test] [BILL] Use-case behavior in `billing.integration.test.ts`: checkout opens an invoice and
  reuses an open one, settle flips it paid and grants entitlement, a free course (no product) is always
  entitled, settling a subscription invoice activates the subscription and covers its courses
  (clock/audit injected as test doubles).

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] [BILL] Prisma reads/writes via `getClient('primary')`, all tenant-scoped; exactly-once
  enforced by the `(tenantId, idempotencyKey)` unique constraint with the P2002 catch path; audit written
  through the `AUDIT_RECORD` port on settlement. (inferred: no dedicated repository class / outbox emit /
  provider-event ledger in this slice — see Complexity Tracking.)
- [x] T041 [test] [BILL] Integration against local Postgres (`billing.integration.test.ts`): settle writes
  exactly one payment row and flips the invoice; subscription row is created `active`; tenant-scoped reads.

## Phase 6 — Presentation
- [x] T050 [api] [BILL] `BillingController` (`@Controller({ path: 'billing', version: '1' })`,
  `@UseGuards(JwtAuthGuard)`, tag `billing`): `POST /v1/billing/products`, `POST /v1/billing/plans`,
  `GET /v1/billing/plans`, `POST /v1/billing/courses/:courseId/checkout`,
  `POST /v1/billing/plans/:planId/checkout`, `POST /v1/billing/pay`; DTOs `SetProductDto`/`CreatePlanDto`/
  `PayDto` (class-validator). (inferred: OpenAPI doc + `@repo/api-client` regeneration are a documented
  follow-up — see plan Complexity Tracking.)
- [x] T051 [test] [BILL] Route behavior + typed errors exercised via the application/invariant suites
  (403 forbidden for non-admin product/plan, 409 amount-mismatch, 404 missing invoice/plan/product).

## Phase 7 — Wire & cross-module
- [x] T060 [wire] [BILL] Register `BillingModule`; at `onModuleInit` register the billing entitlement
  resolver into the 008 `EntitlementRegistry` so the 015 paywall goes live (`DefaultEntitlementAdapter`
  delegates to it) with no inverted dependency on billing; export `BillingService` and
  `BillingEntitlementService`.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 EXACTLY-ONCE: settling the same invoice twice with the same idempotency key charges once —
  first `duplicate=false`, second `duplicate=true` with the same `paymentId`, exactly one payment row
  (`billing.invariant.test.ts`), backed by `@@unique([tenantId, idempotencyKey])`.
- [x] INV-2 AMOUNT-INTEGRITY: a settlement whose amount differs from the invoice is rejected
  (`ConflictError`) and 0 payments are recorded (`billing.invariant.test.ts`).
- [x] INV-3 PAYWALL: a paid course is denied without entitlement, and an expired subscription period does
  not grant access (`billing.invariant.test.ts`).
- [x] INV-4 TENANT-ISOLATED: an active subscription in another organization never grants entitlement here
  (`billing.invariant.test.ts`).
- [x] INV-5 AUTHZ: a learner cannot create products or plans (`ForbiddenError`)
  (`billing.invariant.test.ts`).
