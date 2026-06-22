# Quickstart — Billing & Subscriptions (015)

How to exercise feature 015 locally and how to verify its acceptance criteria. This is
a **validation/run guide**; endpoint/DTO/model details live in [contracts/](./contracts/)
and [data-model.md](./data-model.md).

## Prerequisites

- Postgres 17 dev DB up (Docker container `videomeet-pg` on `localhost:5434`):
  `postgresql://videomeet:videomeet@localhost:5434/videomeet`. Set `$env:DATABASE_URL`
  to it before any DB-hitting command.
- Dependencies installed: `pnpm install` (repo root).
- Apply the additive migration after the schema is updated:
  `pnpm --filter @repo/database migrate:dev -- --name billing`
  (adds `Plan`, `Subscription`, `SeatGrant`, `AddOn`, `SubscriptionAddOn`, `Invoice`,
  `InvoiceLineItem`, `PaymentMethodRef`, `ProcessedWebhookEvent` + enums; alters no
  existing model). The `Invoice` append-only trigger lives in
  `prisma/migrations-extra/append_only.sql` (applied the same way as the
  `audit_log`/`consent_record` triggers).
- Seed the catalog (idempotent upsert by `key`): a free/starter plan + at least one paid
  + one vertical plan; a `compliance_pack` + `recording_storage` add-on (so the
  catalog/quote + entitlement tests have data).
- Regenerate the API contract + client after the API is built:
  `pnpm --filter @repo/api-client generate` (emits `apps/api/openapi.json`, then
  regenerates `packages/api-client/src/schema.ts`).

## Billing env (dev defaults — mock mode, no live calls)

```
RAZORPAY_MODE=mock
WEBHOOK_SIGNING_SECRET=<base64>     # mock HMAC secret for webhook signature
TRIAL_DEFAULT_DAYS=14
PAST_DUE_GRACE_DAYS=7
GST_RATE_PERCENT=18
BILLING_CURRENCY=INR
BILLING_TRIAL_SWEEP_ENABLED=false   # the @Cron sweeper is OFF in dev/test; invoke sweep() directly
```

## Run the stack

```powershell
# API (NestJS) — http://localhost:3000 ; OpenAPI at /docs
pnpm --filter @repo/api dev

# Admin SPA (Vite) — billing seam page populated by this feature
pnpm --filter @repo/admin dev

# Owner SPA (Vite) — owner self-serve plan/seat/invoice surfaces
pnpm --filter @repo/web dev
```

In dev/test the payment processor is the **deterministic mock at the port boundary**
(no live charges, no live API calls). The trial/period/grant `@Cron` sweeper is gated
by `BILLING_TRIAL_SWEEP_ENABLED` (tests invoke `sweep()` directly — Article X,
server-authoritative, not timing-dependent). Both SPAs mock HTTP via **MSW** per
surface, including **webhook-driven state**, so they render before the endpoints exist
(Article XX).

## Exercise the owned capabilities

Sign in as an **Owner** (with MFA enrolled — commercial writes are privileged). Owner
routes are under `/orgs/:orgId/billing/...`.

1. **Self-serve plan & seats (US1 → SC-001)** — open *Billing* (admin console or owner app).
   - `GET /orgs/:orgId/billing/subscription` shows status `TRIALING` (new org) or `NONE`
     (no plan configured).
   - `PUT /orgs/:orgId/billing/subscription/plan { "planKey": "therapy_pro" }` → the
     subscription reflects the new plan; `GET .../entitlements` shows the new limits +
     feature gates. Confirm a `subscription.plan_changed` audit event.
   - `PUT /orgs/:orgId/billing/seats { "seats": 8 }` → allowance updates; a
     `seat.count_changed` event. Try reducing below the active-member count →
     **409 SEAT_FLOOR_BREACH** (nothing changes).
   - As a **Host/Assistant/Participant** or the read-only **Auditor**, attempt either
     write → **403 PERMISSION_DENIED** (recorded). The Auditor can still `GET`.

2. **Plan limits enforced across the app via entitlements (US2 → SC-002/SC-003)** —
   - With the org on `therapy_pro`, create a meeting (002) / admit to a room (003) /
     join media (004) / upload a file (010): each consuming feature's limit decision now
     reflects the org's plan value **through its existing, unchanged seam**
     (`PlanLimitsPort` / `RoomCapacityPort` / `MediaCapacityPort` / `FilePlanLimitsPort`).
   - An over-limit action is rejected **by the consuming feature** (e.g. 002's
     `PLAN_LIMIT_EXCEEDED`, 003's `LOBBY_CAPACITY_REACHED`, 004's
     `MEDIA_CAPACITY_REACHED`, 010's `FILE_TOO_LARGE`) — billing supplies the value, the
     feature enforces it.
   - A premium feature (e.g. `recording`) is **allowed** on a plan/add-on that entitles
     it and **gated** otherwise (`EntitlementService.isEntitled`).
   - With **no plan configured** (`status: NONE`), the numeric limits resolve to the
     **safe-permissive default** (unbounded) while premium gates resolve **not entitled**.

3. **Trial converts or lapses (US3 → SC-004/SC-005)** —
   - Put an org on a trial (`TRIALING`, `trialEndsAt` in the past for the test), then
     invoke `BillingTrialSweeper.sweep()` directly:
     - with a plan + payment method → `ACTIVE` (converted), entitlements gained,
       `subscription.trial_converted` with a **"system"** actor;
     - without → `LAPSED`, paid entitlements withdrawn, `subscription.trial_lapsed`.
   - Run `sweep()` again → **no double-apply** (the guarded `updateMany` is exactly-once).
   - The heartbeat log on every run makes a missed tick detectable (P0).

4. **Invoices (US4 → SC-008)** — open *Billing → Invoices*.
   - After a period rollover / payment-succeeded webhook, `GET /orgs/:orgId/billing/
     invoices` lists invoices (plan/seats/add-ons/period + GST fields);
     `GET .../invoices/:id` downloads the full document.
   - Change the plan, then re-read a **past** invoice → it is **unchanged** (the
     append-only trigger blocks any mutation; a new invoice is produced for the new state).

5. **Webhooks validated + exactly-once (US5 → SC-006/SC-007)** —
   - Deliver a mock `payment.succeeded` to `POST /billing/webhooks/razorpay` (signed
     with the mock secret) → the subscription becomes `ACTIVE`; `payment.event_applied`
     audited.
   - **Re-deliver the same `eventId`** → `{ applied: false }` (idempotent, not
     double-applied).
   - Deliver an **older** `created_at` → **409 WEBHOOK_STALE_EVENT** (state intact).
   - Deliver a **malformed** payload or a **bad signature** → **400
     WEBHOOK_VALIDATION_FAILED** (rejected before billing logic; nothing applied).
   - Confirm **no stored/logged record contains a card number** (tokens/refs only).

6. **Add-ons & quoting (US6 → SC-009)** — open *Billing → Add-ons*.
   - `PUT /orgs/:orgId/billing/add-ons/compliance_pack { "status": "ENABLED" }` →
     `GET .../entitlements` now includes the add-on's gate keys (e.g. `legal_hold`); the
     next invoice reflects the add-on price; `addon.enabled` audited. Disable → reverts.
   - `GET /billing/plans` exposes the plans/add-ons/entitlements/pricing a sales rep
     composes a **quote** from (client-side sum; no quote persisted at this phase).

7. **Console billing section filled (US7 → SC-014)** — the admin console's *Billing*
   nav link (a 014 seam) now renders **plan/seat management, trial status, add-on
   toggles, and invoice list/download** within the console shell (not the placeholder),
   org-scoped and permission-gated; a viewer from another org sees none of this org's
   billing.

## Validate (acceptance → tests)

Run the gates from the repo root (set `$env:DATABASE_URL` first):

```powershell
pnpm -r typecheck
pnpm -r lint
pnpm -r --workspace-concurrency=1 test   # package suites SEQUENTIALLY
pnpm -r build
```

Feature-015 critical-path tests (Article XV — billing is a named critical path):

- **Webhook** (SC-006/SC-007): valid-apply, duplicate (not double-applied), stale
  (rejected, state intact), malformed (rejected), bad-signature (rejected),
  no-card-data + log-redaction negative — all at the port boundary, no live call.
- **Trial** (SC-004/SC-005): convert, lapse, idempotency (re-fire), "system" actor,
  heartbeat/missed-tick assertion.
- **Entitlement** (SC-002/SC-003): entitled / not-entitled / no-plan-configured;
  the four seam-consumption proofs (per consuming feature) + interface-unchanged
  assertions + the no-plan safe default.
- **Self-serve** (SC-001): plan/seat change updates entitlements; seat-floor rejection
  (SC-013).
- **Add-ons** (SC-009): enable extends + invoices reflect; disable reverts; catalog
  exposes quote inputs.
- **Invoices** (SC-008): list/download + GST fields + immutability across a later change.
- **Authorization** (SC-011): `billing:manage` Owner-only; Auditor read-only
  (matrix test); Host/Assistant/Participant denied + recorded.
- **Tenant isolation** (SC-012): every billing surface org-scoped; cross-org → 404.
- **Audit completeness** (SC-010): every billing write/transition/applied-event emits a
  `BILLING_ACTIONS` event through the 009 recorder; no unaudited path.
- **Console seam fill** (SC-014) + **a11y/i18n** (SC-015): the admin billing page is
  populated; en+hi strings + INR currency/GST formatting; WCAG 2.2 AA.

## Notes / deferred

- **Notification/dunning delivery** (016, not built) — this feature fires the
  trial-ending / payment-failure / receipt **triggers/events** via a
  `BillingNotificationPort` with a **no-op/logging default**; no email/SMS is sent.
- **Revenue analytics** (018) reads these records later; not built here.
- **Usage metering / overage / reseller** is **V2** — documented, not built; the
  entitlement/record model is designed so it attaches without a reshape.
- **Live payments** — the `PaymentProcessorPort` runs in **mock mode**; live-mode
  go-live is an operational step with no interface change.
