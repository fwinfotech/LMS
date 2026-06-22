# Implementation Plan: Notifications & Reminders

**Branch**: `016-notifications` | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/016-notifications/spec.md`

## Summary

Feature 016 owns the **delivery** half of every notification seam: it turns an upstream
*intent* (a reminder is due / someone is waiting / a recording started / a meeting was
cancelled or rescheduled / a participant was a no-show / a certificate is ready / a billing
event occurred) into a **rendered, localized, recorded, exactly-once "send"** — through a
**channel-agnostic NotificationPort** whose only MVP/V1 channel is **EMAIL**, delivered by a
transactional **EmailAdapter in NO-LIVE-SEND mode** (render + persist to a `NotificationLog`,
never transmit). Exactly-once is enforced by a **deterministic dedupe key** that is a UNIQUE
column on `NotificationLog`: the row IS the idempotency record, so a re-fired tick, a process
restart, a duplicated event, or a retried webhook never produces a second send. Templates are
**organization-configurable** per type/state with **en + hi** variants over a bounded
placeholder set (a safe built-in default exists for every type so rendering never fails), and
a **reminder lead-time layer** (org-level, seeded by the vertical default) sits above the
schedule that feature 002 already owns. Cancel/reschedule invalidation of the *schedule* is
already 002's; this feature delivers the corresponding *notices* and suppresses stale sends.
Provider delivery/bounce webhooks reconcile a send's status idempotently (Zod-validated,
matched by id, never create). Notable sends/suppressions/invalidations are audited through the
feature-009 hash-chained recorder; operational logs redact recipient PII.

**Technical approach**: a new `NotificationsModule` in `apps/api` following the exact module
conventions of `BillingModule`/`AdminRetentionModule` — it owns a `NotificationLog` +
`NotificationTemplate` Prisma model pair (additive migration), a `NotificationDelivery`
service (render → dedupe-guard insert → "send" via `EMAIL_PORT`), a `NotificationTemplate`
resolver/admin surface, a `NotificationLog` read surface, and a Zod-validated provider webhook
controller. It **re-binds the existing delivery port symbols** (`NOTIFICATION_PORT` 002,
`LOBBY_NOTIFICATION_PORT` 003, `BILLING_NOTIFICATION_PORT` 015) and **adds two new delivery
seams it owns** (008 recording-started, 013 certificate-ready) to real adapters via the proven
`useExisting`/cross-module pattern — every existing port **interface is unchanged**, each
upstream feature's enforcement is untouched. The admin app gets a template editor + lead-time
config + delivery-log view consuming the generated `@repo/api-client` only.

## Technical Context

**Language/Version**: TypeScript 5.9 (strict, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`; **no `any`**), Node.js 24 LTS, ESM (`"type": "module"`, NodeNext).

**Primary Dependencies**: NestJS 11 · Prisma 7.8 with `@prisma/adapter-pg` · `@nestjs/swagger`
(OpenAPI 3.1) · `@nestjs/schedule` (existing reminder sweeper; not re-implemented here) ·
class-validator/class-transformer DTOs + **Zod** for the provider webhook boundary ·
`nestjs-pino` structured logs · React 19 + Vite + React Router v7 + TanStack Query v5 + RHF +
Zod + react-i18next (apps/admin) · Vitest 4 + @testing-library/react · MSW (contract mocks).

**Storage**: PostgreSQL 17 (AWS Mumbai in prod; dev container `videomeet-pg` on `:5434`).
Two additive Prisma models (`NotificationTemplate`, `NotificationLog`) + three additive enums
(`NotificationChannel`, `NotificationDeliveryStatus`, `NotificationKind`) + one additive value
in the existing `RetentionDataClass` enum (`NOTIFICATION_LOG`). No existing model is rewritten.

**Testing**: Vitest 4. API: DB-integration specs in `apps/api/test/` (the established
`us<N>-*.spec.ts` / `<feature>-*.spec.ts` naming). Admin: component tests with
@testing-library/react + MSW. Critical paths (exactly-once dedupe, tenant isolation,
authorization matrix, audit completeness, webhook idempotency) get dedicated negative-case
suites (Article XV).

**Target Platform**: Linux server (API) + modern browsers (admin SPA).

**Project Type**: Web application (NestJS backend + React admin frontend) in a pnpm monorepo.

**Performance Goals**: Delivery is event/tick-driven, not request-hot-path. A reminder-due
intent renders + records + "sends" in a single short transaction; the dedupe-guard insert is a
single indexed unique write. No new sweeper at MVP (002's per-minute sweeper drives reminders);
the delivery work runs inline in the bound adapter. Webhook ingestion is O(1) by send id.

**Constraints**: NO-LIVE-SEND (nothing transmitted in dev/test/tonight). DPDP in-region. PII
redacted in operational logs. Exactly-once per logical notification per recipient. Every
existing seam interface frozen. Additive migration only.

**Scale/Scope**: ~5 API surfaces (template admin CRUD, lead-time config, delivery-log read,
provider webhook, dev-mailbox read for tests) + 5 bound delivery adapters + 2 admin pages.
Notification volume tracks meeting/occurrence volume (per-org, thousands/day ceiling at this
phase) — comfortably within a single Postgres table with the dedupe-key unique index.

## Constitution Check

*GATE: evaluated against Articles I–XX before Phase 0, re-checked after Phase 1 design.*

| Article | Gate | Status | How this plan complies |
|---|---|---|---|
| I — Security by Default | Safe defaults, logged opt-out | PASS | Notifications are additive reach; the safe built-in template is always present (no unrenderable state). Optional notifications under a "do not contact" preference are suppressed-with-reason (recorded), never silently sent or silently dropped. |
| II — Niche-Aware UX | Vertical-aware | PASS | Lead-time sets are **vertical-seeded** (therapy same-day nudge vs. education prepare+join); templates carry vertical-appropriate copy and reminder **states** ("prepare documents" vs "join now"). |
| III — Low-Friction Joining | No mandatory account | PASS | Reminders/alerts reach guests by their resolved recipient reference; the join affordance is a bounded placeholder. No account is required to *receive* a notification. |
| IV — Compliance Posture First | DPDP, residency, minimization | PASS | EMAIL adapter is in-region (prod) behind the port; `NotificationLog` stores the **minimum** to prove a send + de-dup; retention honored via the existing retention seam (new `NOTIFICATION_LOG` class). |
| V — Workflow Over Bloat | Helps deliver/manage/prove | PASS | Directly cuts no-shows (deliver a session), alerts hosts (manage attendees), and produces the delivery-log evidence trail (prove compliance). |
| VI — Least Privilege & SoD | Role-based, default-deny, auditor read-only | PASS | New permissions `notification:read` (Owner/Admin/Auditor) + `notification:manage` (Owner/Admin, mutating + privileged/MFA). Auditor reads the log, can never author/trigger/resend. Default-deny on every surface. |
| VII — Multi-Tenant Isolation | Enforced at data layer | PASS | Templates, lead-time config, and the log are `organizationId`-scoped; admin surfaces go through `TenantPrismaService` (org-scoped client); webhook matches enforce same-org-or-reject. |
| VIII — Privacy & Consent | Lawful basis, versioned consent | PASS | Communication-preference/consent (012) honored via a safe-default seam (suppress optional under "do not contact"). This feature does not capture consent. |
| IX — Data Minimization & Retention | Per-class retention, deletion path | PASS | `NotificationLog` becomes a retention data class (`NOTIFICATION_LOG`) honored via the retention port pattern, legal-hold-aware; evidence not auto-deleted prematurely. |
| X — Server-Authoritative Scheduling | Idempotent, bucketed, health-monitored | PASS | The **schedule** stays 002's (sweeper + `FOR UPDATE SKIP LOCKED` + PENDING→FIRED + `reminder.fired` audit). Delivery is likewise **idempotent** via the dedupe-key unique guard; the delivery-log row is the idempotency record. No client owns firing. |
| XI — Contract-First API | OpenAPI 3.1 source of truth | PASS | All endpoints via `@nestjs/swagger`; `@repo/api-client` regenerated; admin consumes the generated client only. |
| XII — Idempotency & Safe Retries | Idempotency keys, explicit 409 | PASS | Deterministic dedupe key; duplicate intent = recorded no-op (not an error). Webhook re-delivery = idempotent no-op. Invalid template/lead-time transitions → explicit 4xx (no silent coercion). |
| XIII — Observability | Correlation ID, structured JSON, no console.log | PASS | The originating `correlationId` flows from intent → render → log → audit → webhook reconciliation. Pino structured logs; no `console.log`. |
| XIV — Tamper-Evident Audit | Hash-chained, independent, exportable | PASS | New `NOTIFICATION_ACTIONS` (`notification.*`) registered in the recorder allowlist; notable sends/suppressions/invalidations emit through the UNCHANGED `AuditRecorder`. The `reminder.fired` audit stays 002's sweeper (exactly-once, adapter-independent). |
| XV — Tests Are Mandatory | Acceptance + negative coverage | PASS | Dedicated suites: exactly-once dedupe, tenant isolation, authorization matrix, audit completeness, webhook idempotency, locale fallback, NO-LIVE-SEND. Admin component tests + MSW. |
| XVI — Reproducible Migrations | Versioned migrations | PASS | One additive migration `20260612100000_notifications` (after billing `…090000`). No `migrations-extra` constraint needed (the dedupe-key unique index is declarative). |
| XVII — Type Safety & Boundary Validation | Strict TS, runtime-validate boundaries | PASS | No `any`. The provider webhook is Zod-validated before business logic; admin payloads are class-validator DTOs under the global whitelist pipe. |
| XVIII — Quality Gates | Lint/type/test/contract green | PASS | The standard repo gates run; contract regen after API change. |
| XIX — Generated Clients Only | No bespoke fetch | PASS | Admin hooks use `@repo/api-client` (`apiClient.GET/PUT/POST`) exclusively, matching `use-retention.ts`. |
| XX — Frontend Testing & Contract Mocks | Component tests, OpenAPI mocks | PASS | Admin pages get component tests; HTTP mocked via MSW handlers from the OpenAPI contract. |

**Initial gate: PASS.** No violations; no Complexity Tracking entries required.

### Deferred dependencies (build-order seams — strict numeric 001→019)

This feature is number 016. Capabilities owned by **higher-numbered** features are consumed
via a port + safe-default adapter (not built here); capabilities this feature **owns** that
earlier features stubbed are replaced with the real delivery binding.

- **017 (branding / white-label shell)** — notifications render into a brandable shell. **Not
  built here.** A `NotificationBrandingPort` is defined with a safe default adapter returning
  the plain VideoMeet shell (org name only). 017 will repoint the binding later, interface
  unchanged. Seam recorded.
- **Recipient locale resolution (001)** — there is **no per-account locale column** in the
  schema today. A `RecipientLocalePort` is defined with a safe default adapter resolving to the
  **org default / English** (the spec's documented fallback, FR-005). When 001/014 add a stored
  recipient locale preference, the binding repoints; interface unchanged.
- **Communication preference / consent (012)** — honored via a `CommunicationPreferencePort`
  with a safe default ("do not contact" never recorded → all types allowed; the suppression
  path is wired and tested with a stub preference). 012 owns capture; this feature only honors.
- **Retention value (014)** — `NotificationLog` registers as the new `NOTIFICATION_LOG`
  retention class. Enforcement (the actual delete sweep) is honored via the existing retention
  port pattern with a **no-premature-deletion** safe default (the attendance precedent); the
  real org-backed retention adapter/sweep binding is a follow-up consistent with 014's model.

### Owned seams this feature REPLACES (earlier stubs → real delivery)

- **002 `NOTIFICATION_PORT` (`reminderDue`)** — rebind from `LoggingNotificationAdapter` to the
  real `EmailNotificationAdapter`. Interface **unchanged** for `reminderDue`. **Additive
  extension (recorded):** two new methods `meetingCancelled(intent)` and
  `meetingRescheduled(intent)` are added to `NotificationPort` so 002's cancel/reschedule paths
  deliver the corresponding notices (the *schedule* invalidation is already 002's; only the
  *notice delivery* is new). The default `LoggingNotificationAdapter` gains the same no-op
  methods so binding stays backward-compatible. This is an **additive** interface change to a
  port 016 is mandated to own, not a reshaping of the existing `reminderDue` contract.
- **003 `LOBBY_NOTIFICATION_PORT` (`someoneWaiting`)** — rebind to the real adapter (coalesced
  host alert delivery). Interface unchanged.
- **008 recording-started** — 008 has **no delivery seam today**. This feature **adds** a
  `RECORDING_NOTIFICATION_PORT` (`recordingStarted(intent)`) with a default logging adapter,
  wires `RecordingService.start` to fire the intent after the committed start transition, and
  binds the real delivery adapter. The recording lifecycle is untouched.
- **013 certificate-ready** — 013 has **no delivery seam today**. This feature **adds** a
  `CERTIFICATE_NOTIFICATION_PORT` (`certificateReady(intent)`) with a default logging adapter,
  wires `CertificateService.issueForSession` to fire one intent per newly-created certificate,
  and binds the real delivery. Certificate issuance is untouched. No-show follow-up + feedback
  request reuse the same delivery via a finalize-time intent off the existing attendance path
  (a third method on the same certificate/attendance notification port).
- **015 `BILLING_NOTIFICATION_PORT` (`notify`)** — rebind to the real adapter. Interface
  unchanged; no card/financial-sensitive data passes through (the intent carries only org +
  kind + correlationId, already PII/finance-free).

All rebindings use the established cross-module `useExisting` pattern (the 014
`AdminRetentionModule` precedent, reused by 015 `BillingModule`). The seam-owning modules
(meetings 002, lobby 003, recording 008, attendance 013, billing 015) import
`NotificationsModule` and repoint only the binding — the consuming feature's code and each port
interface are unchanged. `NotificationsModule` imports only `RbacModule` + `AuthModule` +
`AuditModule` + `EmailModule`, so the import direction (consumer → `NotificationsModule`) stays
acyclic, matching the billing/admin-retention precedent.

## Project Structure

### Documentation (this feature)

```text
specs/016-notifications/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (clarify items)
├── data-model.md        # Phase 1 — Prisma additions: models, enums, indexes, tenant scoping
├── quickstart.md        # Phase 1 — local exercise guide
├── contracts/           # Phase 1 — endpoint contracts (templates, lead-times, log, webhook)
│   ├── README.md        #   overview, permissions, error codes, audit linkage
│   ├── templates.md     #   notification template CRUD (en+hi, states)
│   ├── lead-times.md    #   reminder lead-time config (org layer)
│   ├── delivery-log.md  #   delivery-log read surface
│   └── webhook.md       #   provider delivery/bounce webhook (Zod-validated, idempotent)
├── spec.md              # Pre-existing feature spec
└── checklists/
    └── requirements.md  # Pre-existing spec checklist
```

### Source Code (repository root)

```text
apps/api/src/
├── notifications/                         # NEW — feature 016 module
│   ├── notifications.module.ts            #   composes services + rebinds the delivery ports
│   ├── notification-delivery.service.ts   #   render → dedupe-guard insert → "send" (EMAIL_PORT)
│   ├── notification-dedupe.ts             #   deterministic dedupe-key builder (pure, unit-tested)
│   ├── notification-render.service.ts     #   template select (type+state+locale) + placeholder fill
│   ├── notification-template.service.ts   #   org template CRUD (Admin/Owner) + built-in defaults
│   ├── notification-template.controller.ts
│   ├── notification-lead-time.service.ts  #   org reminder lead-time config layer (over OrgMeetingDefaults)
│   ├── notification-lead-time.controller.ts
│   ├── notification-log.service.ts        #   delivery-log read (Admin/Owner/Auditor; tenant-scoped)
│   ├── notification-log.controller.ts
│   ├── notification-webhook.controller.ts #   PUBLIC provider webhook (Zod-validated, idempotent)
│   ├── notification-webhook.service.ts    #   status reconciliation by send id (idempotent, same-org)
│   ├── builtin-templates.ts              #   safe built-in defaults (en+hi) per type/state
│   ├── notification-events.ts            #   typed notification.* audit-event constructors
│   ├── adapters/
│   │   ├── email-notification.adapter.ts  #   002 NOTIFICATION_PORT real binding (reminder/cancel/reschedule)
│   │   ├── lobby-notification.adapter.ts  #   003 LOBBY_NOTIFICATION_PORT real binding (coalesced)
│   │   ├── recording-notification.adapter.ts # 008 RECORDING_NOTIFICATION_PORT real binding
│   │   ├── certificate-notification.adapter.ts # 013 CERTIFICATE_NOTIFICATION_PORT real binding
│   │   └── billing-notification.adapter.ts # 015 BILLING_NOTIFICATION_PORT real binding
│   ├── ports/
│   │   ├── recipient-locale.port.ts       #   NEW seam (001 later) — default → org/English
│   │   ├── communication-preference.port.ts # NEW seam (012 later) — default allow + suppress path
│   │   └── notification-branding.port.ts  #   NEW seam (017 later) — default plain shell
│   └── dto/
│       ├── notification-template.dto.ts
│       ├── notification-lead-time.dto.ts
│       ├── notification-log.dto.ts
│       └── notification-webhook.dto.ts    #   Zod schema + class for the webhook boundary
├── recording/
│   └── recording-notification.port.ts     # NEW seam (008-adjacent), BOUND by 016
├── attendance/
│   └── certificate-notification.port.ts   # NEW seam (013-adjacent), BOUND by 016
└── meetings/notification.port.ts          # EDIT (additive): + meetingCancelled/meetingRescheduled

apps/api/test/
├── us1-reminder-delivery.spec.ts
├── us1-reminder-dedupe-idempotency.spec.ts
├── us2-someone-waiting-alert.spec.ts
├── us3-template-authoring.spec.ts
├── us4-cancel-reschedule-notices.spec.ts
├── us5-recording-noshow-feedback.spec.ts
├── us6-delivery-log-and-webhook.spec.ts
├── us7-certificate-billing-delivery.spec.ts
├── notifications-authorization-matrix.spec.ts
├── notifications-tenant-isolation.spec.ts
├── notifications-audit-completeness.spec.ts
├── notifications-locale-fallback.spec.ts
└── notifications-helpers.ts

packages/database/prisma/
├── schema.prisma                          # EDIT (additive): 2 models + 3 enums + 1 enum value
└── migrations/20260612100000_notifications/migration.sql   # NEW additive migration

packages/shared/src/
├── audit.ts                               # EDIT (additive): NOTIFICATION_ACTIONS + union member
└── rbac.ts                                # EDIT (additive): notification:read / notification:manage

packages/api-client/src/schema.ts          # regenerated (committed)

apps/admin/src/
├── pages/notifications/                    # NEW — template editor + lead-times + delivery log
│   ├── notification-templates.tsx
│   ├── notification-templates.test.tsx
│   ├── notification-lead-times.tsx
│   ├── notification-log.tsx
│   └── notification-log.test.tsx
├── hooks/
│   ├── use-notification-templates.ts       # NEW (generated-client only)
│   ├── use-notification-lead-times.ts      # NEW
│   └── use-notification-log.ts             # NEW
└── locales/{en,hi}/translation.json        # EDIT (additive): notification.* i18n keys
```

**Structure Decision**: Web-application layout. The backend adds one self-contained
`NotificationsModule` mirroring `BillingModule`/`AdminRetentionModule` conventions (thin
controllers, request-scoped services holding logic + audit, ports with default adapters for
cross-feature seams). The frontend adds notification pages + generated-client hooks under
`apps/admin`, mirroring the existing `use-retention.ts` / admin retention page conventions.
Two brand-new delivery ports (recording 008-adjacent, certificate 013-adjacent) live next to
their owning feature's code so the seam reads where the lifecycle is, exactly as 002's
`notification.port.ts` and 003's `lobby-notification.port.ts` do. The new module imports only
`RbacModule` + `AuthModule` + `AuditModule` + `EmailModule` so the import graph stays acyclic
(consumer → `NotificationsModule`), matching the billing/admin-retention precedent.

## Complexity Tracking

No constitution violations — this section is intentionally empty. The one interface change
(additive `meetingCancelled`/`meetingRescheduled` on 002's `NotificationPort`) is recorded
under **Deferred dependencies → Owned seams this feature REPLACES** as an additive extension to
a port 016 is mandated to own, with a backward-compatible default adapter; it is not a
constitution deviation (Article XI freezes the *generated API contract*, not internal NestJS
port interfaces, and the change is additive).
