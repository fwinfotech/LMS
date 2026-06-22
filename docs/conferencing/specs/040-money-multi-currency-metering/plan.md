# Implementation Plan: 040-money-multi-currency-metering

## Tech Context
NestJS 11 ESM (apps/api), Prisma 7 (packages/database), Postgres 17. EXTENDS BillingModule (apps/api/src/billing/*) in place — the 024 precedent (GST extended 015 with no new module). Metering control-plane = new providers under billing/ reading source tables via the GLOBAL PRISMA client (the 018 analytics-fact.compute cross-table precedent) — NO new Nest module, NO import of media/recording/transcription modules (cycle-free).

## Structure
New providers in apps/api/src/billing/: metered-usage-recorder.service.ts, usage-meter.sweeper.ts, cogs-refresh.sweeper.ts, dunning.service.ts, dunning.sweeper.ts, coupons.service.ts; controllers coupons.controller.ts + usage.controller.ts (class BillingUsageController to avoid the analytics/usage.controller collision); metering-events.ts; dto/usage-views.dto.ts; billing-cost.seed.ts. Schema + tenant catalog + env + append_only.sql edits. Issuer + webhook + module + plans wiring edits.

## Control-plane vs follow-up
Control-plane (now, gate-green): currency-aware issuer, append-only metering from existing rows, COGS read-model, dunning schedule/transition, coupon redeem + discount. Flagged follow-ups (no interface change): live SFU telemetry, real AI tokens (post-033), live re-charge (real Razorpay binding), FX.

## Integration points (file:line)
invoice-issuer.service.ts:120 (currency + discount), webhooks.service.ts:193/236 (dunning recover/open), billing-trial.sweeper.ts:44 (sweeper template), analytics-refresh.sweeper.ts (watermark recompute template), analytics-fact.compute.ts:113/256 (source reads), gst-invoicing.service.ts:35 (non-request-scoped tx pattern), credit-notes.controller.ts (request-scoped controller template), config/env.ts:331 (env-flag pattern), tenant.ts:103 (Plan/AddOn exclusion precedent), append_only.sql:374 (trigger block template).

## Gate
prisma migrate dev --create-only → hand-add triggers to migration.sql + append_only.sql → migrate dev; update tenant catalog test; pnpm -r typecheck && lint && build; openapi:emit + api-client generate (controllers/DTOs changed); api suite sharded (vitest --shard=N/4 --no-file-parallelism).