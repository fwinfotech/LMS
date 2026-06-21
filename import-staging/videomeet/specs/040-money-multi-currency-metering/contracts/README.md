# Contracts — Monetization Depth (040)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS under
`apps/api/src/billing/` with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1
document is emitted to `apps/api/openapi.json` and the typed client regenerated into
`packages/api-client` (`pnpm --filter @repo/api-client generate`). `apps/admin` / `apps/web` consume
**`@repo/api-client` only** (Article XIX) and mock HTTP from the contract via MSW (Article XX). This
README is the human-readable per-feature excerpt; the machine-readable contract is the emitted
`openapi.json` / `packages/api-client/src/schema.ts`.

This feature EXTENDS the 015/024 billing surface **in place** (no new module). It adds two
controllers — `BillingUsageController` (usage / COGS / dunning reads) and `CouponsController` (coupon
catalog / redemptions / redeem) — plus the multi-currency + coupon-discount behavior on the existing
**invoice issuer** (priced from the plan currency + `Plan.pricesByCurrency`; reconciles `subtotal −
discount + tax = total`) and the dunning effects on the existing **`POST /billing/webhooks/:processor`**
pipeline (015). It adds NO new public/webhook route.

## Surfaces

| File | Surface | Auth / permission |
| --- | --- | --- |
| [usage.md](./usage.md) | Metered usage + COGS read-model + dunning schedule reads | `billing:read` (Owner/Admin/Auditor) |
| [coupons.md](./coupons.md) | Coupon catalog (read) + redemptions (read) + redeem (write) | `billing:read` / `billing:manage` |
| [errors.md](./errors.md) | The error codes this feature introduces / reuses | — |

> The currency-aware **invoice** + the **dunning** webhook effects are not new routes — they ride the
> existing 015/024 `GET /orgs/:orgId/billing/invoices…` and `POST /billing/webhooks/:processor`
> contracts. See [015 invoices.md](../../015-billing/contracts/invoices.md) /
> [015 webhooks.md](../../015-billing/contracts/webhooks.md); the additive `Invoice.discountMinor` /
> `couponCode` columns and the per-currency price resolution are documented in
> [data-model.md](../data-model.md) §8 and [research.md](../research.md) R7.

## Conventions

- **Base path:** the new owned surfaces are org-scoped under `/orgs/:orgId/billing/…` with
  `@OrgScoped()` + `@RequirePermission('billing:read' | 'billing:manage')`. The `PermissionsGuard`
  binds `:orgId` to the actor's ACTIVE membership; a foreign org id → **404 NOT_FOUND**
  (indistinguishable from nonexistent — tenant isolation, Article VII). Reads/writes go through the
  request-scoped `TenantPrismaService` (the redeem write runs in a raw `tx` — the credit-notes
  precedent — but still scoped by the request org).
- **Auth:** Bearer access token (feature 001). Missing/invalid → **401**.
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad
  body → **400 VALIDATION_FAILED**.
- **Idempotency (Article XII):** coupon redeem is idempotent-as-409 per `(org, coupon)` — a
  double-redeem is a caught-P2002 → **409 COUPON_ALREADY_REDEEMED**. (Metering + dunning idempotency
  live on the sweeper/webhook paths, not these HTTP routes.)
- **Audit (Article XIV):** the coupon redeem emits `coupon.redeemed` (ACCOUNT) in the SAME
  transaction as the write. The read routes do not mutate, so they do not audit. The server-driven
  metering/COGS/dunning transitions audit `metering.*` / `cogs.*` / `dunning.*` (SYSTEM) on their
  own paths.
- **Money / usage:** money is integer **minor units** (`*Minor`); usage `quantityMicro` is a `BigInt`
  surfaced as a **decimal string** in the JSON. The COGS view's `currency` is the env
  `BILLING_CURRENCY`.

## Permissions used / added

| Permission | Holders | Mutating? | Privileged (MFA)? | Used by |
| --- | --- | --- | --- | --- |
| `billing:read` *(existing)* | Owner, Admin, Auditor | No (never in `MUTATING_PERMISSIONS` — Auditor read-only invariant) | No | usage GET, cogs GET, dunning GET, coupon catalog GET, coupon redemptions GET |
| `billing:manage` *(existing)* | Owner | Yes | Yes (MFA-gated) | coupon redeem POST |

**No new permission** — 040 reuses the existing billing permissions, so the Auditor-read-only and
default-deny matrix invariants carry through with no rbac change (proven by the e2e DEFAULT-DENY
block).

## Error codes

See [errors.md](./errors.md). Summary of codes this feature surfaces on its own routes:
`400 VALIDATION_FAILED`, `403 PERMISSION_DENIED`, `403 MFA_ENROLLMENT_REQUIRED` (the privileged
redeem), `404 NOT_FOUND` (foreign org / unknown coupon), `409 COUPON_ALREADY_REDEEMED`,
`422 COUPON_INACTIVE`.

## Deliberately absent

- No mutate/delete route for `MeteredUsage`, `CogsDailyFact`, `DunningSchedule`, or
  `CouponRedemption` — they are server-authoritative read-models / append-only ledgers.
- No coupon admin (create/retire) route — the catalog is platform-level reference data seeded by
  `billing-cost.seed.ts` (a self-serve coupon designer is out of scope).
- No FX / currency-conversion route (per-currency pricing only; FX is OUT).
- No live re-charge route (a flagged follow-up behind the unchanged Razorpay port).
- No new public/webhook surface — dunning effects ride the existing 015 webhook pipeline.
