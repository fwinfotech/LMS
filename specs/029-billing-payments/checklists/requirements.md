# Checklist: Requirements — Billing & Payments

**Feature ID:** `029-billing-payments`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-xxx) has at least one acceptance scenario.
- [x] Every success criterion (SC-xxx) is measurable and verified by a test:
  - SC-002/SC-003 (exactly-once charge) → `billing.invariant.test.ts` EXACTLY-ONCE.
  - SC-004/SC-006/SC-007 (paywall + expired subscription) → invariant PAYWALL + integration entitlement.
  - SC-005 (tenant isolation) → invariant TENANT-ISOLATED.
  - SC-009 (admin-only) → invariant AUTHZ; SC-010 (no card secrets) → only `providerRef` retained.
- [~] No [NEEDS CLARIFICATION] markers remain (or each is tracked): FR-018 (tax regime) is tracked as a
  documented deferral; provider-event/refund/cancel/dunning/outbox scope tracked in plan Complexity
  Tracking and spec Assumptions.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every product/plan/subscription/invoice/payment query filtered by
  `tenantId`; a cross-org subscription never grants entitlement (TENANT-ISOLATED invariant).
- [x] Security & authz (Art. V): product/plan creation gated by `PolicyService.canManageMembers`;
  self-checkout for learners; no raw payment secrets stored or logged (only optional `providerRef`).
- [~] Privacy/consent (Art. VI): no new personal-data category beyond the account identifier on billing
  rows; erasure/consent inherited from platform — not specifically exercised here.
- [~] Async/events (Art. VII/XIV): exactly-once money rides a DB unique constraint; outbox billing events
  and reconciliation/dunning jobs are documented follow-ups (plan Complexity Tracking).
- [~] API semantics (Art. X): typed errors (403/409/404) + `/v1` present; `Idempotency-Key` is carried as
  the settlement `idempotencyKey` field (unique-constraint enforced) rather than a header interceptor;
  pagination not needed for the current routes (plans list is small).
- [~] Contract-first (Art. XI): routes implemented and tested; OpenAPI doc + `@repo/api-client`
  regeneration for billing are a documented follow-up.
- [x] Clean/Hexagonal (Art. XII): thin `BillingController`; entitlement resolver registered via the 008
  registry so auth/enrollments never depend on billing (no inverted layering).
- [~] Frontend/a11y (Art. XVI/XIX): checkout + billing-management UI delivered by feature 030, not here.
- [x] Audit (Art. II/IX): `billing.payment.settled` written append-only via the `AUDIT_RECORD` port on
  settlement (refund/cancel/plan-change audit lines deferred with those operations).

## Tests (Art. XX)
- [x] Unit/integration (service + Prisma) present and passing (`billing.integration.test.ts`).
- [x] Integration (settlement, subscription activation, entitlement) present and passing.
- [x] ≥1 safety-invariant test in `test:invariants:gate` (`billing.invariant.test.ts`: 5 invariants —
  exactly-once, amount-integrity, paywall, tenant-isolation, authz).

## Gates
- [x] `pnpm turbo run typecheck lint build` green (merged to main, commit b89057c).
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
