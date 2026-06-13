# Implementation Plan: Billing & Subscriptions — Plans, Seats, Trials, Invoices & Entitlements

**Branch**: `015-billing` | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/015-billing/spec.md`

## Summary

Billing & subscriptions is the **commercial backbone** of VideoMeet. It has **two
jobs**:

(1) it **OWNS the commercial state** — a **plan/tier catalog** with entitlement
definitions (seat allowance + pricing, numeric plan limits, premium/compliance
feature gates), a per-organization **Subscription** (status, current period, trial),
**seats + temporary/seasonal grants**, **add-ons**, **invoices** (with India GST/tax
fields), a **token/reference** payment method (never raw card data), and the
**applied-webhook** ledger; plus **server-authoritative trial/period transitions**
(Article X) and **validated, idempotent, exactly-once** inbound-webhook handling
(Articles XVII/XII); and

(2) it **FILLS the entitlement/plan-limit seams** four earlier features and the admin
console left as safe permissive stubs — it **resolves real plan-tier limit VALUES
from the org's subscription** and binds them to the **existing, unchanged** ports
`PlanLimitsPort` (002), `RoomCapacityPort` (003), `MediaCapacityPort` (004), and
`FilePlanLimitsPort` (010); it exposes an **`EntitlementService`** any feature queries
to gate a premium/compliance capability and read a numeric limit; and it **populates
the feature-014 billing-settings console seam** (the placeholder page) without
reshaping the console shell.

**Technical approach** (from [research.md](./research.md)): a new NestJS
**`BillingModule`** adds the owned read/write endpoints + additive Prisma models
(`Plan`, `Subscription`, `SeatGrant`, `AddOn` catalog + `SubscriptionAddOn`, `Invoice`
+ `InvoiceLineItem`, `PaymentMethodRef`, `ProcessedWebhookEvent`). The payment
processor is **Razorpay behind a `PaymentProcessorPort`** with a **deterministic mock
adapter** (no live calls). The four plan-limit port **bindings** are repointed to
subscription-backed adapters via the proven exporter-sub-module +
`useExisting`/cross-module-import pattern (the 014 `AdminRetentionModule` / 011
`TemplatesModule` precedent), so each consuming feature's existing, unchanged
enforcement now consumes the org's plan value. Trial-to-paid / trial-lapse /
period-rollover and **temporary-grant expiry** ride one idempotent, due-time-bucketed
**`@nestjs/schedule` sweeper** using `FOR UPDATE SKIP LOCKED` + guarded `updateMany`
(the 002 reminder / 001 invitation-expiry precedent), recording a **"system"** actor.
Inbound webhooks are **Zod-validated** at the boundary and de-duplicated by a unique
`(processor, eventId)` row (exactly-once). Every billing write emits through the
**009 `AuditRecorder`** in the same transaction (no parallel store, no unaudited
path). The notification/dunning **delivery** (016) is a `BillingNotificationPort` with
a safe **no-op/logging** default. The admin SPA (`apps/admin`) fills its billing seam
page (plan/seat management, trial status, add-on toggles, invoice list/download) over
`@repo/api-client` with MSW mocks, react-i18next (en+hi, currency/GST formatting), and
WCAG 2.2 AA; the owner SPA (`apps/web`) gains the same self-serve plan/seat/invoice
surfaces.

## Technical Context

**Language/Version**: TypeScript 5.9 (strict; `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS. ESM (`type: module`, NodeNext).

**Primary Dependencies**: NestJS 11 (`@nestjs/swagger` 11.4 → OpenAPI 3.1) ·
Prisma 7.8 + `@prisma/adapter-pg` · `class-validator`/`class-transformer` · **Zod**
(inbound-webhook payload validation, Article XVII) · `@nestjs/schedule` (trial/period
+ grant-expiry sweeper, Article X) · React 19 + Vite 7 · React Router v7 · TanStack
Query v5 · React Hook Form + Zod · react-i18next (`Intl.NumberFormat` currency / GST
formatting) · `nestjs-pino`. Reuses the existing `AuditRecorder` (009),
`PermissionsGuard`/`TenantPrismaService`/`@OrgScoped`/`@RequirePermission` (001/RBAC),
the four plan-limit ports (002/003/004/010), and the `billing:manage` permission
**already present** in the RBAC matrix (Owner-only, mutating, privileged/MFA-gated).

**Storage**: PostgreSQL 17 (dev `localhost:5434`). Additive models + enums; **no
existing model altered** (`Organization` gains additive back-relations only). One
versioned migration (`billing`). One `migrations-extra` SQL fragment makes `Invoice`
**append-only** (an UPDATE/DELETE-blocking trigger — invoices are immutable records,
FR-023) mirroring the `audit_log`/`consent_record` append-only triggers.

**Testing**: Vitest 4 (api: unplugin-swc + `.swcrc` decoratorMetadata for Nest DI;
admin/web: `@testing-library/react` + jsdom). MSW from the OpenAPI contract, incl.
webhook-driven state for tests. The payment processor is mocked **at the port
boundary**; no live processor call in any test.

**Target Platform**: Linux server API (AWS Mumbai, in-region) + React SPAs
(`apps/admin` internal console, `apps/web` owner self-serve).

**Performance Goals**: Entitlement resolution is an O(small) read over the org's
subscription + add-ons + active grants (cacheable per request; no heavy aggregation).
The trial/period/grant sweeper claims only due rows (`FOR UPDATE SKIP LOCKED`),
bucketed by due-time. No real-time path; no new SFU/storage load.

**Constraints**: Tenant isolation at the data-access layer (Article VII);
default-deny on a paid capability + safe-permissive numeric default pre-billing
(Article VI); every billing write audited in-tx (Article XIV); the **four plan-limit
seam interfaces are frozen** (build-order obligation); inbound webhooks validated
before use + exactly-once (Articles XVII/XII); trial/period transitions
server-authoritative, idempotent, due-time-bucketed, missed-tick = P0 (Article X);
**no raw card data**, financial/PII redacted in logs (Articles IV/IX/XIII); additive
migration only (Article XVI); contract-first + generated client only (Articles
XI/XIX); WCAG 2.2 AA + i18n (en+hi, India currency/GST).

**Scale/Scope**: MVP (plan + seat billing + invoices + entitlement gate) + V1
(add-ons + plan limits) slices of §17. Usage metering / overage / reseller licensing
is **V2** (documented, not built; the record/entitlement model is designed so it
attaches without a reshape). Notification/dunning delivery (016) and revenue
analytics (018) are **deferred dependencies** (port-with-safe-default / read-later).

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design. Result:
**PASS** — no violations; the one standing exception (the audit-emit recorded
exception inherited from 001/009) is reused unchanged. No new exception is
introduced.*

| Article | Gate | How this plan complies |
|---|---|---|
| **I — Security by Default** | Safe defaults; insecure = deliberate + logged | A gated **premium/compliance capability defaults to NOT entitled** unless a plan/add-on grants it; numeric limits use the documented safe-permissive default only when **no plan is configured** (so the platform is usable pre-billing) — never a silent grant of a paid capability. Every commercial change is audited (FR-027). |
| **II — Niche-Aware UX** | Vertical-aware | The catalog supports **vertical-oriented plans** + **compliance add-on packages** (legal/therapy/education/fitness) over one shared plan/entitlement/invoice model; plan names/descriptions are i18n keys (FR-001, FR-031, SC-009). |
| **III — Low-Friction Joining** | Participant join unblocked | N/A — billing is an Owner/finance surface; **no participant join path is touched**. The pre-billing safe-permissive numeric default keeps the product usable before a plan exists. |
| **IV — Compliance Posture First** | DPDP in-region; minimization | **No raw card data is stored** (tokens/references only); financial/PII redacted in logs; all billing data resides in-region; the payment processor is a port (test/mock now, live-mode later without an interface change) (FR-017, FR-018, SC-007). |
| **V — Workflow Over Bloat** | Helps deliver/manage/prove | This **is** the commercial control that lets a practice self-serve plans/seats and **prove** what it was charged (immutable invoices) — squarely (b)/(c). One entitlement source the whole app queries — no duplicate gates. |
| **VI — Least Privilege & SoD; default-deny** | Roles minimal; Auditor read-only; ambiguity denies | Commercial **writes** gated to Owner / finance-capable via the **existing** `billing:manage` permission (already Owner-only, mutating, privileged/MFA-gated); a read gate (`billing:read`) is **added** for Owner/Admin/Auditor; the **Auditor holds `billing:read` only, never `billing:manage`** (matrix test). Host/Assistant/Participant denied + recorded. |
| **VII — Multi-Tenant Isolation** | No cross-tenant; data layer | Every owned route `@OrgScoped()` + `TenantPrismaService`; subscription/seats/grants/add-ons/invoices/entitlements all carry `organizationId`; entitlement resolution is org-scoped; foreign org → 404. The `Plan` catalog is platform-level (read-only reference), an org's **selection** is org-scoped via `Subscription`. Verified on **every** surface (SC-012). |
| **VII — Multi-Tenant Isolation (webhook)** | Inbound event scoped to its org | A webhook is mapped to its org via the stored `Subscription.processorSubscriptionRef` / `PaymentMethodRef` — never a client-supplied org id; an event that cannot be mapped to an org is rejected (no cross-tenant apply) (FR-021, SC-006/SC-012). |
| **VIII — Privacy & Consent first-class** | Lawful basis; consent | N/A — billing authors no consent; the payment-method token reference is a processing minimum (lawful basis = contract). |
| **IX — Data Minimization & Retention by Policy** | Minimize; deletion path | Stores only tokens/references, not card data; invoices are retained as **immutable financial/legal records** (an explicit, defensible retention — financial records are evidence; not auto-deleted) (FR-018, FR-023). |
| **X — Server-Authoritative Scheduling** | Time firing server-side, idempotent, bucketed, missed-tick=P0 | **Trial conversion/lapse, period rollover, and temporary-grant expiry** are decided/executed by an idempotent `@nestjs/schedule` sweeper (`FOR UPDATE SKIP LOCKED` + guarded `updateMany`), bucketed by due-time, with a heartbeat log so a missed tick is detectable (P0). Clients never own this truth (FR-004…FR-006, FR-009, SC-004/SC-005). |
| **XI — Contract-First API** | Single OpenAPI 3.1; generated consumers; frozen contracts | New endpoints via `@nestjs/swagger` → `openapi.json`; client regenerated into `@repo/api-client`. The **four plan-limit port interfaces are unchanged** (the binding swaps); the `AuditPort` contract is unchanged (FR-012, SC-002). |
| **XII — Idempotency & Safe Retries** | Retry-safe; webhooks exactly-once; invalid transition = 409 | Inbound webhooks de-duped by a unique `(processor, eventId)` `ProcessedWebhookEvent` row (exactly-once); a stale/out-of-order event is rejected by an event-sequence/state guard (no overwrite of newer state); trial/period transitions are guarded `updateMany` (exactly-once); invalid commercial transitions (seat-floor breach, lift/expire of a non-active grant) → **409** explicitly (FR-006, FR-010, FR-019, FR-020, SC-006/SC-013). |
| **XIII — Observability** | Correlation IDs; structured logs; no `console.log` | Pino with correlation ids; **financial/PII fields redacted** (card refs, payment-method tokens) via the redaction path; no `console.log` (lint-enforced); a negative test asserts no stored/logged record contains a card number (FR-018, SC-007). |
| **XIV — Tamper-Evident Audit Log** | Append-only hash-chained; actor/action/target/before-after/correlation | Every billing write emits through the **009 `AuditRecorder`** in the same transaction — new `BILLING_ACTIONS` registered in the recorder allow-list; server-driven transitions record a **"system"** actor; no parallel store; no unaudited path (a change that cannot be audited is rejected) (FR-027, SC-010). |
| **XV — Tests Are Mandatory** | Acceptance-covered; critical paths incl. negatives | Critical-path coverage (constitution names **billing**): webhook validation/idempotency/staleness/malformed (negatives), trial convert/lapse/idempotency, entitlement gating (entitled/not-entitled/no-plan), the four seam-consumption proofs + interface-unchanged assertions, seat-floor rejection, no-card-data + log-redaction negative, authorization matrix (Auditor read-only) + tenant-isolation suite, audit-completeness/no-unaudited-path (SC-001…SC-015). |
| **XVI — Reproducible Migrations & Builds** | Versioned migrations; reproducible | One additive migration `billing` + one `migrations-extra` append-only-invoice trigger; no manual schema edits; no existing model rewritten. |
| **XVII — Type Safety & Boundary Validation** | Strict TS; runtime-validate every boundary | `class-validator` DTOs under the global `ValidationPipe` (whitelist+forbidNonWhitelisted) for owner/finance requests; **Zod schemas validate the inbound processor webhook (signature + shape) before it reaches billing logic** (untrusted/malformed → rejected, 400, nothing applied). No `any`. |
| **XVIII — Quality Gates** | Lint/type/test/contract gate merge | `pnpm -r typecheck && lint && build` + the sequential test gate; contract regen after the API change. |
| **XIX — Generated Clients Only** | App code consumes generated client only | `apps/admin` + `apps/web` consume `@repo/api-client`; no hand-written request/response types, no bespoke fetch. |
| **XX — Frontend Testing & Contract-Driven Mocks** | UI tests; MSW from OpenAPI | New pages/hooks have component tests; MSW handlers per surface from the contract, **including webhook-driven state** (the SPA reflects an applied webhook); the SPA can build ahead of endpoints. |

**Recorded exception reused (not new)**: trust-relevant events are emitted through the
shared `AuditPort`/`AuditRecorder` (the in-process emit pattern features 001–014 use,
hash-chained by 009). This is the existing recorded approach to Article XIV, not a
deviation introduced here. **No new Complexity-Tracking exception is required.**

## Project Structure

### Documentation (this feature)

```text
specs/015-billing/
├── plan.md              # This file
├── research.md          # Phase 0 — clarify-focus (C1–C8) + technical decisions
├── data-model.md        # Phase 1 — additive models + enums + relations + indexes
├── quickstart.md        # Phase 1 — run/validate guide
├── contracts/           # Phase 1 — endpoint contracts
│   ├── README.md        #   conventions, permissions, endpoint index
│   ├── plans.md         #   GET plan catalog (quote inputs)
│   ├── subscription.md  #   GET subscription, PUT plan (change/upgrade/downgrade)
│   ├── seats.md         #   GET seats, PUT seat count, POST/DELETE temporary grants
│   ├── add-ons.md       #   GET add-ons, PUT add-on enable/disable
│   ├── invoices.md      #   GET invoices, GET invoices/:id (download)
│   ├── entitlements.md  #   GET entitlements (resolved) — the feature-gate read
│   ├── webhooks.md      #   POST processor webhook (Zod-validated, idempotent)
│   └── errors.md        #   error codes incl. 400/403/404/409 semantics
└── tasks.md             # Phase 2 — created by /speckit.tasks (NOT here)
```

### Source Code (repository root) — additive, matching the existing scaffold

```text
packages/database/prisma/
└── schema.prisma                       # + Plan, Subscription, SeatGrant, AddOn,
│                                       #   SubscriptionAddOn, Invoice, InvoiceLineItem,
│                                       #   PaymentMethodRef, ProcessedWebhookEvent
│                                       #   + enums (SubscriptionStatus, BillingInterval,
│                                       #     SeatGrantType, SeatGrantStatus, AddOnStatus,
│                                       #     InvoiceStatus, PaymentEventType, …)
│                                       #   + Organization back-relations (additive)
   prisma/migrations/<ts>_billing/      # the single additive migration
   prisma/migrations-extra/append_only.sql  # + Invoice append-only trigger (immutability)

packages/shared/src/
├── rbac.ts                             # + billing:read (Owner/Admin/Auditor);
│                                       #   billing:manage ALREADY present (Owner; mutating;
│                                       #   privileged). Add billing:read; assert Auditor holds
│                                       #   read-only (matrix test).
├── audit.ts                            # + BILLING_ACTIONS (subscription.plan_changed,
│                                       #   subscription.trial_converted/lapsed, period.rolled_over,
│                                       #   seat.count_changed, seat.grant_placed/expired,
│                                       #   addon.enabled/disabled, payment.event_applied,
│                                       #   payment.event_rejected) in the action union
└── billing.ts                          # NEW — shared entitlement keys/types + the Zod webhook
                                        #   payload schema (consumed by API; types by SPA)

apps/api/src/
├── billing/                            # NEW — the owned commercial module
│   ├── billing.module.ts               #   composes services; binds processor port;
│   │                                   #   exports the 4 plan-limit adapters (consumer repoint)
│   ├── plans.controller.ts             #   GET catalog
│   ├── plans.service.ts                #   catalog read (+ seed)
│   ├── subscription.controller.ts      #   GET subscription, PUT plan
│   ├── subscription.service.ts         #   plan change + status/period; entitlement recompute
│   ├── seats.controller.ts             #   GET seats, PUT count, POST/DELETE grant
│   ├── seats.service.ts                #   seat-floor validation; temporary grants + audit
│   ├── add-ons.controller.ts           #   GET add-ons, PUT enable/disable
│   ├── add-ons.service.ts
│   ├── invoices.controller.ts          #   GET list, GET :id (download)
│   ├── invoices.service.ts             #   immutable read; GST/tax fields
│   ├── entitlements.controller.ts      #   GET entitlements (resolved)
│   ├── entitlement.service.ts          #   the single resolution other features query
│   ├── webhooks.controller.ts          #   POST processor webhook (public; Zod-validated)
│   ├── webhooks.service.ts             #   validate→dedupe→apply→audit (exactly-once)
│   ├── payment-processor.port.ts       #   PaymentProcessorPort + MockRazorpayAdapter (deterministic)
│   ├── billing-notification.port.ts    #   trial/dunning event seam (016) — no-op default
│   ├── billing-trial.sweeper.ts        #   server-authoritative trial/period/grant transitions
│   ├── limits/                         #   real adapters for the 4 FROZEN ports
│   │   ├── plan-limits.adapter.ts              (implements PlanLimitsPort — 002)
│   │   ├── room-capacity.adapter.ts            (implements RoomCapacityPort — 003)
│   │   ├── media-capacity.adapter.ts           (implements MediaCapacityPort — 004)
│   │   └── file-plan-limits.adapter.ts         (implements FilePlanLimitsPort — 010)
│   ├── billing-events.ts               #   typed billing audit-event constructors
│   ├── dto/                            #   class-validator DTOs (+ @ApiProperty types)
│   └── *.spec.ts                       #   webhook, trial, entitlement, seam, matrix tests
├── audit/audit-recorder.service.ts     # + BILLING_ACTIONS in KNOWN_ACTIONS allow-list
├── config/env.ts                       # + RAZORPAY_* (mock-mode), TRIAL_DEFAULT_DAYS,
│                                       #   PAST_DUE_GRACE_DAYS, GST_RATE_PERCENT, BILLING_CURRENCY,
│                                       #   BILLING_TRIAL_SWEEP_ENABLED, WEBHOOK_SIGNING_SECRET
├── meetings/meetings.module.ts         # repoint PLAN_LIMITS_PORT → billing plan-limits.adapter
├── lobby/lobby.module.ts               # repoint ROOM_CAPACITY_PORT → billing room-capacity.adapter
├── media/media.module.ts               # repoint MEDIA_CAPACITY_PORT → billing media-capacity.adapter
├── files/files.module.ts              # repoint FILE_PLAN_LIMITS_PORT → billing file-plan-limits.adapter
└── app.module.ts                       # register BillingModule

apps/admin/src/
├── components/admin-shell.tsx          # nav billing link ALREADY present (014 seam) — unchanged
├── hooks/                              # + use-subscription, use-seats, use-add-ons,
│                                       #   use-invoices, use-entitlements, use-plans
├── pages/billing/index.tsx            # POPULATE the seam (was placeholder): plan/seat mgmt,
│                                       #   trial status, add-on toggles, invoice list/download
├── locales/{en,hi}.ts                  # + billing strings (currency/GST labels)
└── test/ + *.test.tsx                  # component tests; MSW handlers incl. webhook-driven state

apps/web/src/
├── pages/billing/                      # NEW — owner self-serve plan/seat/invoice surfaces
├── hooks/                              # + the same billing hooks (owner scope)
├── locales/{en,hi}.ts                  # + billing strings
└── test/ + *.test.tsx                  # component tests; MSW handlers
```

**Structure Decision**: **Web app in the existing pnpm monorepo.** All work is
**additive** and matches the established conventions exactly: a new `apps/api/src/
billing/` module (a 009/014 SIBLING), which **exports the four real plan-limit
adapters bound to their frozen port symbols** so the four consuming modules **repoint**
their bindings via the proven `useExisting`/cross-module-import pattern (002→011
templates, 014 retention) — each port **interface and each consuming feature's
enforcement is UNCHANGED**. Additive Prisma models + a single migration + one
append-only-invoice trigger in `migrations-extra`; shared RBAC/audit additions in
`packages/shared`; the populated billing seam page in `apps/admin` and new owner
surfaces in `apps/web`. No existing module, model, or port interface is rewritten.

## Phase 0 — Outline & Research

Complete → [research.md](./research.md). Every `/speckit.clarify` focus item (C1–C8 as
recorded in spec §Clarifications) is resolved to a concrete implementation seam, plus
the technical unknowns (processor-port + mock-adapter design, the four-port repoint
wiring, the trial/period/grant sweeper, webhook validation + exactly-once, the
entitlement resolution algorithm incl. past-due grace policy, GST/tax simplification,
invoice immutability, DTO/OpenAPI/client, frontend hooks/MSW/i18n/a11y). All "NEEDS
CLARIFICATION" are resolved; no open unknowns remain.

## Phase 1 — Design & Contracts

Complete → [data-model.md](./data-model.md), [contracts/](./contracts/),
[quickstart.md](./quickstart.md). Agent context (`CLAUDE.md`) plan reference updated to
point at this plan. Post-design Constitution re-check: **PASS** (the design adds no new
boundary that violates an Article; the audit-emit exception is the existing recorded
one; the inbound-webhook boundary is Zod-validated per Article XVII).

### Deferred dependencies (carried from the spec's recorded Assumptions)

- **Notification / dunning DELIVERY** (feature **016**, not yet built) — this feature
  defines the trial-ending / payment-failure / receipt **triggers and events** and
  exposes them via a **`BillingNotificationPort` with a safe no-op/logging default**.
  It does **not** send email/SMS. The audit of each transition is emitted by the
  sweeper/handler itself (not the notification adapter), so it is exactly-once
  regardless of the bound adapter (the 002 `NotificationPort` precedent).
- **Revenue analytics & reporting** (feature **018**) — reads the commercial records
  (subscriptions, invoices) later; **not built here**. No analytics aggregation is
  authored.
- **Usage metering / overage / reseller licensing** — **V2** (documented, not built).
  The entitlement/record model is designed so per-session/minute/GB metering and
  org-level licensing attach **without a reshape** (an additive `UsageRecord`/meter
  table + an additive entitlement key; no change to the four ports or the resolution
  contract).
- **Live payment processing** — the processor runs in **test/mock mode** only; the
  `PaymentProcessorPort` interface does not change when live mode is enabled later
  (an operational step, not a code reshape).
- **Detailed tax engine / multi-jurisdiction tax** — out of scope; invoices **note
  India GST/tax fields** with a **documented simplification** (a flat configurable
  `GST_RATE_PERCENT`); a real tax engine is a later concern.

### Owned seams FILLED now (build-order obligation — with proof tests)

- The **four plan-limit ports** (002 `PlanLimitsPort`, 003 `RoomCapacityPort`, 004
  `MediaCapacityPort`, 010 `FilePlanLimitsPort`) — replaced with subscription-backed
  adapters; the interfaces are **unchanged**; a per-feature test proves each consuming
  feature's limit decision now reflects the org's configured plan value through its
  **existing seam**, plus an interface-unchanged assertion, plus the documented
  **safe permissive default when no plan is configured** (SC-002/SC-003).
- **Entitlement resolution** — the `EntitlementService` other features query; a test
  proves a premium/compliance capability is **entitled** on a plan/add-on that grants
  it and **gated** on one that does not, and **not entitled** pre-billing (SC-003).
- **The feature-014 billing-settings console seam** — the placeholder page is
  **populated** (plan/seat management, trial status, add-on toggles, invoice
  list/download) within the console shell, without reshaping it; a test proves the
  seam is filled (SC-014).

## Phase 2 — Task Planning Approach (described, NOT executed here)

`/speckit.tasks` will derive a dependency-ordered `tasks.md` from these artifacts.
Expected shape:

1. **Schema & shared first** — add the additive models + enums + relations
   (migration) + the `Invoice` append-only trigger (`migrations-extra`); add
   `billing:read` to `packages/shared/rbac.ts` (Owner/Admin/Auditor; assert Auditor
   read-only via the matrix test) — `billing:manage` is already present; add
   `BILLING_ACTIONS` to `packages/shared/audit.ts`; register them in the recorder
   allow-list; add the shared entitlement keys + the Zod webhook schema in
   `packages/shared/billing.ts`; add the billing env vars.
2. **Owned API, contract-first** — `Plan` catalog (seed) + `plans` read;
   `Subscription` service/controller/DTOs (plan change + status/period);
   `Seats` (count + seat-floor validation + temporary grants); `AddOns`
   (enable/disable); `Invoices` (immutable read + GST fields); `EntitlementService` +
   `entitlements` read; the `PaymentProcessorPort` + deterministic mock adapter; the
   `webhooks` controller/service (Zod-validate → dedupe → apply → audit). Emit
   OpenAPI; regenerate `@repo/api-client`.
3. **Server-authoritative transitions** — the `billing-trial.sweeper.ts`
   (trial convert/lapse, period rollover, grant expiry) via `FOR UPDATE SKIP LOCKED` +
   guarded `updateMany` + heartbeat; idempotency + missed-tick tests.
4. **Fill the seams** — the four plan-limit adapters; export them bound to the frozen
   port symbols from `BillingModule`; repoint each consuming module's binding
   (`useExisting`/import); add the four per-feature seam proof tests + the
   interface-unchanged + no-plan-default assertions; populate the 014 console seam
   page (proof test).
5. **Frontend (can start against MSW)** — hooks + pages (plan/seat management, trial
   status, add-on toggles, invoice list/download) in `apps/admin` (fill the seam) and
   `apps/web` (owner self-serve); en+hi strings (currency/GST); component tests; MSW
   handlers per surface **including webhook-driven state**.
6. **Cross-cutting tests** — webhook validation/idempotency/staleness/malformed;
   trial convert/lapse/idempotency; entitlement gating; no-card-data + log-redaction
   negative; authorization matrix (Auditor read-only everywhere); tenant-isolation
   suite across **every** billing surface; audit-completeness (no unaudited path).

Ordering honors: schema/shared → API+contract → transitions → seam-fill+proofs →
frontend → cross-cutting; tests accompany each acceptance criterion (Article XV).
[P]-parallelizable where files don't collide (e.g. the four limit adapters, the
independent pages).

## Complexity Tracking

> No Constitution violations — this section is intentionally empty. The audit-emit
> approach reuses the **existing** recorded exception (the shared `AuditPort` emit
> pattern hash-chained by 009); no new exception is introduced, and no Article is
> deviated from.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| _(none)_  | —          | —                                    |
