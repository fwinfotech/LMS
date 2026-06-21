# Requirements Checklist: Money — Multi-Currency, Usage Metering, COGS, Dunning & Coupons (040)

**Purpose**: Map each functional requirement (FR) and success criterion (SC) in [spec.md](../spec.md) to its shipped status + the safety-invariant test(s) that prove it.
**Feature**: [spec.md](../spec.md) · **Status**: SHIPPED + merged (reverse-documented).

This is a reverse-documentation checklist: every FR/SC is DONE in the merged code. Each row cites the real proving artifact — the services under [`apps/api/src/billing`](../../../apps/api/src/billing) ([`metered-usage-recorder.service.ts`](../../../apps/api/src/billing/metered-usage-recorder.service.ts), [`usage-meter.sweeper.ts`](../../../apps/api/src/billing/usage-meter.sweeper.ts), [`cogs-refresh.sweeper.ts`](../../../apps/api/src/billing/cogs-refresh.sweeper.ts), [`dunning.service.ts`](../../../apps/api/src/billing/dunning.service.ts) + [`dunning.sweeper.ts`](../../../apps/api/src/billing/dunning.sweeper.ts), [`coupons.service.ts`](../../../apps/api/src/billing/coupons.service.ts), [`billing-usage.service.ts`](../../../apps/api/src/billing/billing-usage.service.ts)) plus the currency-aware `InvoiceIssuer` — and the loudly-named invariants in:
- [`money-metering.e2e.spec.ts`](../../../apps/api/test/money-metering.e2e.spec.ts) — METERING-APPEND-ONLY + IDEMPOTENT, MULTI-CURRENCY-RECONCILE, DUNNING-EXACTLY-ONCE, COUPON-DOUBLE-REDEEM, COGS-CONTENT-FREE + TENANT-ISOLATED, DEFAULT-DENY, and the SC-006 sweeper-inert check.
- [`us1-usage.spec.ts`](../../../apps/api/test/us1-usage.spec.ts) — the org-wide usage metric set + the meeting.held reconcile (SC-001).

## Content Quality

- [x] No implementation details leak into spec.md (behavior + named seams only)
- [x] Focused on user value (multi-currency selling + COGS visibility + reliable dunning)
- [x] All mandatory sections completed (Users/roles, FRs, Out of scope, Success criteria)

## Requirement Completeness

- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] All FRs map to a shipped artifact + a proving test
- [x] Scope is clearly bounded (Out of scope flags FX conversion + live-provider follow-ups)
- [x] Reuses `billing:read` / `billing:manage` — no new RBAC permission, no `rbac.test.ts` change

---

## Functional requirements → status + proving invariant

| FR | Requirement (abridged) | Status | Shipped artifact | Proving test / invariant |
| --- | --- | --- | --- | --- |
| FR-001 | Plans carry per-currency pricing; an invoice is issued in the org's currency | DONE | currency-aware `InvoiceIssuer` + per-currency plan price; `Plan`/`Invoice` currency columns | money-metering: *"a non-INR (USD) invoice carries the plan currency and reconciles…"* |
| FR-002 | Invoice totals reconcile (subtotal − discount + tax = total) in any currency | DONE | `InvoiceIssuer` round-then-sum, currency-agnostic; 024 GST split preserved | money-metering MULTI-CURRENCY-RECONCILE (USD + INR + coupon-discounted all reconcile) |
| FR-003 | Metering is append-only + idempotent per (tenant, meter, period, sourceRef) | DONE | `MeteredUsageRecorder` + `metered_usage` `@@unique` + P2002 catch + DB append-only trigger | money-metering METERING-APPEND-ONLY + IDEMPOTENT (*"re-recording the SAME … is an idempotent no-op"*, *"a NEW sourceRef … is a NEW append-only row"*, *"raw UPDATE/DELETE refused"*) |
| FR-004 | Metering is server-decided (@Cron, watermark-bounded, FOR UPDATE SKIP LOCKED); a missed run reconciles next | DONE | `usage-meter.sweeper.ts` (env-gated, directly-invokable, watermark + SKIP LOCKED) | money-metering SC-006 sweeper-inert-under-test + invoked-directly; idempotent re-run = no double-count |
| FR-005 | COGS is a derived read-model refreshed idempotently; reads hit facts only | DONE | `cogs-refresh.sweeper.ts` → `CogsDailyFact`; `billing-usage.service.ts` reads facts | money-metering COGS-CONTENT-FREE (*"carries only counts/costs … read hits facts only"*) |
| FR-006 | A PAYMENT_FAILED opens a server-authoritative dunning schedule; exponential backoff; exhaustion lapses, success recovers — all exactly-once | DONE | `dunning.service.ts` + `dunning.sweeper.ts`; `DunningSchedule`; webhook hook | money-metering DUNNING-EXACTLY-ONCE (*"opens ONE schedule … replayed PAYMENT_FAILED opens no second"*, *"advances exactly one attempt … exhausts + lapses"*, *"recover closes the schedule"*) |
| FR-007 | Coupons redeem idempotently per org and discount the invoice | DONE | `coupons.service.ts`; `Coupon` + `CouponRedemption` `@@unique([couponId, organizationId])` | money-metering COUPON-DOUBLE-REDEEM (*"valid redeem applies"*, *"unknown → 404; same coupon CAN be redeemed by a DIFFERENT org"*) + the reconcile-with-discount case |
| FR-008 | Every change is tamper-evident audited (PII/card-data-free) and tenant-isolated | DONE | metering/cogs/dunning/coupon actions in `BILLING_ACTIONS` via `AuditRecorder`; `metering-events.ts` | money-metering COGS-CONTENT-FREE + TENANT-ISOLATED (*"org B cannot read org A's usage/COGS → 404"*); audit payloads carry ids/counts/costs only |

## Success criteria → status + proving invariant

| SC | Criterion (abridged) | Status | Proving test |
| --- | --- | --- | --- |
| SC-001 | Running the meter sweep twice yields identical facts (no double-count) | DONE | money-metering METERING-IDEMPOTENT; us1-usage *"reconciles meeting.held with the held-occurrence count"* |
| SC-002 | A non-INR invoice reconciles | DONE | money-metering MULTI-CURRENCY-RECONCILE (USD) |
| SC-003 | A replayed PAYMENT_FAILED opens one schedule | DONE | money-metering DUNNING-EXACTLY-ONCE |
| SC-004 | A coupon cannot be redeemed twice | DONE | money-metering COUPON-DOUBLE-REDEEM |
| SC-005 | An Auditor reads usage/cogs/dunning but redeems no coupon (existing matrix, no rbac change) | DONE | money-metering DEFAULT-DENY (*"AUDITOR can READ … but cannot mutate → 403"*) |
| SC-006 | All four sweepers are inert under `NODE_ENV=test` and pass when invoked directly | DONE | money-metering *"the four 040 sweep entrypoints are inert under NODE_ENV=test but pass invoked directly"* |

## Notes (reverse-documentation; spec vs shipped)

- **Naming:** the metering/COGS/dunning/coupon audit actions were added to the existing `BILLING_ACTIONS` set (extends 015/024 billing in place — no new `*_ACTIONS` const, no new module), per the 024 precedent.
- **`billing:read` / `billing:manage` reused** — no new permission, so `rbac.test.ts` is untouched (`rbacTestNeedsUpdate=false`).
- **Out of scope (flagged follow-ups, not shipped):** live FX/currency conversion (multi-currency is per-currency catalog pricing only, no conversion); live metered-usage emission from a real SFU/recording/AI provider (the meter reads the existing shipped source rows); a customer-facing dunning email cadence beyond the schedule (reuses 016/025 delivery seams).
- This checklist follows the reverse-documentation traceability form (FR/SC → shipped status + the named invariant test), matching the other 020–041 checklists, rather than the pre-implementation spec-quality-validation form of the 001–019 checklists.
