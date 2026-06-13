# Tasks: Billing & Subscriptions — Plans, Seats, Trials, Invoices & Entitlements

**Input**: Design documents from `specs/015-billing/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `015-billing`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance criterion
non-optional, and the constitution **names billing a highest-coverage critical path**; the feature carries **four P1
critical paths** (US1 self-serve, US2 entitlement enforcement, US3 trial transitions, US5 webhooks). The template's
"tests optional" rule is overridden. The highest-coverage critical paths carry **negatives**:
**(a)** the **inbound webhook** — valid-apply, **duplicate/replay** (not double-applied via the unique `(processor,
eventId)` row), **stale/out-of-order** (`409 WEBHOOK_STALE_EVENT`, newer state intact), **malformed** + **bad-signature**
(`400 WEBHOOK_VALIDATION_FAILED`, rejected before billing logic runs), **unmappable** (`404`), and a **no-card-data +
log-redaction** negative — all at the mock-processor **port boundary**, no live call (SC-006/SC-007/FR-017…FR-021);
**(b)** the **plan-limit VALUE flowing through the four FROZEN seams** — setting the org's plan makes 002's
`PlanLimitsPort` / 003's `RoomCapacityPort` / 004's `MediaCapacityPort` / 010's `FilePlanLimitsPort` return the org's
plan value through the **unchanged** interface; an **interface-unchanged** assertion per port; the **no-plan
safe-permissive default** (unbounded) per port; the over-limit action stays rejected **by the consuming feature**
(SC-002/SC-003/FR-012…FR-014); **(c)** the **trial/period/grant transitions** — convert (plan+payment present), lapse
(else), period rollover, temporary-grant expiry, all **server-decided** + **idempotent** (a re-fire does not
double-apply) + **"system"** actor + a **heartbeat/missed-tick** assertion (SC-004/SC-005/FR-004…FR-006/FR-009); and
**(d)** **entitlement gating** — a premium/compliance gate is **entitled** on a plan/add-on that grants it and
**not entitled** otherwise (default-deny), with the **past-due grace** policy (grace retains, beyond-grace withdraws)
and the **no-plan** case (numeric unbounded, premium not entitled) (SC-003/FR-015/FR-016). Plus the **self-serve**
plan/seat path updates entitlements + **seat-floor** rejection (`409 SEAT_FLOOR_BREACH`, SC-001/SC-013/FR-007/FR-010),
**add-ons** extend/revert + catalog quote inputs (SC-009/FR-011), **invoices** list/download + GST fields +
**immutability** across a later change (SC-008/FR-022…FR-024), **every** billing write/transition/applied-event is
**audited with no unaudited path** (SC-010/FR-027), authorization is **default-deny with the Auditor read-only
everywhere** (SC-011/FR-028), **zero cross-organization exposure** across every billing surface (SC-012/FR-029), the
**console billing seam (014) is FILLED, not reshaped** (SC-014/FR-025/FR-026), and every surface is **WCAG 2.2 AA +
i18n (en+hi, INR currency / GST formatting)** (SC-015/FR-031). Within each user-story phase the API test tasks come
**first** and MUST fail before the implementation tasks make them pass. The pure tests (the `EntitlementService.resolve`
status-policy algorithm, the webhook Zod schema, the seat-floor/downgrade-clamp predicate, the mock-adapter HMAC) are
**unit** tests (no HTTP, no DB); everything else is integration over a booted Nest app (the 001–014
`apps/api/test/helpers.ts` pattern) against the dev Postgres
(`DATABASE_URL` → `postgresql://videomeet:videomeet@localhost:5434/videomeet`). **No live processor call in any test**
— the `PaymentProcessorPort` is the deterministic `MockRazorpayAdapter`, mocked/invoked at the port boundary; the
`BillingTrialSweeper` `@Cron` is **OFF in tests** (`BILLING_TRIAL_SWEEP_ENABLED=false`) — tests invoke `sweep()`
**directly** (Article X, server-authoritative, timing-independent). The TEST gate runs package suites **sequentially**
(`pnpm -r --workspace-concurrency=1 test`).

**Organization**: Tasks are grouped by user story (US1–US7 from spec.md) so each story is an independently
implementable, independently testable increment. **US7 (the console billing seam is POPULATED within the 014 shell,
not reshaped) owns no backend endpoint of its own** — it is a composition/seam *guarantee*, delivered by the frontend
seam-fill + nav tasks (the `apps/admin` billing page) and proven by the cross-cutting console-seam-fill test, rather
than a standalone backend phase. **This feature is ADDITIVE — a new `apps/api/src/billing/` module + nine additive
Prisma models + one `migrations-extra` append-only-`Invoice` trigger + the populated `apps/admin` billing page + new
`apps/web` owner surfaces.** Per the feature-specific standing decisions it has **two jobs**: it **OWNS** the commercial
state (plan/tier catalog + entitlement definitions, the per-org subscription + status/period/trial, seats +
temporary/seasonal grants, add-ons, invoices, the plan-limit VALUES, the entitlement resolution, server-authoritative
trial/period transitions, validated + idempotent webhook handling) and it **FILLS** the four plan-limit seams (002
`PlanLimitsPort`, 003 `RoomCapacityPort`, 004 `MediaCapacityPort`, 010 `FilePlanLimitsPort`) + the feature-014
billing-settings console seam. It **REUSES — does not duplicate**: the existing `AuditRecorder` (009, the **frozen**
`AuditPort` — emit through it in-tx, never a parallel store), the existing `billing:manage` permission (already
Owner-only + in `MUTATING_PERMISSIONS` + `PRIVILEGED_PERMISSIONS`/MFA-gated), the `@OrgScoped` + `@RequirePermission` +
`TenantPrismaService` + privileged-MFA-gate pattern (001/RBAC), the `AppException` typed-error envelope +
`CursorPaginationQueryDto`, the four **frozen** plan-limit ports (002/003/004/010 — the **binding** is repointed via the
proven `useExisting` exporter-sub-module pattern the 014 `AdminRetentionModule` / 011 `TemplatesModule` use; **no
interface, no consuming-feature enforcement changes**), the `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded
`updateMany` + heartbeat sweeper primitive (the 002 `ReminderSweeper` / 001 `InvitationExpirySweeper` precedent), the
`migrations-extra/append_only.sql` immutability primitive (the `audit_log` / `consent_record` triggers), and the
existing `apps/admin` MSW + `@repo/api-client` + react-i18next (en+hi) test layer.

**This feature FILLS the four plan-limit seams 002/003/004/010 left with safe defaults (build-order obligation — with
proof tests).** Per the orchestrator's owned-capability rule it **REPLACES the unbounded-default binding with the real
org-backed adapter** for each of `PLAN_LIMITS_PORT` (meetings 002), `ROOM_CAPACITY_PORT` (lobby 003),
`MEDIA_CAPACITY_PORT` (media 004), and `FILE_PLAN_LIMITS_PORT` (files 010) — each port's **interface is unchanged**
(`PlanLimitsPort.getLimits` / `RoomCapacityPort.capacityFor` / `MediaCapacityPort.capacityFor` /
`FilePlanLimitsPort.limitsFor`) and each consuming feature's **enforcement is unchanged** (the feature that owns the
action's lifecycle still rejects the over-limit create/join/upload). The default adapters
(`UnlimitedPlanLimitsAdapter` / `UnlimitedRoomCapacityAdapter` / `UnlimitedMediaCapacityAdapter` /
`DefaultFilePlanLimitsAdapter`) STAY in the codebase as the documented no-plan fallback the billing adapter delegates
to. Proven by the **four per-feature seam-consumption tests** (each drives the consuming feature's limit decision
through its **unchanged** port and asserts it reflects the org's plan value) + an **interface-unchanged** assertion +
the **no-plan safe default** (SC-002/SC-003). It also fills the **feature-014 billing-settings console seam** (the
placeholder page) — proven by the console-seam-fill test (SC-014).

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7 — present only on the per-story phase tasks (Phases 3–9); Setup / Foundational / Frontend /
  Cross-cutting carry none, except the consolidated frontend tasks, which are tagged by the story whose surface they
  implement. **US7 (console seam fill) carries no backend `[US7]` tag** — it owns no backend endpoint; its guarantee is
  delivered by the frontend seam-fill task and proven by the cross-cutting console-seam-fill test (T065, with the UI assertion in T060), as noted in
  Organization above.
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): **schema/shared → owned API (contract-first) →
  emit OpenAPI + regenerate `@repo/api-client` → seam-fill + proofs → frontend → cross-cutting.** The owned read/write
  endpoints land across the backend phases; the client is regenerated **once** after the last contract-changing backend
  phase (before the frontend phase) so the SPA surfaces consume a stable contract. The four plan-limit-binding swaps
  change **no** HTTP contract (the ports are TypeScript interfaces, not routes) — they carry no client-regen step.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's RBAC read permission, audit actions, shared entitlement types + the Zod webhook schema,
the billing env vars, and the schema additions (models + enums + migration + the `Invoice` append-only trigger) that
**every** user story depends on. **No new runtime dependency is introduced** — the audit emit is the existing 009
`AuditRecorder`, the tenant client + guard + MFA gate are the existing 001/RBAC stack, the sweeper is `@nestjs/schedule`
(already used by 001/002), and the read/write surfaces reuse the existing NestJS + `@nestjs/swagger` + `@repo/api-client`
+ MSW stack. `billing:manage` is **already present** — only `billing:read` is added.

### Shared RBAC + audit catalog + billing types (`packages/shared`)

- [X] T001 [P] Add the new **`billing:read`** permission to `PERMISSIONS` in `packages/shared/src/rbac.ts` in a clearly-headed "Feature 015 — billing" block, exactly per [contracts/README.md](./contracts/README.md) "Permissions used / added". Grant it in `ROLE_PERMISSIONS` to **OWNER, ADMIN, AUDITOR** (the read companion, mirroring `audit:read` / `retention:read`). **`billing:manage` is already present** (Owner-only; already in `MUTATING_PERMISSIONS` + `PRIVILEGED_PERMISSIONS`) — do **not** re-add it and do **not** change its holders. Add `billing:read` to **neither** `MUTATING_PERMISSIONS` **nor** `PRIVILEGED_PERMISSIONS` (the Auditor-read-only invariant — the read is never a write, never MFA-gated). Additive only — no existing cell changed.
- [X] T002 [P] Extend the shared **audit catalog** `packages/shared/src/audit.ts` with a new `BILLING_ACTIONS` const block (mirroring `TEMPLATE_ACTIONS` / `ADMIN_ACTIONS` at L353/L433) per plan §Project Structure (`audit.ts`) + the contracts: `subscription.plan_changed`, `subscription.trial_converted`, `subscription.trial_lapsed`, `period.rolled_over`, `seat.count_changed`, `seat.grant_placed`, `seat.grant_expired`, `addon.enabled`, `addon.disabled`, `payment.event_applied`, `payment.event_rejected` (facts/ids/before-after only — **never** a card number, token, or secret). Export `BILLING_ACTIONS` + the `BillingAction` union type.
- [X] T003 [P] Add the shared billing types + the Zod webhook schema in a **new** file `packages/shared/src/billing.ts` per data-model §8 + [contracts/webhooks.md](./contracts/webhooks.md): export `OrgNumericLimits` + `OrgEntitlements` interfaces (the resolution shape the API returns + the four adapters read), the entitlement **feature-gate key** type/constants (e.g. `recording`, `attendance_certificates`, `compliance_pack`, `legal_hold`, `branding`), the `PlanEntitlements` JSON shape (`{ limits, features }`), and `webhookEventSchema` (Zod — `{ id, type, created_at, payload }`, the processor-agnostic normalized event) consumed by the API webhook handler. No `any`; `verbatimModuleSyntax`-friendly type-only re-exports.
- [X] T004 [P] Surface the new exports from the barrel `packages/shared/src/index.ts`: re-export `BILLING_ACTIONS` + `type BillingAction` from `./audit.js`; re-export the billing types + `webhookEventSchema` + the feature-gate keys from `./billing.js` (the new `Permission` member `billing:read` rides the existing `PERMISSIONS`/`Permission` re-export — no new symbol there). Confirm `pnpm --filter @repo/shared typecheck` stays green.

### Shared matrix test (the Auditor read-only guarantee) + recorder allow-list

- [X] T005 [P] Register `BILLING_ACTIONS` in the recorder allow-list `apps/api/src/audit/audit-recorder.service.ts`: add `BILLING_ACTIONS` to the imports from `@repo/shared` and spread `...BILLING_ACTIONS` into the `KNOWN_ACTIONS` set (the taxonomy gate — an unknown action throws "Unknown audit action" at emit, so every `billing.*` / `subscription.*` / `seat.*` / `addon.*` / `payment.*` / `period.*` action a service/sweeper/webhook emits in-tx must be known, else the write fails → **no unaudited path**, FR-027/SC-010). Additive — no existing catalog entry touched.
- [X] T006 [P] Extend the RBAC matrix test `packages/shared/src/rbac.test.ts` (the 001 matrix encoder, which already asserts AUDITOR holds zero `MUTATING_PERMISSIONS` and that `PRIVILEGED_PERMISSIONS` covers exactly the Owner/Admin-only mutating rows): add `billing:read` → `['OWNER','ADMIN','AUDITOR']` to the `EXPECTED_MATRIX` row map (`Record<Permission, readonly OrgRole[]>`). **Ordering note:** because `EXPECTED_MATRIX` is typed `Record<Permission, …>`, adding `billing:read` to the `Permission` union in T001 makes `@repo/shared` **fail typecheck** until this map is completed — so T006 lands **with/after T001** (same Setup phase, same package; the `[P]` flag still holds against *other* packages' Setup tasks, but T001→T006 within `@repo/shared` is a hard intra-package dependency). The existing "AUDITOR holds none of `MUTATING_PERMISSIONS`" assertion then **automatically** proves the Auditor cannot perform any billing write (SC-011); `billing:manage` (already Owner-only + privileged) is already covered. This is the canonical place SC-011's matrix guarantee is pinned (the per-route 403 is exercised in the cross-cutting suite, T062).

### API env (billing config — mock mode, trial/grace/GST)

- [X] T007 [P] Add the billing env vars to `apps/api/src/config/env.ts` `envSchema` + the `ApiEnv` interface + the `loadApiEnv` mapping (the boundary-validation rule, Article XVII; mirrors the existing retention/notification env entries), with safe defaults so dev/test work with none set, exactly as 001–014 + [quickstart.md](./quickstart.md): `RAZORPAY_MODE` (default `mock`), `WEBHOOK_SIGNING_SECRET` (mock HMAC secret; a dev default), `TRIAL_DEFAULT_DAYS` (`z.coerce.number().int().min(0)`, default `14`), `PAST_DUE_GRACE_DAYS` (default `7`), `GST_RATE_PERCENT` (default `18`), `BILLING_CURRENCY` (default `INR`), `BILLING_TRIAL_SWEEP_ENABLED` (`z.coerce.boolean()` / string-flag, default `false` — the `@Cron` is OFF in dev/test). Add the matching `readonly` `ApiEnv` fields + mapping. Document them in `apps/api/.env.example` with the safe defaults.

### Database schema, migration & invoice immutability (`packages/database`)

- [X] T008 Add the nine additive models + seven enums to `packages/database/prisma/schema.prisma` exactly per [data-model.md](./data-model.md) §1–§7: enums `SubscriptionStatus`, `BillingInterval`, `SeatGrantType`, `SeatGrantStatus`, `AddOnStatus`, `InvoiceStatus`, `PaymentEventType`; models `Plan`, `AddOn` (platform-level reference, **no** `organizationId`), `Subscription` (1:1 org via `organizationId @unique`; `processorSubscriptionRef @unique`; sweeper indexes `@@index([status, trialEndsAt])`, `@@index([status, currentPeriodEnd])`), `SeatGrant` (`@@index([status, expiresAt])`), `SubscriptionAddOn` (`@@unique([subscriptionId, addOnId, status])`), `Invoice` (`invoiceNumber @unique`; amounts as integer **minor units / paise**), `InvoiceLineItem`, `PaymentMethodRef` (token/ref + brand/last4 hint only — **never** raw card data), `ProcessedWebhookEvent` (`@@unique([processor, eventId])` — the exactly-once primitive). Add the **additive** `Organization` back-relations per §7 (`subscription Subscription?`, `seatGrants`, `subscriptionAddOns`, `invoices`, `paymentMethods`). **Alter no existing model field.**
- [X] T009 Generate the single additive migration: `pnpm --filter @repo/database migrate:dev -- --name billing` (requires `$env:DATABASE_URL` → dev DB). Confirm the generated SQL under `packages/database/prisma/migrations/<ts>_billing/` adds only the new tables/enums/indexes + the `Organization` FK back-relations and **alters no existing column**. (depends on T008)
- [X] T010 Add the `Invoice` **append-only trigger** to `packages/database/prisma/migrations-extra/append_only.sql` — a Postgres trigger that raises on `UPDATE`/`DELETE` of an `ISSUED`/`PAID`/`VOID` invoice row (DRAFT assembly allowed pre-finalize), mirroring the existing `audit_log` / `consent_record` append-only triggers in that file (data-model §5 / research B5; FR-023). Apply it the same way the repo applies the existing extra triggers (documented in `packages/database` README / migrate flow). (depends on T009)
- [X] T011 [P] Add the idempotent **catalog seed** (upsert by `key`) — a free/starter `Plan`, at least one paid `Plan`, one vertical-oriented `Plan` (e.g. `therapy_pro` per [contracts/plans.md](./contracts/plans.md)), plus a `compliance_pack` + `recording_storage` `AddOn` with the `entitlements` JSON (`{ limits, features }`) — in the repo's seed location (e.g. `packages/database/prisma/seed.ts` or a billing seed module the API/tests call) so the catalog/quote + entitlement + seam tests have data. Idempotent (re-running upserts, never duplicates). (depends on T008)

### API test helpers (REST wrappers + direct seeders)

- [X] T012 [P] Add `apps/api/test/billing-helpers.ts` (mirroring `apps/api/test/admin-helpers.ts`): REST wrappers for every owned surface (`getSubscription`, `putPlan`, `getSeats`, `putSeats`, `postSeatGrant`, `deleteSeatGrant`, `getAddOns`, `putAddOn`, `getInvoices`, `getInvoice`, `getEntitlements`, `getPlans`, `postWebhook`) + small **direct-seed** helpers (seed a `Subscription` on a given plan/status with a `trialEndsAt`/`currentPeriodEnd`/`pastDueSince`, seed an `ACTIVE`/expiring `SeatGrant`, attach a `PaymentMethodRef`, build a signed mock webhook payload via the mock adapter) so the trial/seam/webhook proofs can stage rows without driving brittle full flows. Reuse the 001–014 `helpers.ts` `Harness`/`TestOrg`/`api` primitives. (no behavior dependency — can be authored alongside Phase 1)

**Checkpoint**: The shared `billing:read` permission + `BILLING_ACTIONS` + the shared billing types/Zod schema exist and
are matrix-pinned (Auditor read-only); the recorder allow-list knows the billing actions; the env vars + the nine
models + the migration + the `Invoice` append-only trigger + the catalog seed are in place. **No user-story work may
begin until this phase is complete.**

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Stand up the `BillingModule` skeleton, the payment-processor + notification ports, the error codes, and the
`EntitlementService` core that US1–US7 all build on. **⚠️ CRITICAL — no user story can be implemented until this phase
is complete** (every controller/service/sweeper/adapter is registered here; the entitlement resolution is the single
read every other surface and the four seam adapters call).

- [X] T013 Add the new billing error codes to the 001 error-code catalog `apps/api/src/common/error-codes.ts` exactly per [contracts/errors.md](./contracts/errors.md): `WEBHOOK_VALIDATION_FAILED` (400), `PLAN_NOT_SELECTABLE` (409), `SEAT_FLOOR_BREACH` (409), `INVALID_SUBSCRIPTION_STATE` (409), `ADDON_STATE_CONFLICT` (409), `SEAT_GRANT_STATE_CONFLICT` (409), `WEBHOOK_STALE_EVENT` (409). Reuse the existing `VALIDATION_FAILED` / `PERMISSION_DENIED` / `MFA_ENROLLMENT_REQUIRED` / `NOT_FOUND` / `INTERNAL_ERROR` codes (additive only).
- [X] T014 [P] Define the `PaymentProcessorPort` + the deterministic `MockRazorpayAdapter` in `apps/api/src/billing/payment-processor.port.ts` per research B1: `createOrder` / `createSubscription` / `attachPaymentMethod` → `PaymentMethodRef` shape / `verifyWebhookSignature(rawBody, signatureHeader) → boolean` (deterministic HMAC-SHA256 over the raw body with `WEBHOOK_SIGNING_SECRET`) / `parseWebhookEvent(rawBody) → ProcessorEvent`. The mock returns deterministic `mock_order_*` / `mock_sub_*` / `tok_*` ids and computes a verifiable signature — **no live call, no vendor SDK**. Export the `PAYMENT_PROCESSOR_PORT` symbol + the mock adapter (the binding; live-mode is a later operational swap with no interface change).
- [X] T015 [P] Define the `BillingNotificationPort` + a safe **no-op/logging** default adapter in `apps/api/src/billing/billing-notification.port.ts` (the 016 deferred-dependency seam — trial-ending / payment-failure / receipt **triggers/events**; the sweeper/handler audits the transition itself, so exactly-once is independent of the bound adapter — the 002 `NotificationPort` precedent). Export the `BILLING_NOTIFICATION_PORT` symbol + the no-op default. **This feature does not send email/SMS** (FR-030).
- [X] T016 [P] Add the typed billing audit-event constructors in `apps/api/src/billing/billing-events.ts` (mirroring `apps/api/src/audit/file-events.ts` / the 014 admin events): one constructor per `BILLING_ACTIONS` member returning the `{ action, targetType, targetId, before?, after?, correlationId, actorType }` shape the `AuditRecorder` consumes, carrying **facts/ids/before-after only** (changed fields), **never** a card number/token/secret/raw amount in a redaction-forbidden field. Server-driven transitions use `actorType: 'SYSTEM'` ("system" actor).
- [X] T017 Implement the `EntitlementService` core in `apps/api/src/billing/entitlement.service.ts` per research B4 + data-model §8 + [contracts/entitlements.md](./contracts/entitlements.md): `resolve(orgId) → OrgEntitlements` loads the org `Subscription` (+ `Plan`), enabled `SubscriptionAddOn`s, and **ACTIVE** `SeatGrant`s via the request-scoped `TenantPrismaService`, then applies the **status policy** (`TRIALING`/`ACTIVE` → full plan; `PAST_DUE` within grace [`pastDueSince + PAST_DUE_GRACE_DAYS`] → full; `PAST_DUE` beyond grace / `LAPSED` / `CANCELLED` → free-tier-or-none; **no subscription row** → `status='NONE'`, numeric limits all `null` [safe-permissive], `features` empty [default-deny]); computes `seatAllowance = base seats + Σ(ACTIVE grant seats)`; unions plan ∪ add-on feature gates; exposes the per-capability helpers `isEntitled(orgId, featureKey) → boolean` (default-deny) and `limit(orgId, key) → number | null`. Org-scoped; resolve-on-read (no derived store). This is the single method the four seam adapters + the `entitlements` GET + any other feature call.
- [X] T018 Create the `BillingModule` skeleton `apps/api/src/billing/billing.module.ts` (a 009/014 sibling) importing **only** `RbacModule` (TenantPrismaService) + `AuthModule` (TokenService) + `AuditModule` (AuditRecorder) — **never** a consuming module (acyclic; research B2) — and registering the providers added across Phases 2–8 (`EntitlementService`, the processor + notification ports, the typed-event constructors) + (in T035) the four seam adapters bound to their frozen port symbols. Register `BillingModule` in `apps/api/src/app.module.ts`. (depends on T013–T017)

**Checkpoint**: `BillingModule` boots; `EntitlementService.resolve` returns a correct `OrgEntitlements` for every status
incl. `NONE`; the processor/notification ports + error codes + typed events exist. User-story phases can now proceed.

---

## Phase 3: User Story 1 — Owner self-serves a plan and seats (Priority: P1) 🎯 MVP

**Goal**: An Owner changes the org's plan and adds/removes seats (incl. temporary/seasonal grants) self-serve;
entitlements update accordingly; every change is audited; non-finance roles + the Auditor are denied; all org-scoped.

**Independent Test**: As Owner, `PUT .../subscription/plan` + `PUT .../seats` → the resolved seat allowance + plan
limits + feature gates reflect the new plan/seats (entitlements update); a Host/Assistant/Participant + the read-only
Auditor are **denied** (recorded); every change is **audited** (actor, before/after, time); another org's plan/seats are
unaffected and invisible.

### Tests for US1 (write FIRST; MUST fail before implementation) ⚠️

- [X] T019 [P] [US1] API test `apps/api/test/us1-subscription-plan-change.spec.ts` (SC-001/FR-003): as Owner, `PUT /orgs/:orgId/billing/subscription/plan { planKey }` reflects the new plan; the `entitlements` GET + a numeric limit + a feature gate change after the PUT (entitlement-update proof); a `subscription.plan_changed` audit event (oldValue/newValue `{ planKey }`, actor, correlation id) is written **in the same transaction**; a downgrade the org exceeds is **accepted** with a `downgradeNotice` (clamp-forward, FR-007) and does **not** alter existing data; an unknown `planKey` → `404`; a retired plan → `409 PLAN_NOT_SELECTABLE`; an `Idempotency-Key` de-dupes a retried submit.
- [X] T020 [P] [US1] API test `apps/api/test/us1-seats.spec.ts` (SC-001/SC-013/FR-008…FR-010): as Owner, `PUT /orgs/:orgId/billing/seats { seats }` updates the allowance + audits `seat.count_changed`; a reduction whose resulting **allowance < active-member count** is **rejected → 409 SEAT_FLOOR_BREACH** with a clear (localized) explanation and **nothing changes** (never silently de-provisioning a member); `seats < 1` → `400`; `POST .../seats/grants` places a TEMPORARY grant (audits `seat.grant_placed`, `201`); a past `expiresAt` / `seats < 1` → `400`; `DELETE .../seats/grants/:grantId` revokes an ACTIVE grant (audits `seat.grant_expired` with `newValue.status=REVOKED`); revoking an already EXPIRED/REVOKED grant → `409 SEAT_GRANT_STATE_CONFLICT`; a revocation that would breach the seat floor → `409 SEAT_FLOOR_BREACH`.
- [X] T021 [P] [US1] Authorization + tenant-isolation test `apps/api/test/us1-authz-tenant.spec.ts` (SC-001/SC-011/SC-012/FR-028/FR-029): a Host/Assistant/Participant calling any US1 write → `403 PERMISSION_DENIED` (recorded `access.denied`); the read-only **Auditor** calling any US1 write → `403` (recorded), but `GET .../subscription` / `.../seats` succeed; an Owner/Admin without MFA on a `billing:manage` write → `403 MFA_ENROLLMENT_REQUIRED`; a foreign-org `:orgId` on every US1 route → `404 NOT_FOUND` (cross-org plan/seats invisible + unaffected).

### Implementation for US1

- [X] T022 [US1] Add the US1 DTOs in `apps/api/src/billing/dto/` (`change-plan.dto.ts` `{ planKey }`, `update-seats.dto.ts` `{ seats }`, `create-seat-grant.dto.ts` `{ seats, expiresAt, reason? }`) with `class-validator` + explicit `@ApiProperty({ type })` (the tsx/esbuild no-decorator-metadata gotcha). (depends on T018)
- [X] T023 [US1] Implement `SubscriptionService` in `apps/api/src/billing/subscription.service.ts`: read the subscription (synthesizing the `NONE` view when no row exists, per [contracts/subscription.md](./contracts/subscription.md)); `changePlan(orgId, planKey)` — validate the plan exists + is selectable (`409 PLAN_NOT_SELECTABLE` on retired), enforce the seat floor on a downgrade (`409 SEAT_FLOOR_BREACH`), compute the `downgradeNotice` when the new plan's limits are below current usage (clamp-forward, FR-007), persist via `TenantPrismaService`, and **emit `subscription.plan_changed` in the same transaction** (the write rolls back if the audit fails). The status is **never** client-settable (no status PUT). (depends on T017, T022)
- [X] T024 [US1] Implement `SeatsService` in `apps/api/src/billing/seats.service.ts`: `getSeats` (base + ACTIVE grants + `seatAllowance` + `activeMembers` from `Membership(status='ACTIVE')` via the tenant client); `updateSeats(orgId, seats)` with **seat-floor validation** against the active-member count (`409 SEAT_FLOOR_BREACH`, nothing changes); `placeGrant` (TEMPORARY, future `expiresAt`); `revokeGrant` (ACTIVE only — `409 SEAT_GRANT_STATE_CONFLICT` otherwise; seat-floor respected). Each write emits its typed `seat.*` event in-tx. (depends on T017, T022)
- [X] T025 [US1] Implement the controllers `apps/api/src/billing/subscription.controller.ts` (`GET /orgs/:orgId/billing/subscription` `@RequirePermission('billing:read')`; `PUT .../subscription/plan` `@RequirePermission('billing:manage')`) + `apps/api/src/billing/seats.controller.ts` (`GET .../seats` read; `PUT .../seats`, `POST .../seats/grants`, `DELETE .../seats/grants/:grantId` manage) — all `@OrgScoped()`, the `:orgId` bound to the actor's ACTIVE membership (foreign → 404), `@nestjs/swagger` response DTOs for the contract. (depends on T023, T024)

**Checkpoint**: US1 is independently functional — plan/seat self-serve updates entitlements, is audited, gated to
Owner/finance-capable, Auditor read-only, org-scoped. T019–T021 pass.

---

## Phase 4: User Story 2 — Plan limits enforced across the app via entitlements (Priority: P1)

**Goal**: The four earlier features that ran unbounded now consume the org's plan value through their **frozen** ports;
a premium/compliance gate is entitled only on a plan/add-on that grants it; the no-plan safe-permissive default keeps
the platform usable pre-billing; enforcement stays with each consuming feature. **This is the build-order seam fill.**

**Independent Test**: Configure an org on a known plan; each of 002's `PlanLimitsPort` / 003's `RoomCapacityPort` /
004's `MediaCapacityPort` / 010's `FilePlanLimitsPort` returns the org's plan value through its **unchanged** interface;
a premium gate is allowed on an entitling plan/add-on + gated otherwise; with **no plan configured** numeric limits are
unbounded + premium gates not entitled; an over-limit action is rejected **by the consuming feature**; entitlement
resolution is org-scoped.

### Tests for US2 (write FIRST; MUST fail before implementation) ⚠️

- [X] T026 [P] [US2] Entitlement-resolution unit test `apps/api/src/billing/entitlement.service.spec.ts` (SC-003/FR-015/FR-016): `resolve` returns full plan entitlements for `TRIALING`/`ACTIVE`; full for `PAST_DUE` **within** grace; free-tier-or-none (paid gates withdrawn) for `PAST_DUE` **beyond** grace / `LAPSED` / `CANCELLED`; `status='NONE'` + all-`null` numeric limits + empty `features` when **no subscription row**; `seatAllowance = base + Σ(ACTIVE grants)`; `isEntitled` default-denies an absent key (a pure/seeded test of the status policy).
- [X] T027 [P] [US2] Seam-consumption test `apps/api/test/us2-plan-limits-seam.spec.ts` (SC-002/FR-012/FR-014) for **002 + 010** (the `orgId`-keyed ports): with the org on a plan that sets `maxConcurrentActiveMeetings`/`maxDurationMinutes`, 002's `PLAN_LIMITS_PORT.getLimits(orgId)` returns the org's plan value (and an over-limit create is rejected **by 002's** enforcement — `PLAN_LIMIT_EXCEEDED`, unchanged); with the org on a plan that sets `fileMaxSizeBytes`, 010's `FILE_PLAN_LIMITS_PORT.limitsFor(orgId)` returns the `min(orgConfigured, plan)` ceiling (and an over-limit upload is rejected **by 010's** enforcement); with **no plan configured** each returns the documented safe-permissive default (unbounded / org-configured "no tighter limit"); plus an **interface-unchanged** assertion (the adapter satisfies the existing `PlanLimitsPort` / `FilePlanLimitsPort` type, methods + signatures identical).
- [X] T028 [P] [US2] Seam-consumption test `apps/api/test/us2-capacity-seam.spec.ts` (SC-002/FR-012/FR-014) for **003 + 004** (the `meetingId`-keyed ports): with the meeting's org on a plan that sets `maxRoomParticipants`/`maxMediaParticipants`, 003's `ROOM_CAPACITY_PORT.capacityFor(meetingId)` + 004's `MEDIA_CAPACITY_PORT.capacityFor(meetingId)` resolve the meeting → org → plan value (and the over-capacity admit/join is rejected **by 003/004's** enforcement, unchanged); with **no plan configured** each returns `null` (no cap — the documented default); plus the **interface-unchanged** assertion per port.
- [X] T029 [P] [US2] Entitlement-gate API test `apps/api/test/us2-entitlements.spec.ts` (SC-003/FR-015): `GET /orgs/:orgId/billing/entitlements` returns the resolved `{ status, seatAllowance, limits, features }`; a premium feature key (e.g. `recording`) is present on an entitling plan and **absent** (default-deny) on a non-entitling plan; the `NONE` case shows unbounded limits + empty features; foreign org → `404`.

### Implementation for US2

- [X] T030 [P] [US2] Implement `apps/api/src/billing/limits/plan-limits.adapter.ts` (`implements PlanLimitsPort`) — `getLimits(orgId)` reads `EntitlementService.resolve(orgId).limits` → `{ maxDurationMinutes, maxConcurrentActiveMeetings }`, delegating to `UnlimitedPlanLimitsAdapter`'s `null`/unbounded shape when no plan is configured. **The `PlanLimitsPort` interface in `apps/api/src/meetings/plan-limits.port.ts` is NOT touched.** (depends on T017)
- [X] T031 [P] [US2] Implement `apps/api/src/billing/limits/room-capacity.adapter.ts` (`implements RoomCapacityPort`) — `capacityFor(meetingId)` resolves the meeting's org (tenant client), then `EntitlementService.resolve(org).limits.maxRoomParticipants` (`null` = no cap / no plan). **`apps/api/src/lobby/room-capacity.port.ts` is NOT touched.** (depends on T017)
- [X] T032 [P] [US2] Implement `apps/api/src/billing/limits/media-capacity.adapter.ts` (`implements MediaCapacityPort`) — `capacityFor(meetingId)` → meeting's org → `limits.maxMediaParticipants` (`null` default). **`apps/api/src/media/media-capacity.port.ts` is NOT touched.** (depends on T017)
- [X] T033 [P] [US2] Implement `apps/api/src/billing/limits/file-plan-limits.adapter.ts` (`implements FilePlanLimitsPort`) — `limitsFor(orgId)` → `{ allowedMimeTypes: limits.fileAllowedMimeTypes ?? orgConfigured, maxSizeBytes: min(orgConfigured, limits.fileMaxSizeBytes ?? ∞) }`, delegating to `DefaultFilePlanLimitsAdapter` for the org-configured "no tighter limit" default. **`apps/api/src/files/file-plan-limits.port.ts` is NOT touched.** (depends on T017)
- [X] T034 [US2] Implement `EntitlementController` in `apps/api/src/billing/entitlements.controller.ts` (`GET /orgs/:orgId/billing/entitlements`, `@OrgScoped()` + `@RequirePermission('billing:read')`) returning the resolved `OrgEntitlements`. (depends on T017)
- [X] T035 [US2] Export the four seam adapters bound to their **frozen port symbols** from `BillingModule` (`apps/api/src/billing/billing.module.ts`): provide `PlanLimitsAdapter`/`RoomCapacityAdapter`/`MediaCapacityAdapter`/`FilePlanLimitsAdapter` + `{ provide: PLAN_LIMITS_PORT, useExisting: PlanLimitsAdapter }` (and the three others), and **export** `PLAN_LIMITS_PORT`, `ROOM_CAPACITY_PORT`, `MEDIA_CAPACITY_PORT`, `FILE_PLAN_LIMITS_PORT` (the exporter-sub-module pattern from `AdminRetentionModule`). Keep the default adapters in `providers` as the delegated no-plan fallback. (depends on T030–T033)
- [X] T036 [US2] Repoint **002** `apps/api/src/meetings/meetings.module.ts`: `import { BillingModule }`, remove the local `{ provide: PLAN_LIMITS_PORT, useClass: UnlimitedPlanLimitsAdapter }` binding, and rely on the exported symbol (or rebind `useExisting`) — the proven `TemplatesModule` repoint pattern already in this module. `meetings.service.ts` is **unchanged**. (depends on T035)
- [X] T037 [US2] Repoint **003** `apps/api/src/lobby/lobby.module.ts` (`ROOM_CAPACITY_PORT` → BillingModule's adapter), **004** `apps/api/src/media/media.module.ts` (`MEDIA_CAPACITY_PORT`), and **010** `apps/api/src/files/files.module.ts` (`FILE_PLAN_LIMITS_PORT`) the same way — import `BillingModule`, drop the local unbounded binding, rely on the exported symbol. The three consuming services + the four port interface files are **unchanged**. Confirm the import graph stays acyclic (BillingModule imports only Rbac/Auth/Audit). (depends on T035)

**Checkpoint**: Each of 002/003/004/010 consumes the org's plan value through its **unchanged** seam; premium gates are
default-deny; the no-plan default keeps the platform usable. T026–T029 pass.

---

## Phase 5: User Story 3 — A free trial converts or lapses at its end date (Priority: P1)

**Goal**: Server-authoritative, idempotent, due-time-bucketed trial conversion/lapse + period rollover + temporary-grant
expiry; "system" actor; heartbeat so a missed tick is detectable (P0); never client-decided.

**Independent Test**: Put an org on a trial with a known end, invoke `BillingTrialSweeper.sweep()` directly →
converts (plan+payment) or lapses (else); status + entitlements update; a re-run does **not** double-apply (exactly-once);
audited with a **"system"** actor; org-scoped; a heartbeat assertion proves a run logs.

### Tests for US3 (write FIRST; MUST fail before implementation) ⚠️

- [X] T038 [P] [US3] Trial-transition test `apps/api/test/us3-trial-transition.spec.ts` (SC-004/SC-005/FR-004…FR-006): seed a `TRIALING` sub with `trialEndsAt` in the past — **with** a plan + `PaymentMethodRef` → `sweep()` converts to `ACTIVE`, entitlements gained, `subscription.trial_converted` with `actorType:'SYSTEM'`; **without** → `LAPSED`, paid entitlements withdrawn, `subscription.trial_lapsed`; **re-run `sweep()`** → no double-apply (the guarded `updateMany` is exactly-once); a seeded `ACTIVE` sub with `currentPeriodEnd` past → period rollover (`period.rolled_over`, next invoice produced — links to US4); the transition is server-decided (no client route sets status); a heartbeat/structured-log assertion (missed-tick detectable, P0).
- [X] T039 [P] [US3] Grant-expiry test `apps/api/test/us3-grant-expiry.spec.ts` (SC-004/FR-009): seed an ACTIVE TEMPORARY `SeatGrant` with `expiresAt` past → `sweep()` flips it `EXPIRED`, withdraws the extra seats (the resolved `seatAllowance` drops), audits `seat.grant_expired` with a **"system"** actor; a re-run does not double-expire; an expired grant never lingers as a free entitlement; org-scoped.

### Implementation for US3

- [X] T040 [US3] Implement `BillingTrialSweeper` in `apps/api/src/billing/billing-trial.sweeper.ts` per research B3: a `@Cron` (gated by `BILLING_TRIAL_SWEEP_ENABLED`, **off in dev/test**) `sweep()` that, in one transaction, claims due rows with `SELECT … FOR UPDATE SKIP LOCKED` + performs **guarded `updateMany`** transitions — (a) `Subscription status='TRIALING' AND trialEndsAt <= now` → convert (plan + payment present) or lapse; (b) `Subscription status='ACTIVE' AND currentPeriodEnd <= now` → roll the period over (+ produce the next `Invoice` via `InvoicesService`, US4); (c) `SeatGrant status='ACTIVE' AND expiresAt <= now` → expire — each emitting its typed `*_ACTIONS` event with `actorType:'SYSTEM'` **inside the same transaction**, plus a structured **heartbeat** log every run (missed-tick = P0). Directly mirrors the 002 `ReminderSweeper` / 001 `InvitationExpirySweeper`. Register in `BillingModule`. (depends on T017, T023, and the **invoice issuer T048** for period rollover — author T048's issuer early since it has no US3 dependency; the sweeper shares the issuer helper)

**Checkpoint**: `sweep()` converts/lapses/rolls-over/expires exactly once with a "system" actor + heartbeat; never
client-decided. T038–T039 pass.

---

## Phase 6: User Story 5 — Inbound payment events validated & applied exactly once (Priority: P1)

> US5 precedes US4/US6 in build order because the webhook is a P1 critical path and US4 invoices are produced by the
> payment-succeeded / period-rollover path; US4 (P2) reads what US5/US3 produce.

**Goal**: The public processor webhook validates (signature → Zod) before any billing logic, maps to its org via the
stored `processorSubscriptionRef`, rejects stale/out-of-order events, applies valid events **exactly once** (unique
`(processor, eventId)` row in the apply tx), audits each applied/rejected event, stores **no raw card data**, redacts
financial/PII in logs.

**Independent Test**: Deliver a signed mock `payment.succeeded` → sub becomes `ACTIVE`, `payment.event_applied` audited;
re-deliver same `eventId` → `{ applied:false }` (not double-applied); older `created_at` → `409 WEBHOOK_STALE_EVENT`
(state intact); malformed / bad-signature → `400 WEBHOOK_VALIDATION_FAILED` (nothing applied); unmappable → `404`; no
stored/logged record contains a card number; org-scoped — all at the mock port boundary, no live call.

### Tests for US5 (write FIRST; MUST fail before implementation) ⚠️

- [X] T041 [P] [US5] Webhook schema unit test `apps/api/test/us5-webhook-schema.spec.ts` (SC-006/FR-019): `webhookEventSchema` (from `packages/shared/billing.ts`) accepts a well-formed event and **rejects** a malformed/extra-field payload (the boundary validation that runs before billing logic).
- [X] T042 [P] [US5] Webhook idempotency + validation API test `apps/api/test/us5-webhook.spec.ts` (SC-006/FR-017…FR-021): valid signed `PAYMENT_SUCCEEDED` → applies (sub `ACTIVE`, period set, invoice issued), `payment.event_applied` audited (`{ applied:true }`); **re-deliver same `eventId`** → `{ applied:false }`, no double-apply (the unique `(processor,eventId)` row); **older `created_at`** → `409 WEBHOOK_STALE_EVENT`, `payment.event_rejected` (reason `stale`), state intact (FR-020); **malformed** payload → `400 WEBHOOK_VALIDATION_FAILED`, nothing applied; **bad signature** → `400 WEBHOOK_VALIDATION_FAILED`; **unmappable** to an org → `404`, `payment.event_rejected` (reason `unmappable`); `PAYMENT_FAILED` → `ACTIVE→PAST_DUE` (sets `pastDueSince`); `SUBSCRIPTION_CANCELLED` → `CANCELLED`. All via the controller + mock adapter, no live call.
- [X] T043 [P] [US5] No-card-data + log-redaction negative test `apps/api/test/us5-no-card-data.spec.ts` (SC-007/FR-018): after applying a webhook carrying a payment-method token, **no stored row** (`ProcessedWebhookEvent` / `PaymentMethodRef` / audit event) contains a card number — tokens/refs only — and the operational log output contains no card number / raw token (financial/PII redacted).

### Implementation for US5

- [X] T044 [US5] Implement `WebhooksService` in `apps/api/src/billing/webhooks.service.ts` — the fail-closed pipeline per [contracts/webhooks.md](./contracts/webhooks.md): (1) `verifyWebhookSignature(rawBody, sig)` via the port → `400 WEBHOOK_VALIDATION_FAILED`; (2) `webhookEventSchema.parse` → `400` on malformed; (3) map to org via `Subscription.processorSubscriptionRef` (never a client org id) → `404` + `payment.event_rejected` if unmappable; (4) stale guard against `lastAppliedEventAt` → `409 WEBHOOK_STALE_EVENT` + `payment.event_rejected` (reason `stale`); (5) **exactly-once apply** in one tx — insert `ProcessedWebhookEvent(processor,eventId)` (duplicate → caught → `200 { applied:false }`), apply the per-type effect (status/period/payment-method), advance `lastAppliedEventAt`, issue the period invoice on `PAYMENT_SUCCEEDED`, emit `payment.event_applied` (before/after, correlation id) — all atomic. Store tokens/refs only; redact financial/PII in logs. (depends on T014, T017, and the **invoice issuer T048** for the payment-succeeded path — author T048's issuer early since it has no US5 dependency; the webhook shares the issuer helper)
- [X] T045 [US5] Implement `WebhooksController` in `apps/api/src/billing/webhooks.controller.ts` — `POST /billing/webhooks/:processor`, **public** (no session/`@OrgScoped`), reading the **raw body before parsing** so the signature is computed over the exact bytes; `:processor ∈ {razorpay}`; returns `{ received, applied, eventId }`. Register in `BillingModule`. (depends on T044)

**Checkpoint**: The webhook validates → maps → stale-guards → applies exactly once → audits; no card data; redacted
logs. T041–T043 pass.

---

## Phase 7: User Story 4 — Finance admin downloads invoices (Priority: P2)

**Goal**: Invoice list + download (plan/seats/add-ons/period + India GST fields), immutable records, read-gated to
Owner/finance-capable (Auditor read-only), org-scoped.

**Independent Test**: Drive billing activity (plan/seats/add-on/period rollover) → `GET .../invoices` lists invoices
with GST fields; `GET .../invoices/:id` downloads the full document; a past invoice is **unchanged** after a later plan
change (append-only trigger); a Host/Participant is denied; the Auditor reads but cannot change; another org's invoices
are never visible.

### Tests for US4 (write FIRST; MUST fail before implementation) ⚠️

- [X] T046 [P] [US4] Invoice list/download + immutability test `apps/api/test/us4-invoices.spec.ts` (SC-008/FR-022…FR-024): `GET /orgs/:orgId/billing/invoices` lists newest-first with bounded paging (`limit`/`cursor`) and the GST fields (`taxRatePercent`, `taxAmountMinor`) + amounts in **paise**; `GET .../invoices/:invoiceId` returns the full document (line items + totals + GST + period); a **past** invoice is byte-stable after a subsequent plan change (the append-only trigger blocks any UPDATE/DELETE — a later change yields a **new** invoice); a Host/Assistant/Participant → `403`; the Auditor `GET` succeeds (read-only); a foreign org / another org's invoice id → `404`.
- [X] T047 [P] [US4] Append-only DB-trigger test `apps/api/test/us4-invoice-immutability.spec.ts` (SC-008/FR-023): a direct `UPDATE`/`DELETE` on an `ISSUED` `Invoice` row **raises** (the `migrations-extra` trigger), mirroring the existing `audit_log` append-only test — proving immutability at the data layer, not just the app layer.

### Implementation for US4

- [X] T048 [US4] Implement `InvoicesService` in `apps/api/src/billing/invoices.service.ts`: an **invoice-issuer** helper (`issueInvoice(orgId, subscription, period)` — composes `InvoiceLineItem`s from the plan/seats/add-ons snapshot labels, computes `subtotalMinor` + `taxAmountMinor` from `GST_RATE_PERCENT` + `totalMinor`, assigns a stable `invoiceNumber`, writes `Invoice` + line items in one tx) consumed by the sweeper (T040 period rollover) and the webhook (T044 payment-succeeded); + the immutable **read** surface (`listInvoices` cursor-paged, `getInvoice`). All via `TenantPrismaService`; amounts in paise. (depends on T018) — **NOTE: this issuer is a dependency of T040 and T044; author the issuer early (it has no US3/US5 dependency itself) so those phases can call it; the read surface + tests stay in this phase.**
- [X] T049 [US4] Implement `InvoicesController` in `apps/api/src/billing/invoices.controller.ts` — `GET /orgs/:orgId/billing/invoices` + `GET .../invoices/:invoiceId`, both `@OrgScoped()` + `@RequirePermission('billing:read')`, `@nestjs/swagger` DTOs; reuse `CursorPaginationQueryDto`. No mutate/delete route (invoices immutable). Register in `BillingModule`. (depends on T048)

**Checkpoint**: Invoices list/download with GST fields, immutable, read-gated, org-scoped. T046–T047 pass.

---

## Phase 8: User Story 6 — Add-ons extend entitlements & a sales rep quotes (Priority: P2)

**Goal**: Owner enables/disables add-on packages that extend/revert entitlements (reflected in resolution + on
invoices); the catalog exposes plans/add-ons/entitlements/pricing for a client-side quote; changes audited + gated.

**Independent Test**: As Owner, enable an add-on → its gate keys appear in `entitlements`; the next invoice reflects the
add-on price; disable → reverts; `GET /billing/plans` exposes the quote inputs; add-on changes audited + Owner-gated;
all org-scoped.

### Tests for US6 (write FIRST; MUST fail before implementation) ⚠️

- [X] T050 [P] [US6] Add-on entitlement test `apps/api/test/us6-add-ons.spec.ts` (SC-009/FR-011): `PUT /orgs/:orgId/billing/add-ons/:addOnKey { status:'ENABLED' }` → `entitlements` GET now includes the add-on's gate keys (e.g. `compliance_pack`, `legal_hold`); the next issued invoice reflects the add-on price line; `{ status:'DISABLED' }` reverts the entitlements; re-enabling an enabled add-on is an idempotent no-op (the `@@unique([subscriptionId,addOnId,status])`); `addon.enabled` / `addon.disabled` audited; an unknown/retired `addOnKey` → `404`; a Host/Assistant/Participant or the Auditor → `403` (recorded); foreign org → `404`.
- [X] T051 [P] [US6] Catalog/quote test `apps/api/test/us6-plans-catalog.spec.ts` (SC-009/FR-001): `GET /billing/plans` (authenticated, `billing:read`) returns the **active** plans + add-ons with i18n-key names, `entitlements` (`{ limits, features }`), pricing in paise, and `vertical` labels (retired entries omitted); the response carries everything a sales rep needs to compose a client-side quote (plan + add-ons + seats → sum + GST); no token → `401`.

### Implementation for US6

- [X] T052 [US6] Add the US6 DTO `apps/api/src/billing/dto/update-add-on.dto.ts` `{ status: AddOnStatus }` (class-validator + `@ApiProperty`). (depends on T018)
- [X] T053 [US6] Implement `AddOnsService` in `apps/api/src/billing/add-ons.service.ts` (`getAddOns` — catalog ∪ org enablement state; `setAddOn(orgId, addOnKey, status)` — enable/disable via the `@@unique` idempotent insert, `409 ADDON_STATE_CONFLICT` only if the design rejects a no-op [default is idempotent], emit `addon.enabled`/`addon.disabled` in-tx) + `PlansService` in `apps/api/src/billing/plans.service.ts` (`getCatalog` — active plans + add-ons from the seed). (depends on T017)
- [X] T054 [US6] Implement `AddOnsController` `apps/api/src/billing/add-ons.controller.ts` (`GET /orgs/:orgId/billing/add-ons` read; `PUT .../add-ons/:addOnKey` manage, `@OrgScoped()`) + `PlansController` `apps/api/src/billing/plans.controller.ts` (`GET /billing/plans` — platform-level, **not** `@OrgScoped`, `@RequirePermission('billing:read')`). Register both in `BillingModule`. (depends on T053)

**Checkpoint**: Add-ons extend/revert entitlements + reflect on invoices; the catalog exposes quote inputs; changes
audited + Owner-gated, org-scoped. T050–T051 pass.

---

## Phase 9: Contract emission & client regeneration

**Purpose**: Freeze the contract after the last contract-changing backend phase so the SPAs consume a stable client
(Articles XI/XIX). The four plan-limit-binding swaps (Phase 4) change **no** HTTP contract — only the owned billing
routes do.

- [X] T055 Emit the OpenAPI document + regenerate the typed client: `pnpm --filter @repo/api openapi:emit` (→ `apps/api/openapi.json`) then `pnpm --filter @repo/api-client generate` (→ `packages/api-client/src/schema.ts`, committed). Confirm the seven billing route groups (plans, subscription, seats, add-ons, invoices, entitlements, webhooks) + the new error codes appear in the generated client and `pnpm --filter @repo/api-client typecheck` is green. (depends on T025, T034, T037, T045, T049, T054)

**Checkpoint**: `@repo/api-client` carries the billing contract; the frontend phase can consume it.

---

## Phase 10: Frontend — admin seam fill (US7) + owner self-serve (US1/US4/US6)

**Purpose**: Populate the feature-014 admin console billing seam (US7) and add the owner self-serve surfaces — over
`@repo/api-client` only (Article XIX), MSW from the contract incl. **webhook-driven state** (Article XX), react-i18next
(en+hi, INR currency / GST formatting), WCAG 2.2 AA. **Can start against MSW once T055 lands.**

### Hooks + admin billing page (fills the 014 seam — US7)

- [X] T056 [P] Add the admin TanStack Query hooks over `@repo/api-client` in `apps/admin/src/hooks/`: `use-subscription.ts`, `use-seats.ts`, `use-add-ons.ts`, `use-invoices.ts`, `use-entitlements.ts`, `use-plans.ts` (mirroring the existing `use-retention.ts` / `use-org-defaults.ts` hooks already present). 403 → typed/explained error state; mutations invalidate the relevant queries. (depends on T055)
- [X] T057 Populate the admin billing seam page `apps/admin/src/pages/billing/index.tsx` (was the 014 placeholder; the nav link already exists in `apps/admin/src/components/admin-shell.tsx` — **unchanged**, SC-014/FR-025/FR-026): plan/seat management (RHF + Zod change-plan + seat forms; seat-floor `409` surfaced; downgrade-notice shown), trial status, add-on toggles, invoice list + download, within the console shell **without reshaping it**. (depends on T056)
- [X] T058 [P] Add the en+hi billing strings to `apps/admin/src/locales/en.ts` + `hi.ts` (plan names/descriptions as i18n keys per the catalog, seat copy, trial-status copy, add-on labels, invoice/GST labels) with INR currency via `Intl.NumberFormat('en-IN', { style:'currency', currency:'INR' })` + explicit GST labels (SC-015/FR-031). (depends on T055)

### Owner self-serve surfaces (US1/US4/US6 in `apps/web`)

- [X] T059 [P] Add the owner self-serve billing surfaces in `apps/web/src/pages/billing/` (plan/seat management, trial status, add-on toggles, invoice list/download) + the same hooks in `apps/web/src/hooks/` + en+hi strings in `apps/web/src/locales/{en,hi}.ts`, over `@repo/api-client` (Article XIX), RHF + Zod forms, INR/GST formatting, WCAG 2.2 AA. (depends on T055)

### Frontend tests (MSW from the contract, incl. webhook-driven state)

- [X] T060 [P] [US7] Admin billing component test `apps/admin/src/pages/billing/billing.test.tsx` + MSW handlers (incl. a handler that simulates an **applied webhook** so the test asserts the SPA reflects it, SC-006 UI side): the page renders plan/seat management + trial status + add-on toggles + invoice list/download (seam filled, not a placeholder, SC-014); a seat-floor `409` shows the localized explanation; INR/GST formatting present; basic a11y (labeled forms, status not by color alone) (SC-015). (depends on T057)
- [X] T061 [P] Owner-app billing component test `apps/web/src/pages/billing/billing.test.tsx` + MSW handlers: the owner self-serve plan/seat/add-on/invoice surfaces render + submit over the generated client; i18n (en+hi) + INR/GST formatting; a11y. (depends on T059)

**Checkpoint**: The 014 admin billing seam is **filled** (not reshaped) and the owner SPA has self-serve billing; both
consume the generated client + MSW; en+hi + INR/GST + WCAG 2.2 AA. T060–T061 pass.

---

## Phase 11: Polish & Cross-Cutting Concerns

**Purpose**: The feature-wide guarantees that span every surface — authorization matrix, tenant isolation,
audit-completeness, no-unaudited-path — plus the quickstart validation and the full gate run.

- [X] T062 [P] Authorization-matrix + Auditor-read-only API test `apps/api/test/billing-authorization-matrix.spec.ts` (SC-011/FR-028; mirrors `apps/api/test/admin-authorization-matrix.spec.ts`): across **every** billing write route (`PUT subscription/plan`, `PUT seats`, `POST/DELETE seats/grants`, `PUT add-ons/:key`) a Host/Assistant/Participant → `403` (recorded `access.denied`); the read-only **Auditor** → `403` on every write but `200` on every `billing:read` route; an Owner/Admin without MFA on a `billing:manage` write → `403 MFA_ENROLLMENT_REQUIRED`. (depends on Phases 3–8)
- [X] T063 [P] Tenant-isolation API test `apps/api/test/billing-tenant-isolation.spec.ts` (SC-012/FR-029; mirrors `apps/api/test/admin-tenant-isolation.spec.ts`): across **every** billing surface (subscription, seats, grants, add-ons, invoices, entitlements) a viewer from org B on org A's `:orgId` / resource id → `404 NOT_FOUND` (cross-org never visible or actionable); the webhook maps to its org only via the stored `processorSubscriptionRef` (never a client org id) — an event mapped to org A never touches org B. (depends on Phases 3–8)
- [X] T064 [P] Audit-completeness + no-unaudited-path API test `apps/api/test/billing-audit-completeness.spec.ts` (SC-010/FR-027; mirrors `apps/api/test/admin-audit-completeness.spec.ts`): each billing write/transition/applied-event (plan change, seat count change, grant place/expire/revoke, add-on enable/disable, trial convert/lapse, period rollover, applied payment event) writes its corresponding `BILLING_ACTIONS` event to the 009 hash-chained log (actor or "system", before/after, target, correlation id); assert there is **no** billing path that changes commercial state without an audit event (a change that cannot be audited is rejected — the `KNOWN_ACTIONS` gate from T005). (depends on Phases 3–8)
- [X] T065 [P] Composition + seam-fill API/unit test `apps/api/test/billing-composition-and-seams.spec.ts` (SC-014; mirrors `apps/api/test/admin-composition-and-seams.spec.ts`): `BillingModule` exports the four frozen port symbols bound to the billing adapters (the 002/003/004/010 consumers resolve the billing adapter, not the unbounded default); the import graph is acyclic (BillingModule imports only Rbac/Auth/Audit); the four port interface files are unchanged (the adapters satisfy the existing types). The console-seam-fill UI assertion is covered by T060.
- [X] T066 Run the quickstart validation ([quickstart.md](./quickstart.md) §Exercise + §Validate) and the full gate from repo root (set `$env:DATABASE_URL` first): `pnpm -r typecheck && pnpm -r lint && pnpm -r --workspace-concurrency=1 test && pnpm -r build`. All green. (depends on all prior)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — start immediately. Intra-package: T001→T006 (the `Record<Permission,…>` matrix typecheck); T008→T009→T010, T008→T011 (schema before migration/trigger/seed).
- **Foundational (Phase 2)**: depends on Setup. T013–T017 are mostly `[P]`; T018 (module skeleton) depends on T013–T017. **BLOCKS all user stories.**
- **User Stories (Phases 3–8)**: all depend on Foundational. Then, in priority order: **US1 (P1) → US2 (P1) → US3 (P1) → US5 (P1) → US4 (P2) → US6 (P2)**. They are largely independent after Phase 2, with two cross-story seams: the **invoice issuer (T048, US4)** is called by the **sweeper (T040, US3)** and the **webhook (T044, US5)** — author T048's issuer early (it has no US3/US5 dependency); and US3's period rollover produces an invoice the US4 read surface lists.
- **Contract emission (Phase 9)**: depends on all owned backend routes (Phases 3–8).
- **Frontend (Phase 10)**: depends on Phase 9 (the generated client). US7 (admin seam fill) + the owner surfaces.
- **Polish (Phase 11)**: depends on all desired user stories (cross-cutting matrices span every surface).

### User-story dependencies

- **US1 (P1)**: after Foundational — the primary commercial write path; no dependency on other stories.
- **US2 (P1)**: after Foundational — uses `EntitlementService` (T017); the seam repoints touch 002/003/004/010 modules only (no contract change).
- **US3 (P1)**: after Foundational — the sweeper calls the US4 invoice issuer on period rollover (T048 early).
- **US5 (P1)**: after Foundational — the webhook calls the US4 invoice issuer on payment-succeeded (T048 early).
- **US4 (P2)**: after Foundational — the issuer is shared with US3/US5; the read surface + tests are independent.
- **US6 (P2)**: after Foundational — add-on enablement feeds `EntitlementService` + invoices.
- **US7 (console seam fill)**: a frontend/composition guarantee — no backend endpoint; delivered by T057 + proven by T060/T065.

### Within each user story

- Tests (the `⚠️` test tasks) are written and **FAIL** before the implementation tasks make them pass (Article XV).
- Models/types before services; services before controllers; core before integration; in-tx audit on every write.
- Story complete + its tests green before moving to the next priority.

### Parallel opportunities

- **Setup**: T001–T007 + T012 across packages are `[P]` (distinct files); T008–T011 are the schema chain (sequential).
- **Foundational**: T013–T017 are `[P]` (distinct files); T018 gates on them.
- **US2 adapters**: T030–T033 (the four limit adapters) are fully `[P]` (distinct files).
- **Within a story**: the test tasks (e.g. T019/T020/T021) are `[P]`; the DTO + service + controller chain is sequential.
- **Frontend**: T056/T058/T059 + the test tasks T060/T061 are `[P]` across `apps/admin` / `apps/web`.
- **Cross-cutting**: T062–T065 are `[P]` (distinct spec files).
- After Foundational, with staffing the P1 stories US1/US2/US3/US5 can proceed in parallel (mind the shared T048 issuer).

---

## Parallel Example: User Story 2 (the seam fill)

```bash
# Tests first (all [P] — distinct files):
Task: "Entitlement-resolution unit test in apps/api/src/billing/entitlement.service.spec.ts"
Task: "Seam test (002+010) in apps/api/test/us2-plan-limits-seam.spec.ts"
Task: "Seam test (003+004) in apps/api/test/us2-capacity-seam.spec.ts"
Task: "Entitlement-gate API test in apps/api/test/us2-entitlements.spec.ts"

# Then the four limit adapters together (all [P] — distinct files):
Task: "plan-limits.adapter.ts (implements PlanLimitsPort)"
Task: "room-capacity.adapter.ts (implements RoomCapacityPort)"
Task: "media-capacity.adapter.ts (implements MediaCapacityPort)"
Task: "file-plan-limits.adapter.ts (implements FilePlanLimitsPort)"
```

---

## Implementation Strategy

### MVP first (US1 + US2 + US3 + US5 — the four P1 critical paths)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational — **blocks everything**).
2. **US1** (self-serve plan/seats) → **US2** (entitlement enforcement / seam fill) → **US3** (trial transitions) →
   **US5** (webhooks). **STOP and VALIDATE** each independently. This is the enforceable commercial core
   (plan + seat billing + entitlement gate + server-authoritative transitions + validated/idempotent payments).
3. Then **US4** (invoices, P2) + **US6** (add-ons, P2), then the contract regen + frontend (incl. the US7 seam fill).

### Incremental delivery

Setup + Foundational → US1 (demo: self-serve plan/seats) → US2 (demo: limits enforced across the app) → US3 (demo:
trial converts/lapses) → US5 (demo: webhooks exactly-once) → US4 (demo: invoices) → US6 (demo: add-ons) → frontend
(demo: the 014 console billing page filled + owner self-serve). Each adds value without breaking prior stories.

### Scope notes (recorded, not silently skipped)

- **MVP** = plan + seat billing + invoices + entitlement gate (US1/US3/US4/US5/US7 + the **entitlement-gating** half of
  US2 — the `EntitlementService` premium/compliance feature gate). **V1** = add-ons + plan limits (US6 + the **plan-limit
  seam** half of US2 — the four numeric-limit adapters bound to 002/003/004/010). US2 spans both halves (it is a single
  P1 critical path but its entitlement gate is MVP and its four numeric plan-limit seam adapters are V1, matching the
  spec's Out-of-Scope phasing "plan + seat billing + invoices + entitlement gating (MVP) and add-ons + plan limits
  (V1)"). Both MVP and V1 are implemented this phase.
- **V2 (documented, NOT built)**: usage metering / session-based overage (per session/minute/GB) + reseller / org-level
  licensing — the entitlement/record model is designed so an additive `UsageRecord`/meter table + an additive
  entitlement key attaches without a reshape (research A3 / plan §Deferred dependencies).
- **Deferred dependencies (port-with-safe-default, recorded in plan.md)**: notification/dunning **delivery** (016 —
  `BillingNotificationPort` no-op default, T015; this feature fires the triggers/events only); revenue analytics (018 —
  reads these records later); live payment processing (the `PaymentProcessorPort` runs in mock mode; live-mode go-live
  is an operational swap, no interface change); a real multi-jurisdiction tax engine (invoices note India GST via a flat
  `GST_RATE_PERCENT` — a documented simplification).

---

## Notes

- `[P]` = different files, no dependency on an incomplete task.
- `[Story]` maps a task to its user story for traceability; Setup / Foundational / Frontend-shared / Cross-cutting carry none.
- Every owned write emits its `BILLING_ACTIONS` event through the 009 `AuditRecorder` **in the same transaction** — a
  change that cannot be audited is rejected (the `KNOWN_ACTIONS` gate, T005); there is no unaudited path (FR-027).
- The four plan-limit port **interfaces** + each consuming feature's **enforcement** are **frozen** — only the binding
  swaps (Phase 4); a per-feature seam test + an interface-unchanged assertion prove it (build-order obligation).
- **No live processor call** in any test (mock at the port boundary); the `@Cron` sweeper is **off in tests**
  (`BILLING_TRIAL_SWEEP_ENABLED=false`) — invoke `sweep()` directly (Article X, timing-independent).
- **No raw card data** is ever stored or logged — tokens/refs only; financial/PII redacted (Articles IV/IX/XIII) —
  proven by the T043 negative test.
- The TEST gate runs package suites **sequentially** (`pnpm -r --workspace-concurrency=1 test`); the apps/api worker
  may need a re-run on a Windows worker-exit infra crash (not a code failure — see orchestrator rules).
- Verify each phase's tests fail before implementing; commit after each task or logical group.
