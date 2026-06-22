# Phase 0 — Research: Billing & Subscriptions (015)

Each `/speckit.clarify` focus item from the prompt pack is resolved in the spec's
**§Clarifications (C1–C8)**; this file translates each into a **concrete
implementation decision** for the plan, and resolves the remaining technical unknowns
(processor port + mock adapter, the four-port repoint wiring, the trial/period/grant
sweeper, webhook validation + exactly-once, the entitlement resolution algorithm,
GST/tax, invoice immutability, frontend). Format per item: **Decision / Rationale /
Alternatives considered**.

All "NEEDS CLARIFICATION" are resolved. No open unknowns remain.

---

## A. Clarify-focus resolutions (from spec C1–C8)

### A1 — Payment processor & GST/tax (spec C1)

**Decision**: Payment is handled through a **`PaymentProcessorPort`** with a
**deterministic `MockRazorpayAdapter`** (test/mock mode only — no live charges, no live
processor API calls this phase). The adapter simulates `createOrder` /
`createSubscription` / and emits/accepts webhook payloads deterministically. **No raw
card data is ever stored** — only a `PaymentMethodRef` (processor token/reference).
Invoices **note India GST/tax fields** (a flat configurable `GST_RATE_PERCENT` over a
single GSTIN/place-of-supply field) as a **documented simplification**; a full
multi-jurisdiction tax engine is out of scope. Currency = INR (`BILLING_CURRENCY`).

**Rationale**: Feature-specific standing decision (Razorpay behind a port, test/mock,
no live calls, no raw card data). Article IV (DPDP/privacy) + Article XIII (redaction)
forbid card data and require redacted logs. The port keeps the processor an adapter so
live-mode go-live is an operational step with no interface change. The blueprint's
"OUT OF SCOPE: tax/GST specifics … decide in plan" + the standing decision ("India
GST/tax fields noted … computation can be a documented simplification") fix the GST
simplification.

**Alternatives considered**: Stripe India (rejected — standing decision selects
Razorpay); storing card data (rejected — Article IV/XIII forbid it); a real tax engine
(rejected — out of scope; over-engineering for the MVP).

### A2 — Entitlement model: how plan/add-ons map to feature gates (spec C2)

**Decision**: A single **`EntitlementService`** resolves, for `(organizationId,
capabilityOrLimitKey)`, an answer derived from the org's **active** `Subscription` +
enabled `SubscriptionAddOn`s + active `SeatGrant`s, reflecting subscription **status**
(trialing/active/past-due-grace/lapsed). The `Plan` carries an **entitlements JSON
blob** (numeric limits + a set of feature-gate keys); add-ons **extend** the resolved
set. Numeric limits are resolved by the four **plan-limit adapters** that bind the four
**existing, frozen** ports. Premium/compliance **gates** are **default-deny** unless a
plan/add-on grants the key; numeric limits use the **safe-permissive default
(unbounded / null)** only when **no plan is configured**.

**Rationale**: Feature-specific standing decision ("THIS FEATURE OWNS PLAN
LIMITS/ENTITLEMENTS … replace the … port stubs … interfaces unchanged; safe permissive
default when no plan configured … Entitlements resolved by an EntitlementService/guard
other features query") + the build-order rule (own a stubbed capability → replace the
binding + prove the earlier features flow through it). The four ports already carry the
documented "feature 015 replaces the binding WITHOUT changing this interface."
Article VI default-deny on a paid capability with the seam's explicit safe-permissive
numeric default keeps the platform usable pre-billing. Article V — one entitlement
source, no duplicate gates.

**Alternatives considered**: Per-feature plan-limit tables owned by each feature
(rejected — duplicates the commercial source of truth, violates the standing decision);
changing the port interfaces to richer shapes (rejected — the build-order obligation
freezes them; the binding swap is the proven 014/011 pattern); a hard default-deny on
numeric limits pre-billing (rejected — the seams' documented default is
unbounded-until-a-plan, so the platform is usable before billing is set up).

### A3 — Overage / usage-metering definition (spec C3)

**Decision**: **Usage metering and session-based overage billing** (per session, per
minute, per recording-GB) and **reseller / org-level licensing** beyond
plan+seat+add-on are **V2 — documented, not built**. This phase ships **plan + seat
billing + invoices + entitlement gating** (MVP) and **add-ons + plan limits** (V1).
The record/entitlement model is designed so V2 metering attaches **without a reshape**:
an additive `UsageRecord`/meter table + an additive entitlement key, with **no** change
to the four ports or the resolution contract.

**Rationale**: Blueprint phasing ("usage metering/reseller → V2") + the tasks note
("Usage metering + reseller pricing = V2") + the orchestrator scope rule (V2-marked
work stays unimplemented but documented). Article V — ship the enforceable
plan+seat+entitlement core first.

**Alternatives considered**: Building a metering pipeline now (rejected — V2 scope,
feature bloat); leaving no extension seam (rejected — the spec requires V2 to attach
without a reshape, so the entitlement key namespace + the additive-table shape are
reserved).

### A4 — Trial length / conversion & dunning policy (spec C4)

**Decision**: A new org may start on a **free trial** (`TRIAL_DEFAULT_DAYS`, config,
default 14). At trial end the subscription **converts** to active when a plan + a valid
`PaymentMethodRef` is in place, else **lapses** to a free/none status — decided by the
**server-side sweeper** (Article X), **idempotently / exactly-once** (Article XII),
**bucketed by due-time**, **health-monitored** (heartbeat log; a missed tick is P0). A
**past-due** subscription resolves entitlements per a **grace policy**
(`PAST_DUE_GRACE_DAYS`, config, default 7): during grace it **retains** paid
entitlements; beyond grace paid entitlements are **withdrawn (default-deny)**; never an
indefinite free pass. Notification **delivery** (trial-ending / dunning / receipt) is
**016's** job — exposed here as a `BillingNotificationPort` no-op default; this feature
fires the **triggers/events**. The exact trial length / grace duration are **config
values**; the **behavior** (convert-or-lapse at end, server-authoritative, idempotent,
status-driven entitlements, grace then default-deny) is fixed.

**Rationale**: Headline acceptance criterion ("a trial converts or lapses correctly at
its end date") + the standing decision ("Server-authoritative trial/period transitions
via the scheduler (Article X)"). Article X (server-side/idempotent/monitored), Article
XII (exactly-once), Article VI (default-deny extends to paid capabilities under
non-payment). The build order (016 owns delivery, not yet built) → a notification port
with a no-op default (deferred dependency). Keeping length/grace as config (behavior
fixed) follows the spec's implementation-agnostic guideline.

**Alternatives considered**: Client-driven trial expiry (rejected — Article X; clients
never own this truth); hard-coding trial length (rejected — keep it config, behavior
fixed); withdrawing entitlements the instant a payment fails with no grace (rejected —
the spec's grace policy / no-surprise-block principle).

### A5 — Commercial authorization & the Auditor boundary (spec C5)

**Decision**: Commercial **writes** (plan, seats, add-ons, payment method) are gated to
the **Owner / finance-capable role** via the **existing `billing:manage`** permission
(already in `packages/shared/rbac.ts`: Owner-only, in `MUTATING_PERMISSIONS` and
`PRIVILEGED_PERMISSIONS` → MFA-gated). A new **`billing:read`** permission is added for
**Owner + Admin + Auditor** (read-only) so the finance/Admin/Auditor can inspect
subscription/seats/invoices/entitlements. The read-only **Auditor holds `billing:read`
only — never `billing:manage`** (asserted by the `packages/shared` matrix test; not
added to `MUTATING_PERMISSIONS`). Host/Assistant/Participant hold neither → denied +
recorded (default-deny). Every billing surface is single-org-scoped.

**Rationale**: Article VI (least privilege / SoD; Auditor strictly read-only) + Article
VII. The §3 personas make the **Owner** the billing authority; "finance admin" is the
finance-capable role the stories name. The fixed six-role model (001) is reused —
`billing:manage` is already the reserved Owner-exclusive slot; `billing:read` is the
read companion (the `audit:read` / `retention:read` precedent). Default-deny + tenant
scoping match every prior feature.

**Alternatives considered**: A new "finance" role (rejected — the six-role model is
fixed product law, Article VI; finance capability is the Owner's `billing:manage`);
giving Admin `billing:manage` (rejected — the spec scopes commercial writes to Owner /
finance-capable; Admin gets read only, matching the SoD intent — Admin may be granted
write later via policy without a new role); letting the Auditor change anything
(rejected — Auditor is strictly read-only).

### A6 — Webhook trust, idempotency & state consistency (spec C6)

**Decision**: The inbound processor webhook endpoint (`POST /billing/webhooks/:processor`,
public — no session) **validates before use** (Article XVII): a **signature check**
(`WEBHOOK_SIGNING_SECRET`, the processor's HMAC scheme; in mock mode a deterministic
shared secret) **then a Zod schema parse** of the payload — an untrusted/malformed
payload is **rejected (400) before billing logic runs**, nothing applied. Valid events
are de-duplicated by a unique **`ProcessedWebhookEvent(processor, eventId)`** row
inserted **in the same transaction** as the apply (a duplicate insert → caught → no-op,
**exactly-once**). A **stale/out-of-order** event (carrying an older
processor-event-timestamp/sequence than the subscription's last-applied marker) is
**rejected** (recorded `payment.event_rejected`, reason `stale`) — never overwriting
newer state. The event is mapped to its org via the stored
`Subscription.processorSubscriptionRef` (never a client-supplied org id); an
unmappable event is rejected. A valid applied event audits `payment.event_applied`
(before/after, correlation id), org-scoped. No live calls — tests deliver payloads to
the controller / mock adapter.

**Rationale**: Feature-specific standing decision ("Inbound processor webhooks
Zod-validated before use + idempotent (Article XII, exactly-once)") + the tasks note
(webhook idempotency = critical-path). Article XVII (validate every external boundary
first), Article XII (exactly-once / idempotency keys for machine-invoked ops incl.
payment events), Article XV (critical paths require negatives: malformed/duplicate/
stale). The unique-row dedupe in the apply transaction is the standing idempotency
primitive (mirrors the 002 reminder guarded transition).

**Alternatives considered**: Trusting payloads without a signature (rejected — Article
XVII); de-duping by a non-unique check-then-insert (rejected — a race double-applies;
the unique constraint is the correct primitive); ordering by arrival time (rejected —
arrival order is not processor order; use the processor's event sequence/timestamp).

### A7 — Every billing change audited; no unaudited path; logs redacted (spec C7)

**Decision**: Every billing write — plan change, seat count change, grant
placement/expiry, add-on enable/disable, trial conversion/lapse, period rollover,
applied payment event — emits a typed event (`BILLING_ACTIONS`) through the **existing
009 `AuditRecorder`** in the **same transaction** as the state change (the 014 pattern).
The recorder's `KNOWN_ACTIONS` allow-list is widened with `BILLING_ACTIONS` (else the
in-tx emit throws "Unknown audit action" and the write fails — so there is **no
unaudited path**: a change that cannot be audited is rejected). Server-driven
transitions record a **"system"** actor (`actorType: 'SYSTEM'`). Typed constructors
carry FACTS / ids / before-after (changed fields only) — **never** card data, tokens,
secrets, or amounts in a redaction-forbidden field; the recorder's forbidden-key scrub
+ Pino redaction are the backstop. No parallel audit store.

**Rationale**: Standing decision ("All billing-relevant changes audited (009);
financial/PII fields redacted in logs") + Article XIV (append-only hash-chained;
actor/action/target/before-after/correlation) + Article XIII (redaction; no
`console.log`). 009 owns the backbone + the `AuditPort`; billing **emits** through it
(the 001–014 pattern), inheriting the hash chain and in-band immutability. Article X →
"system" actor for server-driven transitions.

**Alternatives considered**: A separate billing-audit table (rejected — 009 owns the
one tamper-evident store; the spec forbids a parallel store); auditing outside the
write transaction (rejected — a crash between write and audit yields an unaudited
change; the in-tx emit is the 014 atomic pattern).

### A8 — Plan limits as values behind the four frozen seams; enforcement stays with the consumers (spec C8)

**Decision**: This feature supplies the **plan-limit VALUES** (max meeting duration,
max concurrent active meetings, max admitted participants, max connected media
participants, file allow-list + max size ceiling) resolved from the org's subscription
and binds them to the **four existing ports** — `PlanLimitsPort` (002),
`RoomCapacityPort` (003), `MediaCapacityPort` (004), `FilePlanLimitsPort` (010) —
**without changing the interfaces**. The **enforcement** (rejecting an over-limit
create/join/upload) **stays owned by each consuming feature**. A downgrade **clamps
going forward** (the next action enforces the new value); it does **not** retroactively
destroy existing data, and the conflict is surfaced/explained. Per-feature tests prove
each consuming feature now consumes the org value through the unchanged seam, plus an
interface-unchanged assertion and the no-plan safe-default.

**Rationale**: Build-order rule ("REPLACE the stub/port binding with the real
implementation and verify the earlier features now flow through it") + the four ports'
own documentation ("feature 015 replaces the binding with real tier limits WITHOUT
changing this interface"). Article X/XII keep enforcement with the feature that owns the
action's lifecycle; billing is the single value provider. This mirrors 014's
retention-value-vs-sweep split (value provider distinct from enforcer).

**Alternatives considered**: Moving enforcement into billing (rejected — the consuming
feature owns its action's lifecycle; the spec is explicit enforcement stays put);
retroactively clamping existing data on a downgrade (rejected — FR-007 forbids
retroactive destruction; clamp going forward).

---

## B. Technical unknowns resolved

### B1 — The `PaymentProcessorPort` + mock adapter shape

**Decision**: `PaymentProcessorPort` exposes the minimal surface billing needs:
`createOrder({ organizationId, amountMinor, currency, idempotencyKey })`,
`createSubscription({ organizationId, planRef, seats, idempotencyKey })`,
`attachPaymentMethod({ organizationId, token })` → `PaymentMethodRef`,
`verifyWebhookSignature(rawBody, signatureHeader)` → boolean,
`parseWebhookEvent(rawBody)` → a typed, processor-agnostic `ProcessorEvent`. The
default `MockRazorpayAdapter` returns deterministic ids (`mock_order_<hash>`,
`mock_sub_<hash>`), a deterministic `tok_<hash>` reference, a deterministic
HMAC-SHA256 signature over the raw body with `WEBHOOK_SIGNING_SECRET`, and a
mock-event constructor tests use to deliver succeeded/failed/subscription-updated
payloads. No `node:crypto` runtime dependency is required beyond what the repo already
uses (the shared `sha256Hex` precedent in `packages/shared/audit.ts` can back the HMAC,
or `node:crypto` HMAC in the API layer — API-side only, never shared/browser).

**Rationale**: Article XVII (a port keeps the boundary mockable and live-mode-stable);
the standing decision (test/mock only, mock at the port boundary). Mirrors the existing
`MEDIA_SERVER_PORT` / `LocalLiveKitAdapter` "computes locally, never connects live"
precedent.

**Alternatives considered**: Calling Razorpay's SDK directly (rejected — no live calls;
hard to test; couples billing to a vendor); a port with a richer surface (rejected —
keep it minimal; V2 can add methods additively).

### B2 — Repointing the four frozen plan-limit ports (cross-module wiring)

**Decision**: `BillingModule` provides the four adapters (`PlanLimitsAdapter`,
`RoomCapacityAdapter`, `MediaCapacityAdapter`, `FilePlanLimitsAdapter`) — each
implementing its frozen port interface by resolving the org's plan/subscription via the
`EntitlementService` (delegating to the documented safe default when no plan is
configured) — and **exports each bound to its existing port symbol**
(`PLAN_LIMITS_PORT`, `ROOM_CAPACITY_PORT`, `MEDIA_CAPACITY_PORT`,
`FILE_PLAN_LIMITS_PORT`). Each consuming module (`MeetingsModule`, `LobbyModule`,
`MediaModule`, `FilesModule`) **imports `BillingModule`** and rebinds its provider via
`{ provide: <PORT>, useExisting: <Adapter> }` (or simply relies on the exported symbol),
the **proven 014 `AdminRetentionModule` / 011 `TemplatesModule` pattern**. The default
adapters (`UnlimitedPlanLimitsAdapter`, etc.) stay in the codebase as the documented
no-plan fallback the billing adapter delegates to. The import graph stays acyclic:
`BillingModule` imports only `Rbac`/`Auth`/`Audit` (+ the global `PRISMA`), **never** a
consuming module.

**Rationale**: The build-order obligation freezes the interfaces; the binding swap is
the established cross-module pattern (014 repoints five retention ports this exact way;
011 repoints the template/share ports; 012 repoints the consent gates). Acyclicity is
guaranteed by importing only the leaf Rbac/Auth/Audit modules.

**Alternatives considered**: A global `useExisting` in `app.module.ts` (rejected — the
per-module binding is the established, explicit pattern and keeps test overrides local);
changing the ports to read a billing service directly (rejected — frozen interfaces).

### B3 — The trial/period/grant sweeper (server-authoritative transitions)

**Decision**: One `BillingTrialSweeper` (`@nestjs/schedule`, gated by
`BILLING_TRIAL_SWEEP_ENABLED`, **off in tests** like every sweeper) runs each minute
and, in one transaction, claims due rows with `SELECT … FOR UPDATE SKIP LOCKED` and
performs **guarded `updateMany`** transitions (exactly-once under duplicate
ticks/restarts): (a) `Subscription` where `status='TRIALING' AND trialEndsAt <= now` →
**convert** (plan+payment present) or **lapse** (else); (b) `Subscription` where
`status='ACTIVE' AND currentPeriodEnd <= now` → **roll over** the period (and produce
the next `Invoice`); (c) `SeatGrant` where `status='ACTIVE' AND expiresAt <= now` →
**expire**. Each transition emits its audit event (`subscription.trial_converted` /
`subscription.trial_lapsed` / `period.rolled_over` / `seat.grant_expired`) with a
**"system"** actor **inside the same transaction**, and recomputes affected
entitlements implicitly (entitlements are resolved on read, so the status change is the
only write). A structured heartbeat log on every run makes a missed tick detectable
(P0). Each transition path is covered by **direct invocation** in its spec (timing-
independent).

**Rationale**: Article X (server-side, idempotent, due-time-bucketed, health-monitored)
+ Article XII (exactly-once guarded transition). Directly mirrors the 002
`ReminderSweeper` and 001 `InvitationExpirySweeper` (claim-with-skip-locked → guarded
`updateMany` → in-tx audit → heartbeat). Cron-off-in-tests matches the repo's
documented worker-exit avoidance (`app.module.ts`).

**Alternatives considered**: BullMQ + Redis delayed jobs (rejected — the standing
decision defers BullMQ until scale demands; `@nestjs/schedule` + skip-locked is the
established primitive); recomputing/persisting entitlements on transition (rejected —
entitlements resolve on read from status + add-ons + grants; no derived store to keep
in sync).

### B4 — The entitlement resolution algorithm (incl. past-due grace)

**Decision**: `EntitlementService.resolve(orgId)` loads the org's `Subscription`
(+ `Plan`), enabled `SubscriptionAddOn`s, and **active** `SeatGrant`s, then computes an
`OrgEntitlements` value: (1) **status policy** — `TRIALING`/`ACTIVE` → full plan
entitlements; `PAST_DUE` within grace → full; `PAST_DUE` beyond grace or
`LAPSED`/`CANCELLED` → fall back to the free-tier (or none) entitlements; **no
subscription row** → the **safe-permissive numeric default** (limits unbounded) +
premium gates **not entitled**. (2) **numeric limits** = the plan's limit values, with
the seat allowance = base seats + sum(active grant seats). (3) **feature gates** = the
plan's gate-key set ∪ each enabled add-on's gate-key set. The four plan-limit adapters
and the `entitlements` read both call this one method; per-capability helpers
(`isEntitled(orgId, key)`, `limit(orgId, key)`) wrap it. Resolution is org-scoped via
the tenant client.

**Rationale**: Article VI default-deny on a paid capability + the documented
safe-permissive numeric default pre-billing (the seam contract). One method = one
source of truth (Article V). The grace policy is the spec's deterministic past-due
edge-case resolution.

**Alternatives considered**: Persisting a denormalized entitlement snapshot per org
(rejected — a derived store to invalidate on every plan/add-on/grant/status change and
on grace-boundary crossing; resolve-on-read is simpler and always correct); per-feature
resolution (rejected — duplicates the source of truth).

### B5 — Invoice immutability + GST/tax presentation

**Decision**: `Invoice` rows are **immutable** — enforced by an **append-only trigger**
in `prisma/migrations-extra/append_only.sql` (blocks UPDATE/DELETE, mirroring the
`audit_log` / `consent_record` triggers). Each invoice carries the plan/seats/add-ons
snapshot via `InvoiceLineItem` rows, the **period covered**, `subtotalMinor`,
`taxRatePercent` (= `GST_RATE_PERCENT`), `taxAmountMinor`, `totalMinor`, `currency`
(INR), `gstin`/`placeOfSupply` (org-supplied, optional), and a stable `invoiceNumber`.
Download returns a structured invoice document (JSON now; a rendered PDF is a
later/V2 presentation concern — the fields are present). A later plan change produces a
**new** invoice; the past invoice never changes (the trigger guarantees it; a test
proves it).

**Rationale**: FR-023 (invoices immutable) → the append-only trigger is the repo's
established immutability primitive (Article XIV append-only enforcement, applied here to
financial records). FR-022 (note India GST/tax fields; computation may be simplified)
→ flat `GST_RATE_PERCENT`. Article XVI (constraints the ORM can't express live in
`migrations-extra`).

**Alternatives considered**: App-level "don't update" convention (rejected — a bug or a
direct query could mutate a financial record; the DB trigger is tamper-evident); a real
tax engine (rejected — out of scope); rendering PDFs now (rejected — the spec requires
downloadable invoices noting the fields; the structured document satisfies it, PDF
rendering is a later presentation slice).

### B6 — Frontend (admin seam fill + owner self-serve), MSW, i18n, a11y

**Decision**: `apps/admin/src/pages/billing/index.tsx` is **populated** (was the 014
placeholder) — plan/seat management, trial status, add-on toggles, invoice
list/download — over `@repo/api-client` + TanStack Query hooks (`use-subscription`,
`use-seats`, `use-add-ons`, `use-invoices`, `use-entitlements`, `use-plans`), RHF + Zod
for plan/seat-change forms, react-i18next (en+hi) with `Intl.NumberFormat('en-IN', {
style: 'currency', currency: 'INR' })` for amounts and explicit GST labels. The owner
SPA (`apps/web`) gains the same self-serve surfaces. MSW handlers are generated per
surface from the OpenAPI contract **including webhook-driven state** (a handler
simulates an applied webhook so a test asserts the SPA reflects it). All surfaces meet
WCAG 2.2 AA (labeled forms, status not by color alone, keyboard-navigable). The admin
nav `billing` link already exists (014 seam) — unchanged.

**Rationale**: Articles XIX/XX (generated client only; MSW from the contract; UI tests),
the cross-cutting accessibility/i18n requirements, and the spec's FR-025/FR-031,
SC-014/SC-015. The 014 console shell is filled, not reshaped.

**Alternatives considered**: A bespoke fetch layer (rejected — Article XIX); hand-rolled
currency formatting (rejected — `Intl.NumberFormat` is locale-correct and i18n-friendly);
reshaping the console shell (rejected — fill the seam, don't replace it).

### B7 — Seat-floor + downgrade conflict handling

**Decision**: A seat **reduction** (count change or grant expiry) that would drop the
seat allowance **below the count of active members** is **rejected — 409
`SEAT_FLOOR_BREACH`** with a clear localized explanation (free a seat first); never
silently de-provisioning a member (user lifecycle is 001's; billing owns the count). A
**downgrade** to a plan whose limits the org already exceeds is **accepted** but
**clamps going forward** — the new numeric values apply to the **next** action (the
consuming feature enforces them); existing data is untouched; the conflict is surfaced
in the response so the UI can explain it.

**Rationale**: The spec's edge cases + FR-007/FR-010, SC-013. Article XII (invalid
transition rejected explicitly, 409). The active-member count is read through the
tenant client over `Membership(status='ACTIVE')`.

**Alternatives considered**: Auto-revoking members to fit the new seat count (rejected —
silently de-provisioning a user; the spec forbids it; user lifecycle is 001's); blocking
a downgrade that exceeds current usage (rejected — the spec clamps forward, never
retroactively destroys data).

---

## C. Resolved unknowns summary

| Unknown | Resolution |
|---|---|
| Payment processor | Razorpay behind `PaymentProcessorPort`; deterministic mock; no live calls; no card data (A1, B1) |
| GST/tax | Flat `GST_RATE_PERCENT` + GSTIN/place-of-supply fields; documented simplification (A1, B5) |
| Entitlement model | One `EntitlementService` over subscription + add-ons + grants; status policy; default-deny gates + safe-permissive numeric default (A2, B4) |
| Usage metering | V2 — documented; additive extension point reserved (A3) |
| Trial / grace | Config length + grace; server-authoritative convert/lapse/rollover; grace then default-deny (A4, B3) |
| Authorization | `billing:manage` (Owner, existing) for writes; new `billing:read` (Owner/Admin/Auditor) for reads; Auditor read-only (A5) |
| Webhooks | Signature + Zod validate → unique-row dedupe in apply tx → stale guard → "system"-actor audit (A6) |
| Audit | `BILLING_ACTIONS` through 009 `AuditRecorder` in-tx; no parallel store; no unaudited path (A7) |
| Plan-limit seams | Four frozen ports repointed via exporter-module + `useExisting`; enforcement stays with consumers (A8, B2) |
| Invoice immutability | Append-only trigger in `migrations-extra`; new invoice on change (B5) |
| Frontend | Fill 014 admin seam + owner self-serve; generated client; MSW incl. webhook state; en+hi; WCAG 2.2 AA (B6) |
| Seat floor / downgrade | 409 `SEAT_FLOOR_BREACH`; downgrade clamps forward (B7) |
