# Implementation Plan: Integrations — Calendar Sync, Webhooks & Public API

**Branch**: `019-integrations` | **Date**: 2026-06-14 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/019-integrations/spec.md`

## Summary

Feature 019 is the boundary where VideoMeet meets a customer's other tools, built on three real surfaces plus a hardened inbound boundary, all under the *same* security model as the app:

1. **Public API = the existing OpenAPI 3.1 contract under machine auth (no privilege escalation).** This feature does NOT author a parallel API. It adds a second authentication path — an **API key** and/or an **OAuth client-credentials** client — that resolves a synthetic `RequestActor` whose role + org feed the *unchanged* `PermissionsGuard` and the *unchanged* `EntitlementService` (015). An external caller can do exactly what its mapped role/permission allows within the org's entitlements and never more.
2. **Outbound webhooks.** Org-registered subscriptions to a catalog of trust-relevant event types; deliveries are HMAC-signed over canonical bytes, at-least-once with a stable idempotency key, retried with exponential backoff up to a bound (then marked failed), logged per attempt, and replayable. A server-authoritative `@Cron` dispatch sweeper (the established `FOR UPDATE SKIP LOCKED` + missed-tick pattern, Article X) drains a durable `WebhookDelivery` queue. Events are fanned out from the lifecycle the owning features already emit (002 meetings, 004 sessions, 008 recordings, 012 consent) via an in-process `IntegrationEventBus` seam.
3. **Calendar sync — the real adapter behind the 002 `CalendarSyncPort`, mock/no-live.** This feature replaces the unbound 002 seam with a real `MockCalendarSyncAdapter` that reconciles create/update/cancel against a per-org `CalendarConnection` mapping, resolves conflicts by the VideoMeet-authority rule, and Zod-validates inbound calendar callbacks before use. The port interface is unchanged (build-order obligation); CRM/file-storage connectors follow the same port pattern as stubs.
4. **Machine credentials + inbound boundary + rate limiting + audit.** Issue/scope/rotate/revoke with secrets hashed at rest (argon2id, the password precedent), shown once, never logged; inbound payloads Zod-validated + exactly-once; per-credential/org token-bucket rate limiting within plan entitlements; every action audited through the established `AuditPort` (009) with no secret in the record and no unaudited path.

The technical approach reuses every existing seam: `@repo/shared/rbac` (RBAC matrix + `MUTATING_/PRIVILEGED_PERMISSIONS`), `EntitlementService` (015), `AuditRecorder`/`AuditPort` + a new `INTEGRATION_ACTIONS` registry (009 pattern), the billing/notification inbound-webhook precedents (HMAC + canonical-bytes signing, Zod, idempotent ledger, `@Public()` controllers), the argon2id hashing service (001), the `@Cron` + `SELECT … FOR UPDATE SKIP LOCKED` sweeper pattern (002/015/016), and the admin SPA's generated-client + RHF/Zod/TanStack-Query/react-i18next conventions.

## Technical Context

**Language/Version**: TypeScript 5.9 (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS. ESM (`"type": "module"`, NodeNext).

**Primary Dependencies**: NestJS 11 (ESM) · Prisma 7.8 with `@prisma/adapter-pg` · `@nestjs/swagger` 11.4 → OpenAPI 3.1 · `@nestjs/schedule` (@Cron) · `class-validator`/`class-transformer` DTOs (global `ValidationPipe`) + **Zod** for external/inbound payloads · `node:crypto` (HMAC-SHA256 for webhook signing; argon2id via the existing `PasswordService` precedent for credential-secret hashing) · `nestjs-pino` (structured logs, secret redaction) · React 19 + Vite 7 · TanStack Query v5 · React Hook Form + Zod · react-i18next · `@repo/api-client` (openapi-typescript + openapi-fetch, generated + committed).

**Storage**: PostgreSQL 17 (dev: `postgresql://videomeet:videomeet@localhost:5434/videomeet`). New additive Prisma models only (no rewrite of any existing model). Non-declarative constraints (CHECK / partial unique indexes) in `prisma/migrations-extra/` if needed; the migration directory is the source of truth (Article XVI).

**Testing**: Vitest 4 (apps/api uses unplugin-swc + `.swcrc` decoratorMetadata for Nest DI; DB-integration tests hit the dev Postgres). @testing-library/react for apps/admin. Mocks: external providers behind ports (no live OAuth/provider/CRM/storage calls); MSW handlers generated from the OpenAPI contract for the admin SPA.

**Target Platform**: Linux server (apps/api, AWS Mumbai in prod) + browser SPA (apps/admin).

**Project Type**: Web application (NestJS API + React admin SPA in a pnpm monorepo).

**Performance Goals**: Public-API authorization parity with the app (the same guard chain; no measurable extra latency beyond one credential lookup). Webhook dispatch tick processes due deliveries idempotently each minute; a dead endpoint never blocks the platform (bounded retries, then marked failed + replayable). Rate limiter is an O(1) token-bucket check per request.

**Constraints**: Mock/no-live external connectivity tonight (Article XV — seams real + fully tested, live connectivity deferred behind unchanged ports). In-region residency (Article IV). Secrets hashed/encrypted at rest, never logged (Article XIII). Default-deny everywhere (Article VI). Tenant isolation at the data-access layer (Article VII). Contract-first + generated clients only (Articles XI/XIX).

**Scale/Scope**: One new API module (`IntegrationsModule`) with ~5 controllers (credentials, webhook subscriptions, webhook deliveries/replay, calendar connections, inbound callbacks) + the public-API auth path + dispatch/sweeper + the calendar adapter + the event-bus fan-out; 8 new Prisma models (+ 10 enums) + 1 new permission pair + 1 audit-action registry + ~10 error codes; admin SPA: 1 integrations section with 4 hooks (already-stubbed files present) + pages for credentials, webhooks, deliveries, calendar; en + hi i18n.

## Constitution Check

*GATE: evaluated before Phase 0 and re-evaluated after Phase 1 design. Result: PASS (no exceptions required).*

| Article | Requirement | How this plan complies |
| --- | --- | --- |
| I — Security by Default | Secure defaults, logged opt-out | Every integration surface is default-deny + Owner/Admin-gated + audited; a new credential is scoped no broader than its issuer; webhooks deliver only subscribed types; no insecure silent default. |
| II — Niche-Aware UX | Vertical-aware | Integration admin surfaces are org-config (vertical-neutral); webhook payloads carry the meeting/session refs the niche features already produce. No generic-only core workflow is introduced. |
| III — Low-Friction Joining | Link join, no account | Unaffected — integrations are an admin/developer surface, not a participant surface. |
| IV — Compliance Posture First (DPDP) | Residency, minimization, lawful basis | All secrets/credentials + processing stay in-region; only minimum non-sensitive metadata (ids/type/timestamp) leaves via a webhook/calendar reconcile; no bodies/files/media/secrets off-platform. |
| V — Workflow Over Bloat | Helps deliver/manage/prove | Integrations let customers automate session creation, react to events, and prove integration activity via audit — squarely (b)+(c). |
| VI — Least Privilege & Separation of Duties | Default-deny, Auditor read-only | A credential maps to the six-role matrix; over-scope rejected at issue; the same `PermissionsGuard` gates external calls; `integration:manage` is mutating + privileged (Owner/Admin, MFA-gated); the Auditor holds only `integration:read` (never in `MUTATING_PERMISSIONS`). |
| VII — Multi-Tenant Isolation | No cross-tenant, enforced at data layer | Every new model carries `organizationId`; public-API calls are org-scoped to the credential's org; inbound references resolved via stored org-owned refs (never client-asserted); cross-tenant access → 404/ignored. |
| VIII — Privacy & Consent | Lawful basis, append-only | This feature emits/fans out `consent.accepted` (owned by 012) — it does not collect consent. No new consent surface. |
| IX — Data Minimization & Retention | Configurable retention, deletion path | `WebhookDelivery` log retention env-default; payloads carry minimum metadata only. (Delivery-log retention wired via env default; a 014-style configurable bound is a later widening behind a seam.) |
| X — Server-Authoritative Scheduling | Idempotent, bucketed, missed-tick monitored | Webhook retry/backoff + calendar reconcile decided/executed server-side via a `@Cron` dispatch sweeper using `FOR UPDATE SKIP LOCKED`, idempotent (the `(eventId, subscriptionId)` ledger), bucketed by `nextAttemptAt`, missed-tick health-monitored (the 002/015/016 precedent). |
| XI — Contract-First API | Single OpenAPI contract | The public API IS the existing generated OpenAPI 3.1 contract; this feature adds auth + the owned integration-config endpoints to the same contract — no parallel surface, no hand-written types. |
| XII — Idempotency & Safe Retries | Idempotency keys, 409 on invalid transitions | Outbound deliveries carry a stable idempotency key + at-least-once retry; inbound processing is exactly-once via a unique ledger; invalid transitions (re-enable a revoked credential, replay a non-existent delivery, conflicting connect) → typed 409. |
| XIII — Observability | Correlation id, JSON logs, no console.log | Every integration request/delivery carries a correlation id; pino redaction already covers `*.secret`/`*.token`; new secret fields use those names so they are redacted; no `console.log`. |
| XIV — Tamper-Evident Audit | Append-only hash-chained, actor/action/target | Every integration action emits through the established `AuditPort`/`AuditRecorder` (009) via a new `INTEGRATION_ACTIONS` registry; no parallel store; no unaudited path (the audit write is part of the change tx); no secret in the record. |
| XV — Tests Mandatory | Acceptance coverage + negatives | Each US maps to a spec file (US1 authz parity + negatives, US2 signing/retry/replay, US3 reconcile + interface-unchanged, US4 credential lifecycle + redaction, US5 inbound exactly-once, US6 rate-limit + audit-completeness) + tenant-isolation + authorization-matrix suites (the 014 admin-* precedent). |
| XVI — Reproducible Migrations | Versioned migrations | One additive migration `20260612130000_integrations` (next in sequence); migrations dir is source of truth. |
| XVII — Type Safety & Boundary Validation | Strict TS, runtime validate every boundary | No `any`; class-validator DTOs for owned endpoints (whitelist + forbidNonWhitelisted) + Zod for inbound third-party payloads + the credential-presented secret; env Zod-validated. |
| XVIII — Quality Gates | Lint/type/test/contract gate merge | Plan targets the full gate set (`pnpm -r typecheck && lint && build`, sequential test); contract regen via `@repo/api-client generate`. |
| XIX — Generated Clients Only | App consumes generated client | The admin SPA consumes `@repo/api-client` only (the existing `apiClient.GET/POST` + `components['schemas']` pattern); no bespoke fetch. |
| XX — Frontend Testing & Contract-Driven Mocks | UI tests + OpenAPI mocks | Admin integration hooks/pages get component/i18n tests; HTTP mocked from the contract (MSW), the existing admin convention. |

**Initial gate**: PASS. **Post-design gate (after Phase 1)**: PASS — the data model, contracts, and seam bindings introduce no new violation; no `Complexity Tracking` entry is required.

## Deferred dependencies

Per the build-order rule (depend on a port with a safe default for capability owned by a higher-numbered/later slice; fill the seams this feature owns). 019 is the last feature, so there is no higher-numbered owner to stub against — instead these are *later-slice* deferrals behind unchanged ports, all recorded in spec Assumptions:

- **Live third-party connectivity** (real Google/Microsoft OAuth consent + live provider API calls) is DEFERRED behind the unchanged `CalendarSyncPort`. Tonight: a `MockCalendarSyncAdapter` reconciles create/update/cancel against a DB-backed mock mapping — no live OAuth/provider call. Live mode is an operational adapter swap with no interface change (the 008 LiveKit / 015 Razorpay / 016 email precedent).
- **CRM and file-storage connectors' live behavior** is DEFERRED. Tonight: the same port/adapter pattern is established with stub/safe-default adapters (`ConnectorPort` + no-op adapters); a `Connector` record models the connection so live behavior attaches later behind an unchanged port.
- **Automation recipes / partner ecosystem** (intake→CRM sync, auto-session-creation from external scheduling, certificate-delivery automation, marketplace) are **V2 (out of scope)** — built later on top of the webhook + public-API surface this feature ships.
- **Durable job-queue transport (BullMQ + Redis)** — the spec fixes delivery *behavior* (at-least-once, idempotent, exponential backoff, bounded, replayable, health-monitored), not the mechanism. Tonight uses the repo's standing scheduler (`@nestjs/schedule` + Postgres `FOR UPDATE SKIP LOCKED`); escalation to BullMQ+Redis is deferred until scale demands and requires no behavior change (Article X is satisfied either way).

**Seams this feature FILLS now (build-order obligation):**

- The **002 `CalendarSyncPort`** (declared-only, currently unbound in `MeetingsModule`): this feature provides the real `MockCalendarSyncAdapter` binding via an exported provider, WITHOUT changing the port interface. A test asserts the interface is unchanged and that a meeting create/update/cancel reconciles through `pushMeeting`/`removeMeeting`. (The existing port exposes `pushMeeting`/`removeMeeting`; an `update` reconciliation maps to `pushMeeting` upsert semantics, a `cancel` maps to `removeMeeting` — the interface stays frozen; see research R3.)
- The **lifecycle events the owning features emit** (002/004/008/012) are CONSUMED via a thin `IntegrationEventBus` seam so a domain event fans out to matching webhook subscriptions. The owning features are not re-implemented; the bus is fed alongside the points where they already record their audit events.

## Project Structure

### Documentation (this feature)

```text
specs/019-integrations/
├── plan.md              # This file
├── research.md          # Phase 0 output (decisions + rationale + alternatives)
├── data-model.md        # Phase 1 output (Prisma model additions)
├── quickstart.md        # Phase 1 output (local exercise guide)
├── contracts/           # Phase 1 output (endpoint contracts)
│   ├── README.md
│   ├── public-api-auth.md
│   ├── credentials.md
│   ├── webhooks.md
│   ├── webhook-deliveries.md
│   ├── calendar.md
│   └── inbound.md
├── checklists/          # pre-existing (requirements.md)
├── spec.md              # pre-existing
└── tasks.md             # Phase 2 output (/speckit.tasks — NOT created here)
```

### Source Code (repository root)

```text
apps/api/src/
├── integrations/                         # NEW — IntegrationsModule (this feature)
│   ├── integrations.module.ts            # wires controllers, services, ports; exports CALENDAR_SYNC_PORT binding
│   ├── integration-events.ts             # typed audit-event constructors (the *-events.ts precedent)
│   ├── integration-event-bus.ts          # in-process fan-out seam (domain event → webhook enqueue)
│   ├── credentials/
│   │   ├── credentials.controller.ts     # issue/scope/rotate/revoke/list (Owner/Admin)
│   │   └── credentials.service.ts        # argon2id hash-at-rest; once-shown plaintext; scope-bounds
│   ├── machine-auth.guard.ts             # NEW auth path: API key / OAuth bearer → RequestActor
│   ├── machine-auth.service.ts           # verify presented secret; resolve credential→role+org
│   ├── oauth-token.controller.ts         # @Public POST /oauth/token (client_credentials grant)
│   ├── rate-limit.guard.ts               # per-credential/org token bucket within entitlements
│   ├── webhooks/
│   │   ├── subscriptions.controller.ts   # register/enable/disable/delete (Owner/Admin)
│   │   ├── subscriptions.service.ts      # catalog-validated event types; signing-secret mint
│   │   ├── deliveries.controller.ts      # delivery-log read + replay (Owner/Admin)
│   │   ├── deliveries.service.ts         # enqueue, sign (HMAC canonical bytes), replay
│   │   ├── webhook-dispatch.sweeper.ts   # @Cron + FOR UPDATE SKIP LOCKED; backoff; bounded
│   │   ├── webhook-sender.port.ts        # outbound HTTP port + MockWebhookSenderAdapter (no live POST in tests)
│   │   └── event-catalog.ts              # the single-source-of-truth subscribable event types
│   ├── calendar/
│   │   ├── connections.controller.ts     # connect/disconnect (Owner/Admin)
│   │   ├── connections.service.ts        # per-org CalendarConnection mapping; audited
│   │   ├── mock-calendar-sync.adapter.ts # the REAL adapter behind 002 CalendarSyncPort (mock/no-live)
│   │   ├── calendar-reconciler.service.ts# create/update/cancel reconcile + conflict rule
│   │   └── inbound-calendar.controller.ts# @Public inbound callback; Zod-validated; exactly-once
│   ├── connectors/
│   │   ├── connector.port.ts             # same port pattern for CRM/file-storage (stubs)
│   │   └── noop-connector.adapter.ts     # safe-default stub adapters (V2 for live)
│   └── dto/                              # class-validator DTOs (request/response) + Zod inbound schemas
└── (rebindings) meetings/meetings.module.ts  # imports IntegrationsModule to rebind CALENDAR_SYNC_PORT

packages/shared/src/
├── audit.ts        # ADD INTEGRATION_ACTIONS registry (the *_ACTIONS precedent)
├── rbac.ts         # ADD 'integration:read' + 'integration:manage'; matrix + MUTATING/PRIVILEGED rows
└── integrations.ts # NEW — webhook event-type union, inbound Zod schemas shared with the admin/web (Article XX)

packages/database/prisma/
├── schema.prisma   # ADD MachineCredential, WebhookSubscription, WebhookDelivery, WebhookDeliveryAttempt,
│                   #     CalendarConnection, CalendarSyncMapping, Connector, ProcessedInboundEvent (+ 10 enums)
└── migrations/20260612130000_integrations/migration.sql

apps/api/src/audit/audit-recorder.service.ts  # ADD ...INTEGRATION_ACTIONS to KNOWN_ACTIONS
apps/api/src/common/error-codes.ts            # ADD integration error codes (403/409/429 semantics)
apps/api/src/config/env.ts                    # ADD integration env (signing, rate limit, retry bounds, oauth ttl)
apps/api/.env.example                         # document the new env

apps/admin/src/
├── hooks/                # use-machine-credentials.ts, use-webhooks.ts, use-webhook-deliveries.ts,
│                         #   use-calendar-connections.ts (generated-client only)
├── pages/integrations/   # credentials, webhooks, deliveries, calendar pages (RHF + Zod + TanStack Query)
├── components/integrations/  # shared integration UI
└── locales/en.ts, hi.ts  # ADD integration i18n keys (+ integrations-i18n.test.ts)

packages/api-client/src/schema.ts  # regenerated + committed after the API change (Article XIX)
```

**Structure Decision**: Web-application layout in the existing pnpm monorepo. A single new `IntegrationsModule` (apps/api) holds the owned surface, mirroring the per-feature module convention (thin controllers; request-scoped services with audit; ports with default adapters for cross-feature/external seams; a `@Cron` sweeper for server-authoritative firing). RBAC, audit-action, and shared-schema additions live in `@repo/shared`; data models in `packages/database`. The admin SPA gains an integrations section following the existing hooks/pages/locales conventions and consuming the generated client only. The `MeetingsModule` is edited only to import `IntegrationsModule` and rebind `CALENDAR_SYNC_PORT` (the 011 `MEETING_TEMPLATE_PORT` / 015 `PLAN_LIMITS_PORT` / 016 `NOTIFICATION_PORT` rebinding precedent) — no other feature's code is rewritten.

## Phase 0 — Research

See [research.md](./research.md). It resolves every `/speckit.clarify` focus item (C1–C7 in spec Clarifications) into a concrete technical decision with rationale and rejected alternatives: the webhook event catalog + delivery/signing/retry/replay mechanics (R1/R2/R6), the machine-auth model + RBAC/entitlement mapping + rate limiting (R4/R5/R7), the calendar adapter filling the 002 seam + conflict rule (R3/R8), the inbound exactly-once boundary (R9), credential-secret hashing (R10), and audit emission (R11). No `NEEDS CLARIFICATION` remains.

## Phase 1 — Design & Contracts

- [data-model.md](./data-model.md) — the additive Prisma models (`MachineCredential`, `WebhookSubscription`, `WebhookDelivery`, `CalendarConnection`, `CalendarSyncMapping`, `Connector`, `ProcessedInboundEvent`) with fields, relations, indexes, tenant scoping, and lifecycle/state machines.
- [contracts/](./contracts/) — per-surface endpoint contracts (method, path, request/response DTO shape, error codes incl. 403/409/429 semantics), derived from the OpenAPI-first approach: `public-api-auth.md`, `credentials.md`, `webhooks.md`, `webhook-deliveries.md`, `calendar.md`, `inbound.md`.
- [quickstart.md](./quickstart.md) — how to exercise the feature locally (issue a credential, call the public API, register + trigger + replay a webhook, connect a calendar + reconcile, send an inbound callback) plus the gate commands.
- **Agent context update** — the `CLAUDE.md` plan reference is repointed to this plan (see Mandatory Post-Execution step).

## Complexity Tracking

> No Constitution Check violations. No exceptions required. This section is intentionally empty.
