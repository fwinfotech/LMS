# Tasks: 040-money-multi-currency-metering

## Schema & migration
- T001 Add enums (UsageMeter, DunningStatus, DiscountType) + models (MeteredUsage, CogsDailyFact, DunningSchedule, Coupon, CouponRedemption) + Plan.pricesByCurrency + Invoice.discountMinor/couponCode + Organization back-relations to schema.prisma.
- T002 `prisma migrate dev --create-only --name 040_money_metering`; hand-add metered_usage + coupon_redemption no_update/no_delete triggers (reuse audit_append_only) to migration.sql tail AND append_only.sql; `prisma migrate dev`.
- T003 Register MeteredUsage/CogsDailyFact/DunningSchedule/CouponRedemption in tenant.ts TENANT_OWNED_MODELS (exclude Coupon/CostRate, commented); update the tenant catalog test.

## Shared & audit
- T004 Add 8 action strings to BILLING_ACTIONS in packages/shared/src/audit.ts (additive); add metering-events.ts constructors.

## Env
- T005 Add USAGE_METER_SWEEP_ENABLED / COGS_REFRESH_SWEEP_ENABLED / DUNNING_SWEEP_ENABLED / DUNNING_MAX_ATTEMPTS / DUNNING_BACKOFF_BASE_SEC / COGS_UNIT_COST_BY_METER / SUPPORTED_BILLING_CURRENCIES + ApiEnv accessors + loadApiEnv mappings.

## Metering control-plane
- T006 MeteredUsageRecorder (append-only upsert, idempotent, in-tx, SYSTEM audit).
- T007 UsageMeterSweeper (@Cron flagged + meterDue(); SFU minutes from ParticipantMediaState completed presences, GB from Recording.sizeBytes FINALIZED, AI tokens proxy from AiTranscriptionSession; watermark + SKIP LOCKED).
- T008 CogsDailyFact writer + CogsRefreshSweeper (@Cron flagged + refreshCogs(); reads metered facts only).

## Dunning & coupons
- T009 DunningService (open/advance on failure, recover on success) + DunningSweeper (@Cron flagged + sweep(); backoff; exhaust→LAPSED).
- T010 Wire dunning into webhooks.service.ts PAYMENT_FAILED/PAYMENT_SUCCEEDED (same exactly-once tx).
- T011 CouponsService (redeem idempotent + resolveActiveDiscount) + seed coupon/cost catalog.

## Issuer & currency
- T012 Currency-aware InvoiceIssuer (plan currency + per-currency price + coupon discount line; totals reconcile); plans.service per-currency catalog.

## Surfaces
- T013 CouponsController (POST redeem billing:manage; GET catalog/redemptions billing:read) + BillingUsageController (GET usage + cogs + dunning billing:read) + DTOs.
- T014 Register all providers/controllers in billing.module.ts; seedBillingCost in onModuleInit.

## Contract & tests
- T015 openapi:emit + api-client generate.
- T016 Tests: metering idempotency + append-only refusal; multi-currency reconcile; tenant isolation; dunning exactly-once + exhaust/recover; coupon double-redeem 409; cogs facts-only; rbac (Auditor read / no manage) via existing matrix; audit known-actions.
- T017 Gate: pnpm -r typecheck && lint && build && sharded test.