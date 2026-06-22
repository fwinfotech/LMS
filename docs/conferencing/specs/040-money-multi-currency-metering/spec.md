# Feature Specification: Monetization Depth — Multi-Currency, Usage Metering, COGS Attribution, Dunning & Coupons

**Feature Branch**: `040-money-multi-currency-metering`
**Status**: Draft
**Input**: Extend 015 billing + 024 GST invoicing with multi-currency pricing, server-authoritative usage metering of cost drivers, a per-tenant COGS read-model, and dunning + coupons.

## Overview
This feature deepens VideoMeet's commercial backbone so the platform can **price in more than one currency, measure what each tenant actually costs to serve, recover failed payments without manual chasing, and run promotions** — all server-authoritative, tenant-isolated, and tamper-evident. It EXTENDS the existing BillingModule (015) and GST invoicing (024) IN PLACE; it does NOT rebuild plans, subscriptions, invoices, the payment-processor port, or the webhook pipeline — it adds four capabilities on the established seams.

Four jobs: (1) MULTI-CURRENCY — plans carry per-currency pricing and invoices are issued in the org's currency (FX conversion is OUT); (2) USAGE METERING — a server-authoritative, idempotent @Cron sweep records append-only metered-usage facts per (tenant, meter, period) for the three cost drivers (SFU participant-minutes, recording GB-stored, AI transcription tokens) computed from existing persisted source rows; (3) COGS ATTRIBUTION — a derived per-tenant read-model (the 018 fact + @Cron-refresh pattern) attributing unit cost to metered usage; (4) DUNNING + COUPONS — a server-authoritative failed-payment retry schedule and a coupon/discount catalog applied at invoice issuance.

## Scope
- Per-currency plan pricing + invoice currency resolved from the subscription/plan (not the hardcoded INR env default).
- Append-only MeteredUsage facts, idempotent per (organizationId, meter, periodKey); a re-run never double-counts; a correction is a new period row.
- A UsageMeterSweeper (@Cron, env-flagged, directly-invokable) computing minutes/GB/tokens from MediaSession/ParticipantMediaState/Recording/AiTranscriptionSession via the global client (the 018 cross-table precedent).
- A CogsDailyFact read-model + CogsRefreshSweeper (reads metered facts only, never hot tables) attributing per-unit cost; small-cohort suppression is N/A (COGS is the org's own data, not a cross-cohort aggregate).
- DunningSchedule + DunningSweeper: a PAYMENT_FAILED opens a schedule; the sweeper advances attempts with exponential backoff and exhausts to LAPSED; a PAYMENT_SUCCEEDED recovers it — all exactly-once on the existing webhook ledger.
- Coupon catalog + CouponRedemption (idempotent per org+coupon) + a per-invoice discount line that keeps totals reconciling.
- All reuse billing:read / billing:manage; every change audited PII-free.

## Out of Scope
- FX / cross-currency conversion (per-currency pricing only).
- Live SFU per-second telemetry, real AI token counts (proxy until 033 persists them), and live processor re-charge (mock no-op) — flagged follow-ups behind unchanged ports.
- Revenue analytics dashboards (018 owns those; COGS here is the cost side, exposed as a billing read-model).

## Functional Requirements (abridged)
- FR-001 Plans carry per-currency pricing; an invoice is issued in the org's currency. FR-002 Invoice totals reconcile (subtotal − discount + tax = total) in any currency. FR-003 Metering is append-only + idempotent per (tenant, meter, period). FR-004 Metering is server-decided (@Cron, watermark-bounded, FOR UPDATE SKIP LOCKED); a missed run is reconciled by the next. FR-005 COGS is a derived read-model refreshed idempotently; reads hit facts only. FR-006 A PAYMENT_FAILED opens a server-authoritative dunning schedule; retries back off exponentially; exhaustion lapses the subscription; success recovers it — all exactly-once. FR-007 Coupons redeem idempotently per org and discount the invoice. FR-008 Every change is tamper-evident audited (PII/card-data-free) and tenant-isolated.

## Success Criteria
- SC-001 Running the meter sweep twice yields identical facts (no double-count). SC-002 A non-INR invoice reconciles. SC-003 A replayed PAYMENT_FAILED opens one schedule. SC-004 A coupon cannot be redeemed twice. SC-005 An Auditor can read usage/cogs/dunning but redeem no coupon (existing matrix, no rbac change). SC-006 All four sweepers are inert under NODE_ENV=test and pass when invoked directly.