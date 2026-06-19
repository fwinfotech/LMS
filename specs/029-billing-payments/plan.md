# Implementation Plan: Billing & Payments

**Feature ID:** `029-billing-payments`
**Inputs:** `speckit-prompts/029-billing-payments/plan.md` · spec: `specs/029-billing-payments/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 for checkout/billing UI in
  `apps/web` (delivered by feature 030).
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`, class-validator
  + `ValidationPipe` (whitelist/forbidNonWhitelisted); `@repo/shared-kernel` (`Clock`, `AuditRecordPort`,
  typed errors `ConflictError`/`ForbiddenError`/`NotFoundError`); the 008 `EntitlementRegistry` +
  `PolicyService` (resource-scoped authz); the 028 inbound webhook channel for provider reports.
  (inferred: no live payment-provider SDK adapter and no Redis/BullMQ queue are wired for billing in the
  current build — exactly-once rides a DB unique constraint, not Idempotency-Key dedup in Redis.)
- **Storage:** PostgreSQL — Prisma models `BillingProduct`, `BillingPlan`, `BillingSubscription`,
  `BillingInvoice`, `BillingPayment` (all `tenant_id`); unique `BillingPayment(tenantId, idempotencyKey)`
  makes a settlement exactly-once; unique `BillingProduct(tenantId, courseId)` makes a course price
  singular. No raw SQL — the entitlement access-check is expressed via Prisma reads. (inferred: no separate
  `Entitlement`/`Refund`/`ProviderEvent` tables — entitlement is derived live from invoice/subscription
  state; refund/provider-event ledgers are deferred.)
- **Testing:** Vitest — integration (`billing.integration.test.ts`: checkout opens an invoice, settle
  flips it paid + grants entitlement, subscription activation, free-course allow) and invariant
  (`billing.invariant.test.ts`, in `test:invariants:gate`: exactly-once settlement, amount-integrity,
  paywall deny + expired subscription, tenant isolation, admin-only authz). Clock injected for determinism.
- **Target Platform:** api (billing module + entitlement-resolver registration into 008). Web checkout/
  billing-management UI is feature 030; no worker mode wired for billing in this build.
- **Project Type:** SpecKit "Web application" structure — backend `apps/api` (+ frontend `apps/web` via
  030); 4-app monorepo extension; this feature touches only `apps/api`.
- **Performance Goals:** p95 < 400ms to open a checkout/settle a payment; p95 < 300ms for the entitlement
  access-check that gates paid content; entitlement reflects a settlement immediately on commit.
- **Constraints:** tenant isolation (IV) — every product/plan/subscription/invoice/payment query filtered
  by `tenantId`; resource-scoped authz (V) — product/plan creation gated to admins via
  `PolicyService.canManageMembers`, self-checkout for learners; no raw payment secrets stored/logged (V) —
  only an optional `providerRef`; exactly-once via the `(tenantId, idempotencyKey)` unique constraint (II);
  amount-integrity check before any charge; typed errors (X) — 403 forbidden, 409 amount-mismatch
  (`ConflictError`), 404 missing invoice/plan/product; `/v1` (X); INR default (XV); append-only audit on
  settlement (II/IX). Zod-at-boundary (XVIII) applies to any inbound provider payload via 028.
- **Scale/Scope:** thousands of subscriptions and tens of thousands of payments per organization over time;
  high-read entitlement access-checks gating paid-content reads platform-wide.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Domain-owned exactly-once money (II), use-case logic in a
  service free of HTTP/SQL beyond the Prisma client (III/XII), explicit tenant context on every query
  (IV), resource-scoped authz with admin vs self-checkout (V), no raw payment secrets (V), `/v1` + typed
  errors (X), entitlement resolver consumed by 015 via the registry (X/XII), audit on settlement (II/IX).
- [x] Gate 2 (post-design): re-checked. Exactly-once and entitlement-consistency proven by
  `billing.invariant.test.ts` in `test:invariants:gate`; tenant-filtered reads throughout; amount-integrity
  enforced; admin-only product/plan creation; provider reference retained but never card data.
  Deviations from the prompt's fuller scope (outbox billing events, Redis Idempotency-Key dedup, dedicated
  provider-event ledger + reconciliation/dunning jobs, refunds, OpenAPI doc) are recorded below — the
  shipped slice keeps the headline correctness property (exactly-once money + paywall) without them.

## Design notes

- **data-model.md:** `BillingProduct` (per-course price, unique `(tenantId, courseId)`), `BillingPlan`
  (subscription offering, `coversAllCourses`/`courseIds`), `BillingSubscription` (status + period end),
  `BillingInvoice` (kind course|subscription, open|paid|void), `BillingPayment` (succeeded|failed, unique
  `(tenantId, idempotencyKey)`, optional `providerRef`). Invariants: a settlement applies at most once;
  entitlement is consistent with invoice/subscription state; amount on a payment equals the invoice amount.
- **contracts/:** REST routes under `/v1/billing` — `POST /products`, `POST /plans`, `GET /plans`,
  `POST /courses/:courseId/checkout`, `POST /plans/:planId/checkout`, `POST /pay`. Typed errors: 403
  forbidden (non-admin product/plan), 409 amount-mismatch, 404 missing invoice/plan/product. (inferred:
  the OpenAPI doc + `@repo/api-client` regeneration for billing are a documented follow-up.)
- **application:** `BillingService` (`Clock` + `AuditRecordPort` + `PolicyService` injected): `setProduct`,
  `createPlan`, `listPlans` (admin), `checkoutCourse`/`checkoutSubscription` (open/reuse an invoice),
  `pay` (exactly-once settlement: create payment guarded by the unique key, flip invoice to paid once,
  activate a subscription once, audit). `BillingEntitlementService.isEntitled` is the query backing the
  entitlement resolver. No HTTP inside the service; the controller is thin.
- **infrastructure:** Prisma client used directly via `getClient('primary')`; exactly-once enforced by the
  `(tenantId, idempotencyKey)` unique constraint with a P2002 catch returning the existing payment as a
  duplicate; the entitlement resolver registered into the 008 `EntitlementRegistry` at `onModuleInit` so
  the 015 paywall goes live without auth/enrollments depending on billing. (inferred: no separate
  repository classes — the service holds the Prisma reads/writes for this slice.)
- **presentation:** thin `BillingController` (`@Controller({ path: 'billing', version: '1' })`,
  `@UseGuards(JwtAuthGuard)`, tag `billing`); DTOs (`SetProductDto`, `CreatePlanDto`, `PayDto`) validated
  by class-validator; the `pay` route is the manual/admin settlement path; provider-webhook settlement
  would call `BillingService.pay` directly through 028. Never logs card data, tokens, or provider secrets.
- **frontend:** checkout flow + billing-management view in `apps/web` over `@repo/api-client` — delivered
  by feature 030 (not this feature).
- **observability:** spans on checkout/settlement; structured logs carry `tenantId`/`invoiceId`/
  `paymentId`/`providerRef` (never card data); metrics for payment success/failure and entitlement grants
  would attach to the settlement path. (inferred: metric wiring is a documented follow-up.)
- **quickstart.md:** seed a tenant + course price + plan, run a successful course checkout (entitlement +
  paid invoice + access opens), retry the same settlement (at most one charge, flagged duplicate), attempt
  an amount mismatch (rejected, no charge), settle a subscription invoice (subscription active + covers its
  courses), and confirm 015 gates a paid course via the registered billing entitlement resolver.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Exactly-once via a DB unique `(tenantId, idempotencyKey)` constraint instead of a Redis Idempotency-Key interceptor | The unique constraint is the durable source of truth for no-double-charge and survives process restarts; the buying-intent key doubles as the idempotency key | A Redis dedup layer alone can lose its window and is not the system of record for money — kept as a documented follow-up on top of the constraint |
| Entitlement derived live from invoice/subscription state, no separate `Entitlement` table | Keeps entitlement and payment state automatically consistent (no second source to drift) and is fast enough for the access-check | A materialized entitlement row adds a sync path that can diverge from payment state, violating the consistency invariant |
| No outbox billing events / provider-event ledger / reconciliation + dunning jobs in this slice | The shipped MVP proves exactly-once money + live paywall; the prompt's wider async surface is not on the critical path for the demo slice | Deferred, not rejected — recorded as documented follow-ups (provider-webhook adapter via 028, refunds, outbox events, reconciliation) |
| No OpenAPI doc / `@repo/api-client` regeneration for billing routes yet | Routes are exercised by the integration/invariant suites; client generation is a batched follow-up | Deferred follow-up; does not affect the correctness invariants |
