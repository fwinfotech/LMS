# Tasks: Integrations — Calendar Sync, Webhooks & Public API

**Input**: Design documents from `specs/019-integrations/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `019-integrations`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance
criterion non-optional, and this feature carries **four P1 critical paths** (plan Constitution Check XV; SC-001…SC-015
each map to a test). The template's "tests optional" rule is overridden. The highest-coverage critical paths carry
**negatives**: **(a)** the **public-API authorization parity + no-escalation** — a machine credential can perform an
operation **iff** its mapped role/permission allows it within the org's entitlements (the **same** `PermissionsGuard`
+ `EntitlementService` result the app gives that role); an out-of-mapping operation → **403 PERMISSION_DENIED**; a
cross-org access → **404 NOT_FOUND**; an entitlement-gated op the org lacks → denied; a **revoked/expired** credential
→ **401** on every call; an `AUDITOR`-mapped credential can perform **no** mutating call (the matrix invariant)
(SC-001/FR-001…FR-004; US1). **(b)** the **webhook signing + at-least-once/idempotent/retried/replayable delivery** —
a delivered payload carries a valid **HMAC-SHA256 over canonical bytes** recomputable from the subscription secret and
**any mutation breaks it**; only **subscribed** event types deliver (an unsubscribed type delivers nothing; an unknown
type is **rejected** `400 UNKNOWN_EVENT_TYPE`); a failed delivery **retries with exponential backoff** up to
`WEBHOOK_MAX_ATTEMPTS` (each attempt logged) then `FAILED` (not infinite, still replayable); every retry + **replay**
reuses the **same idempotency key**; payloads carry **only ids/type/timestamp** (never bodies/files/media/secrets)
(SC-005/SC-006/SC-007/FR-011…FR-017; US2). **(c)** the **calendar reconcile through the unchanged 002 port** — a
meeting **create/update/cancel** reconciles a corresponding **create/update/cancel** on the connected (mock) calendar
through the **002 `CalendarSyncPort` with the interface UNCHANGED** (`pushMeeting`/`removeMeeting`); a cancelled
meeting never leaves an **active** external entry; inbound payloads are **Zod-validated before use**; a conflict
resolves by the **VideoMeet-authority** rule; the adapter is **mock/no-live** (SC-008/FR-018…FR-021; US3). **(d)** the
**credential lifecycle + secret security** — an issued credential returns its plaintext secret **exactly once** and
thereafter the store holds only a **one-way argon2id hash** (not re-readable); a **rotated** credential's old secret
**stops working**; a **revoked** credential is **refused** on every call; an **over-scope** request is **rejected** at
issue `403 INTEGRATION_SCOPE_EXCEEDS_ISSUER` (no escalation, no out-ranking the issuer); **no** secret ever appears in
logs or any audit record (SC-002/SC-003/SC-004/FR-006…FR-010; US4). Plus the **inbound exactly-once boundary** (valid
applied once; duplicate/stale → no-op; unknown/cross-tenant ref → ignored, never a row; malformed/unverified →
rejected before any logic; sender authenticated by a verifiable signature, SC-009/FR-023; US5), **rate limiting within
entitlements** (over-limit → typed **429 RATE_LIMIT_EXCEEDED** + `Retry-After`; within-limit succeeds; respects the
plan allowance, SC-010/FR-005; US6), **audit completeness with no unaudited path + no secret** (every credential
change, subscription change, delivery outcome, replay, calendar connect/disconnect/reconcile writes an `integration.*`
event to the **009** hash-chained store in-tx, SC-011/FR-024; US6), **default-deny + Auditor read-only everywhere**
(SC-012/FR-025), and **zero cross-organization exposure across every surface** (SC-013/FR-026). Within each user-story
phase the API test tasks come **first** and MUST fail before the implementation tasks make them pass. The pure tests
(the canonical-JSON signer, the backoff function, the event-catalog membership predicate, the scope-bounds predicate)
are **unit** tests (no HTTP, no DB); everything else is integration over a booted Nest app (the 001–018
`apps/api/test/helpers.ts` pattern) against the dev Postgres
(`DATABASE_URL` → `postgresql://videomeet:videomeet@localhost:5434/videomeet`). **No live SFU / OAuth / provider /
CRM / storage / outbound-POST is made** — every external surface is behind a port with a mock adapter
(`MockCalendarSyncAdapter`, `MockWebhookSenderAdapter`, `NoopConnectorAdapter`); the webhook dispatch sweeper is
disabled under `NODE_ENV=test` and exercised by **direct invocation** (Article X precedent). The TEST gate runs
package suites **sequentially** (`pnpm -r --workspace-concurrency=1 test`).

**Organization**: Tasks are grouped by user story (US1–US6 from spec.md, each its own phase) so each story is an
independently implementable, independently testable increment. Per the feature-specific standing decisions this feature
has **two jobs**: it **OWNS** the genuinely-new integration plumbing (the public-API machine-auth path + RBAC/entitlement
mapping, the webhook subscription + signed/at-least-once/idempotent/retried/replayable delivery pipeline + replay, the
machine-credential model with hashed secrets, rate limiting, the inbound exactly-once boundary, and the audit emission
of every integration action), and it **FILLS the 002 `CalendarSyncPort` seam** (build-order obligation — it replaces the
declared-only/unbound port with the **real** `MockCalendarSyncAdapter` reconciling create/update/cancel, **interface
unchanged**) and **CONSUMES the lifecycle events** the owning features already emit (002 meetings, 004 sessions, 008
recordings, 012 consent) via a thin in-process `IntegrationEventBus` to fan out as webhooks + calendar reconciliations.
It **REUSES — does not duplicate**: the existing six-role RBAC matrix + `PermissionsGuard` + `MUTATING_/PRIVILEGED_PERMISSIONS`
(`@repo/shared/rbac`), the 015 `EntitlementService`, the **frozen** `AuditPort`/`AuditRecorder` + the feature-prefixed
`*_ACTIONS` registry pattern (009 — emit through it, never a parallel store), the billing (015) + notification (016)
**inbound-webhook precedents** (HMAC + canonical-bytes signing, Zod validation, the idempotent `ProcessedWebhookEvent`
ledger, `@Public()` controllers), the argon2id `PasswordService` hashing precedent (001) for credential secrets +
AES-256-GCM encrypted-at-rest (the `*_ENC_KEY` precedent) for the reproducible webhook signing secret, the `@Cron` +
Postgres `SELECT … FOR UPDATE SKIP LOCKED` sweeper pattern (002/015/016) for server-authoritative dispatch, the
`@OrgScoped` + `@RequirePermission` + `TenantPrismaService` + privileged-MFA-gate stack (001/RBAC), the `AppException`
typed-error envelope + `CursorPaginationQueryDto`, and the existing `apps/admin` MSW + `@repo/api-client` +
react-i18next (en+hi) test layer.

**This feature FILLS the 002 `CalendarSyncPort` seam (build-order obligation — with proof tests).** Per the
orchestrator's owned-capability rule it **REPLACES the unbound/declared-only port binding with the real
`MockCalendarSyncAdapter`** — the port's `pushMeeting`/`removeMeeting` **interface is UNCHANGED** (update = upsert via
`pushMeeting`, cancel = `removeMeeting`); the `MeetingsModule` is edited **only** to import `IntegrationsModule` and
rebind `CALENDAR_SYNC_PORT` (the 011 `MEETING_TEMPLATE_PORT` / 015 `PLAN_LIMITS_PORT` / 016 `NOTIFICATION_PORT`
rebinding precedent) — **no meeting service or `.ics` export is rewritten**. A test asserts the interface shape is
unchanged AND that each lifecycle action produces the right `CalendarSyncMapping` transition (SC-008). 019 is the
**last** feature, so there is **no higher-numbered owner to stub against** — the remaining deferrals (live provider
connectivity, CRM/file-storage **live** behavior, the durable BullMQ transport, automation recipes) are **later-slice**
deferrals behind **unchanged** ports, recorded in plan.md "Deferred dependencies"; tonight ships the **mock/no-live**
adapters + the full behavior + the seams.

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US6 — present only on the per-story backend phase tasks (Phases 3–8); Setup / Foundational /
  Client-regen / Frontend / Cross-cutting carry none, except the consolidated frontend tasks which are tagged by the
  story whose surface they implement
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): **schema/shared → owned API (contract-first) →
  emit OpenAPI + regenerate `@repo/api-client` → seam-fill + proofs → frontend → cross-cutting.** The owned
  read/config endpoints land across the backend phases; the client is regenerated **once** after the last
  contract-changing backend phase (Phase 9, after US6 / before the frontend phase) so the admin surfaces consume a
  stable contract. The `CALENDAR_SYNC_PORT` rebind (US3) + the event-bus fan-out wiring change **no** HTTP contract
  (the port is a TypeScript interface, not a route) — they carry no client-regen step.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's RBAC permissions, the integration audit-action registry, the shared webhook
event-catalog + inbound Zod schemas, the integration error codes, and the integration env (signing, rate limit, retry
bounds, OAuth TTL) that **every** user story depends on. **No new runtime dependency is introduced** — the audit emit
is the existing 009 `AuditRecorder`, the RBAC matrix + guard + MFA gate are the existing 001/RBAC stack, HMAC/argon2id
are `node:crypto` + the existing `PasswordService`, and the read/config surfaces reuse the existing NestJS +
`@nestjs/swagger` + `@repo/api-client` + MSW stack from 001–018. No behavior changes here beyond exposing the new
(unused-until-wired) permissions/actions/schemas/env.

### Shared RBAC + audit catalog + event catalog (`packages/shared`)

- [X] T001 [P] Add the two new integration permissions to `PERMISSIONS` in `packages/shared/src/rbac.ts` in a clearly-headed "Feature 019 — integrations" block, exactly per [contracts/README.md](./contracts/README.md) "Permissions used / added": **`integration:read`** (read — credentials/webhooks/deliveries/calendar list + delivery-log views) and **`integration:manage`** (mutating + privileged — issue/scope/rotate/revoke a credential, register/change/delete a subscription, replay a delivery, connect/disconnect a calendar). Grant in `ROLE_PERMISSIONS`: **`integration:read`** to **OWNER, ADMIN, AUDITOR** (the compliance-read roles — mirrors `audit:read`); **`integration:manage`** to **OWNER, ADMIN only** (never AUDITOR/HOST/ASSISTANT/PARTICIPANT). Add `integration:manage` to **both** `MUTATING_PERMISSIONS` **and** `PRIVILEGED_PERMISSIONS` (MFA-gated, the privileged-rows precedent); leave `integration:read` **out** of both sets (the Auditor read-only invariant — an `AUDITOR`-mapped machine credential inherits read-only automatically). Additive only — no existing cell is changed.
- [X] T002 [P] Extend the shared **audit catalog** `packages/shared/src/audit.ts` with a new `INTEGRATION_ACTIONS` const block (mirroring `BILLING_ACTIONS` / `NOTIFICATION_ACTIONS` / `ADMIN_ACTIONS`) per data-model.md + the contracts — the complete owned-action set with **no unaudited path** (FR-024): `integration.credential_issued`, `integration.credential_scope_set`, `integration.credential_rotated`, `integration.credential_revoked`, `integration.access_denied`, `integration.webhook_subscription_created`, `integration.webhook_subscription_updated`, `integration.webhook_subscription_deleted`, `integration.webhook_delivery_succeeded`, `integration.webhook_delivery_failed`, `integration.webhook_delivery_replayed`, `integration.calendar_connected`, `integration.calendar_disconnected`, `integration.calendar_reconciled`, `integration.inbound_rejected`. Export `INTEGRATION_ACTIONS` + the `IntegrationAction` union type. This is the **single** place these actions are defined; the recorder allow-list (T004) and the typed event constructors (T015) consume them — they do not re-declare them.
- [X] T003 [P] Create the shared integration contract `packages/shared/src/integrations.ts` (NEW — the single source of truth the API **and** the admin SPA both import, Article XX) per [contracts/webhooks.md](./contracts/webhooks.md) + [contracts/inbound.md](./contracts/inbound.md): the closed `WEBHOOK_EVENT_TYPES` tuple (`meeting.created`, `meeting.updated`, `meeting.cancelled`, `session.started`, `session.ended`, `recording.ready`, `consent.accepted`) + the `WebhookEventType` union + an `isWebhookEventType()` membership predicate (the catalog-membership check used at subscription time, default-deny on unknown); the `inboundCalendarEventSchema` Zod schema (`externalEventId`, `changeType: 'updated'|'cancelled'`, `externalCalendarId`, `occurredAt`) for the inbound boundary; and the canonical minimum-metadata payload type (`{ id, type, occurredAt, organizationId, data }` — ids/type/timestamp only). No secrets, no bodies — the data-minimization contract lives here. Surface all new exports from the barrel `packages/shared/src/index.ts` (alongside the existing `*_ACTIONS`/`PERMISSIONS` re-exports): re-export `INTEGRATION_ACTIONS` + `type IntegrationAction`, the `WEBHOOK_EVENT_TYPES`/`WebhookEventType`/`isWebhookEventType`/`inboundCalendarEventSchema` from `./integrations.js`; the new `Permission` members ride the existing `PERMISSIONS`/`Permission` re-export. Confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T001, T002).

### Shared matrix test (the Auditor read-only guarantee)

- [X] T004 [P] Register `INTEGRATION_ACTIONS` in the recorder allow-list `apps/api/src/audit/audit-recorder.service.ts`: add `INTEGRATION_ACTIONS` to the imports from `@repo/shared` and spread `...INTEGRATION_ACTIONS` into the `KNOWN_ACTIONS` set (the taxonomy gate — an unknown action throws "Unknown audit action" at emit; the fifteen `integration.*` actions T015 emits must be known so the in-tx audit write passes). Additive — no existing catalog entry is touched.
- [X] T005 [P] Extend the RBAC matrix test `packages/shared/src/rbac.test.ts` (the matrix encoder that already asserts AUDITOR holds zero `MUTATING_PERMISSIONS` and `PRIVILEGED_PERMISSIONS` covers exactly the Owner/Admin-only rows): add the two new permissions' expected holders to the **`EXPECTED_MATRIX`** row map (the `Record<Permission, readonly OrgRole[]>` literal — `integration:read` → `['OWNER','ADMIN','AUDITOR']`; `integration:manage` → `['OWNER','ADMIN']`). **Ordering note:** because `EXPECTED_MATRIX` is typed `Record<Permission, …>`, adding the two members to the `Permission` union in T001 makes `packages/shared` **fail typecheck** until this map is completed — so T005 must land **with/after T001** (same Setup phase, same package; the `[P]` flag still holds against *other* packages' Setup tasks, but T001→T005 within `@repo/shared` is a hard intra-package dependency). The existing "AUDITOR holds none of `MUTATING_PERMISSIONS`" assertion then **automatically** proves an Auditor (and an `AUDITOR`-mapped machine credential) can perform no integration write (SC-012/C5); the "`PRIVILEGED_PERMISSIONS` covers exactly the Owner/Admin-only rows" assertion proves `integration:manage` is MFA-gated while `integration:read` (held by AUDITOR too) stays out of `PRIVILEGED_PERMISSIONS`. This is the canonical place SC-012's matrix guarantee is pinned (the per-route 403 is exercised in the cross-cutting suite, T067).

### API error codes + env

- [X] T006 [P] Add the integration **error codes** to `apps/api/src/common/error-codes.ts` exactly per [contracts/README.md](./contracts/README.md) "Error codes" (the `AppException` typed-envelope precedent; additive — no existing code changed): `INTEGRATION_SCOPE_EXCEEDS_ISSUER` (403), `CREDENTIAL_REVOKED` (401), `CREDENTIAL_EXPIRED` (401), `UNKNOWN_EVENT_TYPE` (400), `WEBHOOK_SUBSCRIPTION_DISABLED` (409), `DELIVERY_NOT_REPLAYABLE` (409), `CALENDAR_ALREADY_CONNECTED` (409), `CALENDAR_NOT_CONNECTED` (409), `RATE_LIMIT_EXCEEDED` (429), `INBOUND_VALIDATION_FAILED` (400). Reuse the existing `PERMISSION_DENIED` (403), `MFA_ENROLLMENT_REQUIRED` (403), `INVALID_TOKEN` (401), `NOT_FOUND` (404), `VALIDATION_FAILED` (400) — do not re-add.
- [X] T007 [P] Add the integration env vars to `apps/api/src/config/env.ts` `envSchema` + the `ApiEnv` interface + the `loadApiEnv` mapping (the boundary-validation rule, Article XVII; mirrors the existing billing/notification env entries), with **safe dev/test defaults** so dev/test work with none set, exactly per [quickstart.md](./quickstart.md) §2: `WEBHOOK_MAX_ATTEMPTS` (`z.coerce.number().int().min(1)`, default `6`), `WEBHOOK_BACKOFF_BASE_SEC` (default `30`), `WEBHOOK_DISPATCH_SWEEP_ENABLED` (`z.coerce.boolean()`, default `false` — the sweeper is invoked directly in tests, Article X), `OAUTH_TOKEN_TTL_SEC` (default `900`), `INTEGRATION_RATE_LIMIT_PER_MIN` (default `600` — the safe-permissive default when no plan entitlement is set), `INTEGRATION_SIGNING_ENC_KEY` (base64 32-byte AES-256-GCM key for the webhook signing-secret-at-rest; dev default = 32 zero bytes, the `*_ENC_KEY` precedent). Add the matching readonly fields + mapping. Document them in `apps/api/.env.example` with the safe defaults. Add explicit pino `redact` paths for the new secret columns (`*.secretHash`, `*.signingSecretEnc`, `*.secret`, `*.signingSecret`) in the logger config so no secret is ever logged (Article XIII / FR-008 / FR-027).

**Checkpoint**: The shared permissions + integration audit actions + event catalog + inbound Zod schema exist and are
matrix-pinned (Auditor/`AUDITOR`-credential holds none of the new mutating permission), the recorder accepts the
fifteen `integration.*` actions, the error codes + env (signing/rate/retry/oauth) are configured, and secret fields are
redacted. **Nothing is wired into a route yet** — Foundational + the user stories build on this base.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The additive persistence (the eight models + ten enums + `Organization` back-relations + the single
migration + the partial-unique-index extra SQL, Article XVI), the `IntegrationsModule` skeleton, and the cross-cutting
**owned** building blocks every user story composes — the typed integration audit-event constructors, the in-process
`IntegrationEventBus` fan-out seam, and the outbound `WebhookSenderPort` + `MockWebhookSenderAdapter`. Per the plan's
Structure Decision this blocks **every** user story: no owned credential/webhook/calendar/inbound surface can be built
until the models, the module, and the shared seams exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T008 Add the **ten new enums** + **eight new models** to `packages/database/prisma/schema.prisma` in a clearly-headed "Feature 019 — integrations (calendar sync, webhooks, public API)" sub-block, **exactly** per [data-model.md](./data-model.md) §1–§7 (additive — **no existing model/column is rewritten**): enums `MachineCredentialKind`, `MachineCredentialStatus`, `WebhookSubscriptionStatus`, `WebhookDeliveryStatus`, `CalendarProvider`, `CalendarConnectionStatus`, `CalendarMappingState`, `ConnectorKind`, `ConnectorStatus`, `InboundEventSource`; models `MachineCredential` (`organizationId`, `kind`, `status @default(ACTIVE)`, `label`, `keyId @unique`, `secretHash`, `mappedRole OrgRole`, `permissionSubset String[] @default([])`, `issuedByAccountId`, `lastUsedAt?`, `expiresAt?`, `rotatedAt?`, `revokedAt?`, timestamps, `@@index([organizationId, status])`, `@@index([organizationId, kind])`), `WebhookSubscription` (`organizationId`, `status @default(ENABLED)`, `url`, `eventTypes String[]`, `signingSecretEnc`, `createdByAccountId`, `deletedAt?`, timestamps, `deliveries WebhookDelivery[]`, `@@index([organizationId, status])`), `WebhookDelivery` (`organizationId`, `subscriptionId`, `eventType`, `idempotencyKey`, `payload Json`, `status @default(PENDING)`, `attempt @default(0)`, `maxAttempts`, `nextAttemptAt`, `lastResponseCode?`, `deliveredAt?`, `failedAt?`, `replayOfDeliveryId?`, `correlationId`, timestamps, `attempts WebhookDeliveryAttempt[]`, `@@unique([subscriptionId, idempotencyKey, replayOfDeliveryId])`, `@@index([status, nextAttemptAt])`, `@@index([organizationId, createdAt(sort: Desc)])`), `WebhookDeliveryAttempt` (`deliveryId`, `attemptNumber`, `responseCode?`, `outcome`, `occurredAt @default(now())`, `@@index([deliveryId, attemptNumber])`), `CalendarConnection` (`organizationId`, `provider`, `status @default(CONNECTED)`, `accountLabel?`, `connectedByAccountId`, `disconnectedAt?`, timestamps, `mappings CalendarSyncMapping[]`, `@@index([organizationId, provider, status])`), `CalendarSyncMapping` (`organizationId`, `connectionId`, `meetingId`, `externalEventId`, `state @default(PENDING)`, `lastSyncedAt?`, timestamps, `@@unique([connectionId, meetingId])`, `@@index([organizationId, state])`), `Connector` (`organizationId`, `kind`, `status @default(CONNECTED)`, `label?`, `connectedByAccountId`, `disconnectedAt?`, timestamps, `@@index([organizationId, kind, status])`), `ProcessedInboundEvent` (`source`, `externalEventId`, `organizationId?`, `correlationId`, `appliedAt @default(now())`, `@@unique([source, externalEventId])`, `@@index([organizationId])`). All org-owned models carry `organization Organization @relation(... onDelete: Cascade)`.
- [X] T009 Add the additive `Organization` back-relations to the `Organization` model in `packages/database/prisma/schema.prisma` (the additive-relation pattern every feature uses) per data-model.md §8: `machineCredentials MachineCredential[]`, `webhookSubscriptions WebhookSubscription[]`, `webhookDeliveries WebhookDelivery[]`, `calendarConnections CalendarConnection[]`, `calendarSyncMappings CalendarSyncMapping[]`, `connectors Connector[]`. **No other existing model gains a relation** — `CalendarSyncMapping.meetingId` references a meeting **by id through the tenant client**, not by FK (the denormalized-reference pattern, to avoid altering the `Meeting` model); `ProcessedInboundEvent` carries no `organization` relation (it is a platform-level ledger, org resolved via the stored connection ref) (depends on T008).
- [X] T010 Create and apply the single additive migration: `pnpm --filter @repo/database migrate:dev -- --name integrations` (filed `packages/database/prisma/migrations/20260612130000_integrations/` — the next timestamp after `20260612120000_analytics`, so a fresh `prisma migrate deploy` of all migrations in order succeeds). Append to the migration's SQL (or `prisma/migrations-extra/`) the **partial unique index** Prisma cannot express declaratively (Article XVI): `CREATE UNIQUE INDEX … ON "CalendarConnection"("organizationId","provider") WHERE status = 'CONNECTED';` (enforces one CONNECTED connection per (org, provider) → the `CALENDAR_ALREADY_CONNECTED` invariant). It alters **no** existing model. Regenerate the client (`postinstall` / `pnpm --filter @repo/database db:generate`). Verify with a **fresh-DB** `prisma migrate deploy` of all migrations in order, not just `migrate status` against the dev DB (depends on T008, T009).
- [X] T011 [P] Register the seven org-owned of the eight new models in the tenant boundary `packages/database/src/tenant.ts` `TENANT_OWNED_MODELS` block (so every human/admin read/write goes through `TenantPrismaService` and another org is `NOT_FOUND` by construction, Article VII / FR-026): add `MachineCredential`, `WebhookSubscription`, `WebhookDelivery`, `WebhookDeliveryAttempt`, `CalendarConnection`, `CalendarSyncMapping`, `Connector` (each `organizationId`-scoped). `ProcessedInboundEvent` is **NOT** tenant-owned (a platform-level exactly-once ledger written from the `@Public()` inbound path with the org resolved via the stored connection ref, never client-asserted — the billing `ProcessedWebhookEvent` precedent) — document this. Re-export the eight model types + the ten enum types from `packages/database/src/index.ts` under a "Feature 019 — integrations" block (depends on T008).

### Owned seams + `IntegrationsModule` skeleton (`apps/api`)

- [X] T012 [P] Create the typed integration audit-event constructors `apps/api/src/integrations/integration-events.ts` (NEW — mirrors `billing-events.ts`/`admin-events.ts`; FR-024): typed builders for the fifteen `INTEGRATION_ACTIONS` (`integrationCredentialIssued`, `…ScopeSet`, `…Rotated`, `…Revoked`, `integrationAccessDenied`, `integrationWebhookSubscriptionCreated/Updated/Deleted`, `integrationWebhookDeliverySucceeded/Failed/Replayed`, `integrationCalendarConnected/Disconnected/Reconciled`, `integrationInboundRejected`) that produce the `AuditEventInput` the **unchanged** `AuditRecorder.record(event, tx)` consumes — carrying actor (or the acting machine credential id) / action / `targetType` / `targetId` / `oldValue`/`newValue` (changed fields / references only) / correlation id, **never** a secret (no `secret`/`secretHash`/`signingSecret` ever placed in a record — only a `credentialId`/`keyId`/subscription-id reference, FR-010/FR-027). They consume `INTEGRATION_ACTIONS` from `@repo/shared` (T002) — they do not re-declare the action strings (depends on T002).
- [X] T013 [P] Create the in-process `IntegrationEventBus` fan-out seam `apps/api/src/integrations/integration-event-bus.ts` (NEW — the thin domain-event → integration-side-effect seam the owning features feed alongside their existing audit emit; the build-order CONSUME obligation): a typed `emit(event: IntegrationDomainEvent)` where `IntegrationDomainEvent` is the discriminated union of `{ type: WebhookEventType, organizationId, occurredAt, data }` for the catalog events (meeting created/updated/cancelled, session started/ended, recording ready, consent accepted) plus a meeting-lifecycle variant the calendar reconciler consumes. The bus has **registered handlers** (the webhook enqueue service, T032; the calendar reconciler, T047) and is fed by the owning features at the points they already record audit — **the owning features are not re-implemented**; the wiring into the meeting/session/recording/consent emit points is done in the respective user-story phases (US2 wires webhook fan-out, US3 wires calendar reconcile). Synchronous in-process for tonight (no BullMQ — deferred per plan); enqueue is idempotent on `(subscription, idempotencyKey)`. Pure of secrets/content.
- [X] T014 [P] Create the outbound `WebhookSenderPort` + `MockWebhookSenderAdapter` `apps/api/src/integrations/webhooks/webhook-sender.port.ts` (NEW — the external-HTTP seam so **no live POST** is made in dev/tests, the adapter-mock precedent): the `WebhookSenderPort` interface (`send({ url, headers, body }): Promise<{ statusCode: number } | { unreachable: true }>`) + the `WEBHOOK_SENDER_PORT` symbol + a `MockWebhookSenderAdapter` that **records** each request (url, headers incl. `X-VideoMeet-Signature`/`X-VideoMeet-Event-Id`, body) for test assertions and returns a configurable outcome (2xx success / 5xx / unreachable) so the retry/backoff path is exercisable. A live `HttpWebhookSenderAdapter` is a later slice behind the unchanged port (recorded in plan Deferred dependencies).
- [X] T015 [P] Create the `IntegrationsModule` skeleton `apps/api/src/integrations/integrations.module.ts` (NEW — the owned integration module, a 015/016-sibling) importing `AuthModule`, `RbacModule`, `AuditModule` (for the `AuditRecorder`), `BillingModule`/the `EntitlementService` provider (015, for entitlement-derived rate limits + entitlement checks), and the `DatabaseModule`/tenant client; provide `IntegrationEventBus` (T013), `MockWebhookSenderAdapter` bound to `WEBHOOK_SENDER_PORT` (T014), and `MockCalendarSyncAdapter` bound to `CALENDAR_SYNC_PORT` (added in US3, T046) — leave the controllers/services empty for now (US1–US6 add them). **Also** ensure the module **exports** `CALENDAR_SYNC_PORT` + `IntegrationEventBus` so `MeetingsModule` can import it to rebind the 002 calendar seam and feed the bus (US3, the `useExisting`/cross-module pattern). Register `IntegrationsModule` in `apps/api/src/app.module.ts`. The acyclic import graph: `IntegrationsModule` imports billing/audit/auth/rbac; `MeetingsModule` imports `IntegrationsModule` (one direction) (depends on T012, T013, T014).

**Checkpoint**: The eight models are migrated (additive, after analytics) + the partial-unique index applied + tenant-registered;
the integration-event constructors, the `IntegrationEventBus`, and the `WebhookSenderPort` + mock seam exist; the
`IntegrationsModule` is wired into the app and exports the calendar port + event bus. **No HTTP contract or behavior
has changed yet** — every owned route, the credential/webhook/calendar services, the `CALENDAR_SYNC_PORT` rebind, and
the event-bus fan-out land in the user-story phases. User-story phases can begin.

---

## Phase 3: User Story 4 — An Owner issues, scopes, rotates, and revokes machine credentials with secrets secured (Priority: P1) 🎯 MVP

> Sequenced **first** among the user stories (ahead of US1) per the plan's security-foundation ordering: the
> machine-credential model is the substrate US1 (the public-API machine-auth path) authenticates against — US1's
> `MachineAuthGuard` verifies a presented secret against the `secretHash` this story issues — so the credential
> lifecycle + scope-bounds + hashing must exist before the public-API auth path can be proven.

**Goal**: Deliver the owned **machine-credential lifecycle** — the
`POST`/`GET`/`POST :id/rotate`/`POST :id/revoke`/`PATCH :id/scope /orgs/:orgId/integrations/credentials` surface
(contract-first, audited, MFA-gated), the `MachineCredential` service that **argon2id-hashes the secret at rest**
(shown once, never re-readable, never logged), and the **scope-bounds invariant** that rejects an over-scoped issue at
creation (no escalation, never broader than the issuer's authority or the org's entitlements).

**Independent Test** (spec US4): issue a credential → the plaintext secret is returned **exactly once** and thereafter
the store holds only a **hash**; scope it to a permission subset (ties to US1); **rotate** it → the old secret stops
working, the new one works; **revoke** it → it is immediately refused on every call; the secret **never** appears in
logs; each issue/scope/rotate/revoke is **audited** with **no secret** in the record, org-scoped; an over-scope request
is **rejected** at issue; the Auditor cannot issue/rotate/revoke (403); cross-tenant is 404.

**Why first** (plan: "Secure, revocable credentials are the security foundation of the public-API and webhook surfaces —
without them an integration is an unrevocable, over-broad key"). **CRITICAL PATH (d) — the lifecycle + redaction +
scope-bounds negatives.**

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T016 [P] [US4] Unit test `apps/api/src/integrations/credentials/credentials.service.spec.ts` (PURE, no HTTP/DB — the scope-bounds predicate + the secret-hashing contract, SC-002/SC-003/SC-004) — assert the pure `assertScopeWithinBounds(mappedRole, permissionSubset, issuerRole, orgEntitlements)` predicate: a `mappedRole`/`permissionSubset` **within** `ROLE_PERMISSIONS[mappedRole]` AND ≤ the issuer's authority AND ≤ org entitlements **passes**; an over-scope (a subset member not in the mapped role, a `mappedRole` outranking the issuer, or beyond entitlements) **throws** `INTEGRATION_SCOPE_EXCEEDS_ISSUER` (no escalation at creation, C5); assert the secret-format/hash helpers — `mintSecret()` returns a `vmk_<keyId>.<plaintext>` shaped value, `hashSecret(plaintext)` is argon2id (verify-only, not reproducible), `verifySecret(presented, hash)` is true for the right secret and false otherwise; assert **no** helper ever returns/logs the plaintext after issue. The canonical place SC-003's no-escalation + SC-004's hash-only rules are pinned.
- [X] T017 [P] [US4] Integration test `apps/api/test/us4-credential-lifecycle.spec.ts` (CRITICAL PATH (d), SC-002/SC-003/SC-004/SC-011/SC-012/SC-013, FR-006…FR-010/FR-024) — the **HTTP** credential surface over the booted app: **US4-AS1 (issue → once → hash-only)**: an Owner/Admin (MFA) `POST /orgs/:orgId/integrations/credentials { kind:'API_KEY', label, mappedRole:'HOST', permissionSubset:['meeting:create','meeting:read'] }` → 201 with the plaintext `secret` present **exactly once**; a follow-up `GET …/credentials` lists the item with **no** `secret`/`secretHash` field; assert the stored row holds only a hash (the plaintext cannot be re-read); an `integration.credential_issued` event exists (actor, credentialId, kind, mappedRole, subset — **no secret**). **US4-AS2/SC-003 (over-scope rejected)**: an Admin issuing a credential `mappedRole:'OWNER'` (outranking the Admin) → 403 `INTEGRATION_SCOPE_EXCEEDS_ISSUER`; a `permissionSubset` member not in the mapped role → 400 `VALIDATION_FAILED`; a scope beyond the org's entitlements → 403 `INTEGRATION_SCOPE_EXCEEDS_ISSUER` — nothing saved. **US4-AS3 (rotate)**: `POST …/{id}/rotate` → 200 with a NEW plaintext shown once + the prior row → `ROTATED`; rotating a non-`ACTIVE` credential → 409. **US4-AS4 (revoke)**: `POST …/{id}/revoke` → 200 `status:'REVOKED'`; re-revoke is idempotent 200. **US4-AS6/AS7 (Auditor / cross-tenant / MFA)**: an AUDITOR issue/rotate/revoke/scope → 403 `PERMISSION_DENIED` (recorded `integration.access_denied`); Owner/Admin without MFA → 403 `MFA_ENROLLMENT_REQUIRED`; a viewer of org A on `/orgs/<orgB>/integrations/credentials` → 404. **PATCH scope**: `PATCH …/{id}/scope` narrows within bounds → 200 + `integration.credential_scope_set` (before/after, no secret); an over-scope → 403. (The rotated/revoked secret's runtime refusal on a public-API call is proven in US1, T024.)

### Backend implementation for User Story 4

- [X] T018 [P] [US4] Add the credential DTOs to `apps/api/src/integrations/dto/credentials.dto.ts` (NEW) per [contracts/credentials.md](./contracts/credentials.md): `IssueCredentialDto` (`kind @IsIn(['API_KEY','OAUTH_CLIENT'])`, `label @IsString() @Length(1,100)`, `mappedRole @IsIn([the six OrgRole values])`, `permissionSubset? @IsArray() @IsString({each:true})`, `expiresAt? @IsISO8601()`), `SetScopeDto` (`mappedRole?`, `permissionSubset?`), `IssuedCredentialDto` (the 201 response **with** the once-shown `secret`: `id, keyId, kind, label, mappedRole, permissionSubset, status, secret, expiresAt, createdAt`), `CredentialItemDto` (the list/rotate/revoke item — **never** `secret`/`secretHash`: `id, keyId, kind, label, mappedRole, permissionSubset, status, lastUsedAt, expiresAt, createdAt`), `CredentialListDto` (cursor-paged) — **explicit `@ApiProperty({ type, enum })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata) so the OpenAPI 3.1 schema + `@repo/api-client` type is correct; the global ValidationPipe (whitelist + forbidNonWhitelisted) rejects unknown fields.
- [X] T019 [US4] Create `apps/api/src/integrations/credentials/credentials.service.ts` (NEW): `issue(orgId, dto, actor, tx)` — validate scope via the pure `assertScopeWithinBounds` (T016) against the issuer's role + the org's `EntitlementService` allowance (over-scope → `AppException(403, 'INTEGRATION_SCOPE_EXCEEDS_ISSUER')`), mint a `keyId` + plaintext secret, store the **argon2id `secretHash`** (the `PasswordService` precedent — never the plaintext), persist the `MachineCredential` row, and **emit `integration.credential_issued` through the `AuditRecorder` in the SAME transaction** (no unaudited path, FR-024; no secret in the record), returning the plaintext **once**; `list(orgId, query)` reads via `TenantPrismaService` (never the secret/hash); `rotate(orgId, id, actor, tx)` — load the `ACTIVE` row (non-ACTIVE → 409), set it `ROTATED`, mint a new `keyId`+secret+hash on a fresh `ACTIVE` row (old stops working immediately, no overlap), emit `integration.credential_rotated`; `revoke(orgId, id, actor, tx)` — set `REVOKED`/`revokedAt` (idempotent re-revoke), emit `integration.credential_revoked`; `setScope(orgId, id, dto, actor, tx)` — re-validate bounds (over-scope → 403), narrow `mappedRole`/`permissionSubset`, emit `integration.credential_scope_set` (before/after, no secret). All in-tx; secrets redacted from logs (depends on T012, T016, T018).
- [X] T020 [US4] Create `apps/api/src/integrations/credentials/credentials.controller.ts` (NEW) per contracts/credentials.md: `@ApiTags('integrations')`, `@Controller('orgs/:orgId/integrations/credentials')`, `@OrgScoped()`; `POST` → `@RequirePermission('integration:manage')` (mutating+privileged → MFA gate) → 201 `IssuedCredentialDto`; `GET` → `@RequirePermission('integration:read')` → `CredentialListDto`; `POST :id/rotate` → `integration:manage` → 200 `IssuedCredentialDto`; `POST :id/revoke` → `integration:manage` → 200 `CredentialItemDto`; `PATCH :id/scope` → `integration:manage` → 200 `CredentialItemDto`. Each write runs in a tenant transaction. A foreign org is `NOT_FOUND` by the tenant scope; a non-Owner/Admin is 403 (recorded `integration.access_denied`). Register the controller + `CredentialsService` in `IntegrationsModule` (depends on T018, T019).

**Checkpoint**: US4 — an Owner manages machine credentials over a contract-first, audited, MFA-gated surface; the secret
is argon2id-hashed at rest (shown once, never re-readable, never logged); over-scope is rejected at issue (no
escalation, never out-ranking the issuer); rotate retires the old secret; revoke is immediate; the Auditor is denied
and cross-tenant is 404. **The security substrate the public-API and webhook surfaces authenticate against.**

---

## Phase 4: User Story 1 — A developer calls the public API under the same permission model (no escalation) (Priority: P1) 🎯 MVP

**Goal**: Deliver the owned **public-API machine-auth path** — the `MachineAuthGuard` (API key + OAuth-JWT) that
resolves a synthetic `RequestActor` whose `mappedRole` + `organizationId` feed the **UNCHANGED** `PermissionsGuard` +
`EntitlementService`, the `@Public() POST /oauth/token` client-credentials grant, and the rate-limit guard — so an
external caller can do **exactly** what its mapped role/permission allows within the org's entitlements and **never
more** (no API-only path, no separate privilege escalation), org-scoped, with a revoked/expired credential default-deny.

**Independent Test** (spec US1): issue a credential scoped to a role/permission subset, call a public-API op the
mapping **permits** → it succeeds with the **same** authorization result the app gives that role; call an op the
mapping **does not permit** → **403** (no escalation); call another org's resource → **404** (org-scoped); call an
entitlement-gated op the org lacks → denied; present a **revoked/expired** credential → **401** on every call; the
external developer consumes the **single published contract** (no second surface).

**Why** (plan: "the public API IS the existing OpenAPI 3.1 contract … the foundational integration surface every other
story builds on, and a critical separation-of-duties guarantee requiring negative tests"). **CRITICAL PATH (a) — the
authorization-parity + no-escalation + cross-org + entitlement + revoked-credential negatives.**

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T021 [P] [US1] Integration test `apps/api/test/us1-public-api-authz.spec.ts` (CRITICAL PATH (a), SC-001/SC-012/SC-013, FR-001…FR-004) — the **public-API authorization parity** over the booted app, calling **existing app endpoints** with a machine credential: **US1-AS1 (parity)**: issue an `API_KEY` mapped to `HOST` with subset `['meeting:create','meeting:read']`; `GET /orgs/:orgId/meetings` with `Authorization: Bearer vmk_<keyId>.<secret>` → the **same** outcome a human HOST gets (200), proving the SAME `PermissionsGuard`/`EntitlementService` gate the external call. **US1-AS2 (no escalation)**: the same credential calls an op **outside** the subset/role (e.g. a `member:role:update` or `integration:manage` route) → 403 `PERMISSION_DENIED` (recorded `integration.access_denied`); an `AUDITOR`-mapped credential calls any **mutating** route → 403 (the matrix invariant — a credential never out-ranks its mapped role). **US1-AS3 (cross-org)**: a credential of org A calls `/orgs/<orgB>/...` → 404 `NOT_FOUND` (tenant isolation at the data layer for external calls, identical to the app). **US1-AS4 (entitlement)**: an op gated by a plan entitlement the org lacks → denied by the same `EntitlementService` check. **US1-AS5 (revoked/expired)**: revoke the credential (US4) → the next call → 401 `CREDENTIAL_REVOKED`; an expired credential → 401 `CREDENTIAL_EXPIRED`; a rotated-out secret → 401 `CREDENTIAL_EXPIRED` (recorded). **US1-AS6 (single contract)**: assert the new ops live on the **same** emitted OpenAPI document (no parallel API surface) and the machine-auth security schemes are declared on it.
- [X] T022 [P] [US1] Integration test `apps/api/test/us1-oauth-token.spec.ts` (SC-001, FR-002) — the **OAuth client-credentials** path per [contracts/public-api-auth.md](./contracts/public-api-auth.md): issue an `OAUTH_CLIENT`; `POST /oauth/token` (`application/x-www-form-urlencoded`, `grant_type=client_credentials`, `client_id=<keyId>`, `client_secret=<plaintext>`) → 200 `{ access_token, token_type:'Bearer', expires_in:900 }`, the JWT carrying `credentialId`/`organizationId`/`mappedRole`; call the public API with the JWT → the same authorization outcome as the equivalent API key (parity across both schemes). **Negatives**: a wrong/invalid client → 401 `INVALID_TOKEN`; a revoked client → 401 `CREDENTIAL_REVOKED`; a bad `grant_type`/missing field → 400 `VALIDATION_FAILED`; the secret never appears in the response after issue or in logs.

### Backend implementation for User Story 1

- [X] T023 [P] [US1] Create the machine-auth resolution `apps/api/src/integrations/machine-auth.service.ts` (NEW): `resolveFromApiKey(presented)` parses `vmk_<keyId>.<secret>`, loads the `MachineCredential` by `keyId` (explicit `organizationId`-free lookup — the credential carries its org; NOT the tenant client, this is the auth boundary), **verifies the secret against `secretHash`** (argon2id, `timingSafeEqual`-equivalent), rejects a non-`ACTIVE` row (REVOKED → `CREDENTIAL_REVOKED`; EXPIRED/ROTATED or past `expiresAt` → `CREDENTIAL_EXPIRED`), stamps `lastUsedAt`, and returns the synthetic membership `{ organizationId, role: mappedRole, type: 'MACHINE', credentialId, permissionSubset }`; `resolveFromOAuthJwt(token)` verifies the JWT via the existing `TokenService`/jose, loads + re-checks the credential status, returns the same synthetic membership. Pure of secret logging (depends on T011, T019).
- [X] T024 [US1] Create the `MachineAuthGuard` `apps/api/src/integrations/machine-auth.guard.ts` (NEW — the new auth path that runs **alongside** the existing `AuthGuard` in the chain, the human-session path unchanged): if the request carries a machine credential (an `vmk_`-prefixed bearer or an OAuth-`aud:public-api` JWT) it sets `request.actor` from `MachineAuthService` (T023) with `type:'MACHINE'`; a missing/invalid credential on a machine call → 401; on success the **UNCHANGED** `PermissionsGuard` reads `actor.role` exactly as for a human, and if `permissionSubset` is non-empty the attempted permission must ALSO be in the subset (a further narrowing — never a broadening); `@OrgScoped` binds `{orgId}` to `actor.organizationId` (a foreign org → 404). Wire the guard globally (or on the public-API surface) so **every** existing app endpoint accepts the machine schemes in addition to the session bearer — **no per-endpoint authorization is changed** (the public API IS the existing contract). A denied authorization records `integration.access_denied` via the existing access-denied path (depends on T023).
- [X] T025 [P] [US1] Create the OAuth token controller `apps/api/src/integrations/oauth-token.controller.ts` (NEW) per contracts/public-api-auth.md: `@ApiTags('integrations')`, `@Public()` `@Controller('oauth')`, `POST token` consuming `application/x-www-form-urlencoded`, the body **Zod-validated** (`grant_type`/`client_id`/`client_secret`) BEFORE any logic (Article XVII), verifying the `OAUTH_CLIENT` credential via `MachineAuthService` and minting the short-lived JWT (`OAUTH_TOKEN_TTL_SEC`) via the existing `TokenService`; returns `OAuthTokenDto`. Errors per the contract (401/400). Add the `OAuthTokenDto` + the body Zod schema to `apps/api/src/integrations/dto/oauth.dto.ts`. Register in `IntegrationsModule` (depends on T023).
- [X] T026 [US1] Declare the **machine-auth security schemes on the existing OpenAPI document** in the swagger `DocumentBuilder` config (`apps/api/src/main.ts` or the existing openapi-emit bootstrap) per contracts/public-api-auth.md: add `ApiKey` (`type: http`, `scheme: bearer`) and `OAuth2ClientCredentials` (`type: oauth2`, `clientCredentials` flow, `tokenUrl: /oauth/token`) via `addSecurity`/`addBearerAuth` so they appear on the **single published contract** (the public API IS this contract — no parallel surface, FR-001). No new endpoints are authored here beyond `/oauth/token`; the existing app endpoints simply accept the new schemes (depends on T024, T025).
- [X] T027 [P] [US1] Create the `RateLimitGuard` `apps/api/src/integrations/rate-limit.guard.ts` (NEW — runs AFTER auth; FR-005, SC-010) implementing a per-`credentialId` (fallback org) token bucket sized by the org's plan entitlement (`apiRateLimitPerMinute` via the 015 `EntitlementService`, falling back to `INTEGRATION_RATE_LIMIT_PER_MIN`): over-limit → throw `AppException(429, 'RATE_LIMIT_EXCEEDED', { retryAfterSeconds, limit })` with a `Retry-After` header + the typed `RateLimitErrorDto` body (never an opaque 5xx); within-limit passes. An O(1) in-memory bucket check (the durable distributed limiter is a later slice). Add `RateLimitErrorDto` to `apps/api/src/integrations/dto/oauth.dto.ts` (or a shared integration-dto). Apply on the machine-auth surface only (human sessions unaffected). (The over-limit/within-limit/entitlement-derived proof is US6, T060.) (depends on T024).

**Checkpoint**: US1 — a developer calls the **existing** public API under machine auth; the SAME `PermissionsGuard` +
`EntitlementService` authorize it (parity, no API-only escalation); the call is org-scoped (cross-org 404); an
entitlement-gated op the org lacks is denied; a revoked/expired/rotated credential is 401 on every call; both API-key
and OAuth-JWT schemes work and are declared on the single contract. **The foundational integration surface every other
story builds on.**

---

## Phase 5: User Story 2 — An Owner registers a webhook subscription and receives signed, retried events (Priority: P1) 🎯 MVP

**Goal**: Deliver the owned **webhook subscription + signed/at-least-once/idempotent/retried/replayable delivery
pipeline** — the `POST`/`GET`/`PATCH`/`DELETE /orgs/:orgId/integrations/webhooks` subscription surface +
`GET /orgs/:orgId/integrations/webhooks/event-catalog`, the `GET …/deliveries` log + `GET …/deliveries/:id` +
`POST …/deliveries/:id/replay`, the canonical-bytes HMAC signer, the `@Cron` dispatch sweeper (`FOR UPDATE SKIP
LOCKED`, exponential backoff, bounded, per-attempt log), and the `IntegrationEventBus` fan-out from the owning
features' lifecycle events — delivering **only subscribed** types with **minimum non-sensitive metadata**.

**Independent Test** (spec US2): register a subscription for specific event types → a signing secret is generated
(hashed/secured, shown once); trigger a subscribed event → the endpoint receives a payload with a **valid HMAC
signature** (recomputable) + an **idempotency key**, and any mutation **breaks** it; trigger an **unsubscribed** type →
**nothing**; an **unknown** type at registration → rejected; simulate a failure → **exponential-backoff retries** up to
the bound, each **logged**, then `FAILED`; a duplicate carries the **same** idempotency key; **replay** re-sends; all
org-scoped + audited; payloads carry ids/type/timestamp only.

**Why** (plan: "Webhook signing + idempotent retries are flagged critical-path … the real-time outbound integration
backbone"). **CRITICAL PATH (b) — the signing/tamper-detect + routing/minimization + retry/backoff/idempotency/replay
proofs.**

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T028 [P] [US2] Unit test `apps/api/src/integrations/webhooks/webhook-signer.spec.ts` (PURE, no HTTP/DB — the canonical-bytes signer + the backoff function, SC-005/SC-007) — assert `canonicalize(payload)` is **stable/deterministic** (sorted keys, no whitespace drift) and `signWebhook(payload, secret)` = `sha256=<hex>` HMAC-SHA256 over the canonical bytes; a receiver recomputing it **matches**, and **mutating any byte** of the payload yields a **different** signature (tamper detection, SC-005); assert `backoff(attempt)` is **exponential** (monotonically increasing with attempt, base `WEBHOOK_BACKOFF_BASE_SEC`, with jitter bounded) and is **bounded** by `WEBHOOK_MAX_ATTEMPTS`. The canonical place SC-005's tamper-detection rule is pinned.
- [X] T029 [P] [US2] Integration test `apps/api/test/us2-webhook-subscription.spec.ts` (SC-006/SC-011/SC-012/SC-013, FR-011/FR-012/FR-014/FR-024) — the **HTTP** subscription surface: **US2-AS1 (register + secret-once + audit)**: an Owner/Admin (MFA) `POST /orgs/:orgId/integrations/webhooks { url, eventTypes:['session.started','recording.ready'] }` → 201 with `signingSecret` shown **exactly once**; a follow-up `GET` lists it with **no** secret; the stored row holds only the AES-256-GCM `signingSecretEnc`; an `integration.webhook_subscription_created` event exists (url redacted to host, eventTypes — **no secret**). **US2-AS3/SC-006 (catalog default-deny)**: a `POST … { eventTypes:['not.a.real.type'] }` → 400 `UNKNOWN_EVENT_TYPE`; `GET …/event-catalog` → the exact `WEBHOOK_EVENT_TYPES` list. **PATCH/DELETE**: enable/disable/update (`integration.webhook_subscription_updated`); delete soft-tombstones (`deletedAt`) and stops delivery (`integration.webhook_subscription_deleted`); a `DISABLED` subscription delivers nothing. **Auditor / cross-tenant / MFA**: AUDITOR register/update/delete → 403 (recorded); without MFA → 403 `MFA_ENROLLMENT_REQUIRED`; org A on `/orgs/<orgB>/integrations/webhooks` → 404.
- [X] T030 [P] [US2] Integration test `apps/api/test/us2-webhook-signing-retry-replay.spec.ts` (CRITICAL PATH (b), SC-005/SC-006/SC-007/SC-011, FR-013/FR-015/FR-016/FR-017) — the **delivery pipeline** over the booted app with the `MockWebhookSenderAdapter`: **US2-AS2/SC-005 (signed + verifiable + tamper)**: register a `session.started` subscription, fire the event via the `IntegrationEventBus`, invoke `webhookDispatchSweeper.dispatchDue()` directly → the mock records a POST whose `X-VideoMeet-Signature` recomputes from the (decrypted) signing secret over the canonical body, and `X-VideoMeet-Event-Id` = the idempotency key; mutate one body byte → the recomputed signature **fails**. **US2-AS3/SC-006 (routing + minimization)**: fire an **unsubscribed** type → **no** delivery is enqueued for that subscription; assert the `recording.ready` payload body carries `{ recordingId, meetingId }` ids ONLY — **no** media/url/bodies/secrets/tokens. **US2-AS4/SC-007 (retry/backoff/bound)**: configure the mock to return 500 → after a sweep the delivery is `RETRYING`, `nextAttemptAt` backed off, a `WebhookDeliveryAttempt` logged; repeat sweeps past `WEBHOOK_MAX_ATTEMPTS` → `FAILED` (+`failedAt`), not retried again (not infinite), each attempt logged; `integration.webhook_delivery_failed` audited; a 2xx path → `DELIVERED` + `integration.webhook_delivery_succeeded`. **US2-AS5/AS6 (idempotency + replay)**: every retry reuses the SAME `idempotencyKey`; `POST …/deliveries/{id}/replay` → 202 a NEW delivery row (`replayOfDeliveryId` set) with the **same** idempotency key, `integration.webhook_delivery_replayed` audited; a replay of a foreign/nonexistent delivery → 404; a replay targeting a soft-deleted subscription → 409 `DELIVERY_NOT_REPLAYABLE`. Org-scoped throughout (SC-013).

### Backend implementation for User Story 2

- [X] T031 [P] [US2] Add the webhook DTOs to `apps/api/src/integrations/dto/webhooks.dto.ts` (NEW) per [contracts/webhooks.md](./contracts/webhooks.md) + [contracts/webhook-deliveries.md](./contracts/webhook-deliveries.md): `CreateWebhookSubscriptionDto` (`url @IsUrl()`, `eventTypes @IsArray() @ArrayNotEmpty() @IsString({each:true})` each validated ∈ catalog in the service), `UpdateWebhookSubscriptionDto` (all optional: `url?`, `eventTypes?`, `status? @IsIn(['ENABLED','DISABLED'])`), `IssuedWebhookSubscriptionDto` (the 201 **with** the once-shown `signingSecret`), `WebhookSubscriptionItemDto`/`WebhookSubscriptionListDto` (**never** the secret), `EventCatalogDto` (`{ eventTypes: string[] }`), `WebhookDeliveryItemDto`/`WebhookDeliveryListDto`/`WebhookDeliveryDetailDto` (with `attempts[]`), `ListDeliveriesQueryDto` (`subscriptionId?`, `status?`, `eventType?`, `cursor?`, `limit?` — reuse `CursorPaginationQueryDto`) — explicit `@ApiProperty({ type, enum })` per property.
- [X] T032 [US2] Create `apps/api/src/integrations/webhooks/subscriptions.service.ts` (NEW): `create(orgId, dto, actor, tx)` — validate every `eventTypes` member ∈ `WEBHOOK_EVENT_TYPES` via `isWebhookEventType` (unknown → `AppException(400,'UNKNOWN_EVENT_TYPE')`, default-deny), generate a signing secret, store it **AES-256-GCM-encrypted** (`signingSecretEnc`, `INTEGRATION_SIGNING_ENC_KEY`), persist the row, emit `integration.webhook_subscription_created`, return the plaintext secret **once**; `list/get`, `update` (re-validate catalog; emit `integration.webhook_subscription_updated` with before/after), `delete` (soft-tombstone `deletedAt`; emit `integration.webhook_subscription_deleted`); `eventCatalog()` returns the catalog. Also create `apps/api/src/integrations/webhooks/event-catalog.ts` as the thin re-export of the shared `WEBHOOK_EVENT_TYPES` (the single source of truth, T003) so the API and admin share one list. All in-tx, secrets never logged/audited (depends on T003, T012, T031).
- [X] T033 [US2] Create `apps/api/src/integrations/webhooks/webhook-signer.ts` (NEW — the pure canonical-bytes signer + backoff extracted for T028): `canonicalize(payload)` (stable JSON), `signWebhook(payload, secret)` (`sha256=` HMAC-SHA256 over canonical bytes), `backoff(attempt)` (exponential + jitter, bounded by `WEBHOOK_MAX_ATTEMPTS`), and the header builder (`X-VideoMeet-Event-Id`/`-Event-Type`/`-Timestamp`/`-Signature`). No I/O, no secrets logged (depends on T007).
- [X] T034 [US2] Create `apps/api/src/integrations/webhooks/deliveries.service.ts` (NEW): `enqueueForEvent(event)` — for each ENABLED subscription whose `eventTypes` include the event type, build the **minimum-metadata** canonical payload (`{ id, type, occurredAt, organizationId, data: ids-only }` — never bodies/files/media/secrets, FR-014), compute a stable `idempotencyKey` per `(event, subscription)`, and insert a `WebhookDelivery` (`PENDING`, `nextAttemptAt=now`, `maxAttempts=WEBHOOK_MAX_ATTEMPTS`) **idempotently** on `(subscriptionId, idempotencyKey, replayOfDeliveryId)` (a re-fanned event never double-enqueues); `deliverOne(delivery)` — decrypt the signing secret, sign via the `webhook-signer`, POST via `WEBHOOK_SENDER_PORT` (mock in tests), append a `WebhookDeliveryAttempt`, and transition (2xx → `DELIVERED` + `integration.webhook_delivery_succeeded`; else `attempt++`, `nextAttemptAt=now+backoff`, `RETRYING`; at `attempt>=maxAttempts` → `FAILED` + `failedAt` + `integration.webhook_delivery_failed`) — all in-tx; `list/get(orgId, query)` via the tenant client (never the secret); `replay(orgId, id, actor, tx)` — mint a NEW `WebhookDelivery` (same `eventType`/`payload`/`idempotencyKey`, `replayOfDeliveryId=id`, `PENDING`, `nextAttemptAt=now`), foreign/nonexistent → 404, soft-deleted subscription → 409 `DELIVERY_NOT_REPLAYABLE`, emit `integration.webhook_delivery_replayed`. Register `deliveries.service` as a handler on the `IntegrationEventBus` so a fanned event calls `enqueueForEvent` (depends on T013, T014, T032, T033).
- [X] T035 [US2] Create the `@Cron` dispatch sweeper `apps/api/src/integrations/webhooks/webhook-dispatch.sweeper.ts` (NEW — server-authoritative, Article X, the 002/015/016 precedent): a `@Cron(EVERY_MINUTE)` `dispatchDue()` that, when `WEBHOOK_DISPATCH_SWEEP_ENABLED` (disabled under `NODE_ENV=test`), claims `WebhookDelivery` rows `status IN (PENDING, RETRYING) AND nextAttemptAt <= now()` with `SELECT … FOR UPDATE SKIP LOCKED` (bucketed by `nextAttemptAt`, idempotent, missed-tick safe), calls `deliveries.service.deliverOne` for each, and is missed-tick health-monitored. Exposed for **direct invocation** in tests. A persistently dead endpoint never blocks the platform (bounded, then `FAILED`, still replayable) (depends on T034).
- [X] T036 [US2] Create the subscription + delivery controllers `apps/api/src/integrations/webhooks/subscriptions.controller.ts` + `apps/api/src/integrations/webhooks/deliveries.controller.ts` (NEW) per the contracts: subscriptions — `@Controller('orgs/:orgId/integrations/webhooks')`, `@OrgScoped()`, `POST`/`PATCH :id`/`DELETE :id` → `integration:manage` (MFA), `GET`/`GET event-catalog` → `integration:read`; deliveries — `@Controller('orgs/:orgId/integrations/webhooks/deliveries')`, `GET`/`GET :id` → `integration:read`, `POST :id/replay` → `integration:manage` → 202. Foreign org → 404; non-Owner/Admin write → 403 (recorded). Register both controllers + both services + the sweeper in `IntegrationsModule` (depends on T032, T034, T035).
- [X] T037 [US2] Wire the **owning features' lifecycle events into the `IntegrationEventBus`** (the build-order CONSUME obligation — feed the bus alongside the existing audit emit, **without re-implementing** the owning features) per data-model.md/plan: at the points the owning services already record their audit events, call `integrationEventBus.emit(...)` — `meeting.created`/`meeting.updated`/`meeting.cancelled` in the meetings service (002), `session.started`/`session.ended` in the session-lifecycle path (004), `recording.ready` at recording finalize (008), `consent.accepted` at consent acceptance (012). Each owning module imports `IntegrationsModule` (or the exported bus) — verify the import graph stays **acyclic** (the owning features depend on `IntegrationsModule`, not vice-versa). The emit is best-effort fan-out (a webhook failure never blocks the domain action — the delivery's own retry handles it). Only the catalog events are emitted; no payload carries bodies/media/secrets (depends on T013, T034).

**Checkpoint**: US2 — an Owner registers org webhook subscriptions over an audited, MFA-gated surface (catalog-validated,
secret shown once + encrypted at rest); a subscribed event fans out a **signed** (canonical-bytes HMAC), **minimum-metadata**
delivery carrying an **idempotency key**; only subscribed types deliver; a failure **retries with exponential backoff**
up to the bound then `FAILED` (each attempt logged), still **replayable**; replay reuses the same key; everything is
org-scoped + audited. **The real-time outbound integration backbone.**

---

## Phase 6: User Story 3 — A customer connects a calendar and meetings reconcile create/update/cancel (Priority: P1) 🎯 MVP

**Goal**: Deliver the owned **calendar connect/disconnect** surface + the **real `MockCalendarSyncAdapter` filling the
002 `CalendarSyncPort` seam** (interface UNCHANGED) + the `calendar-reconciler` that reconciles meeting
create/update/cancel into a per-org `CalendarSyncMapping` via the bound `CALENDAR_SYNC_PORT`, resolving conflicts by
the VideoMeet-authority rule — and the inbound calendar boundary (covered as the inbound endpoint in US5). The
`MeetingsModule` is rebound to the real adapter; **no meeting service or `.ics` export is rewritten**.

**Independent Test** (spec US3): connect a calendar (mock) to an org; **create** a VideoMeet meeting → the adapter
reconciles a **create** through the **002 port** (interface unchanged); **update** → an **update** reconciliation;
**cancel** → a **cancel** reconciliation (no active external entry); an **inbound** payload is **schema-validated before
use** (US5); a **conflict** resolves by the authority-wins rule; connect/disconnect + each reconcile are **audited**,
org-scoped; the adapter is **mock/no-live**.

**Why** (plan/standing decision: "It is the build-order obligation to fill the seam 002 designed"). **CRITICAL PATH (c)
— the reconcile-per-lifecycle + interface-unchanged + conflict-rule + mock/no-live proofs.**

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T038 [P] [US3] Integration test `apps/api/test/us3-calendar-reconcile.spec.ts` (CRITICAL PATH (c), SC-008/SC-011/SC-013, FR-018/FR-019/FR-021) — the **reconcile through the unchanged 002 port** over the booted app: connect a `GOOGLE` calendar (mock). **US3-AS1 (create)**: create a VideoMeet meeting → the `IntegrationEventBus` invokes `CALENDAR_SYNC_PORT.pushMeeting(org, meetingId)` (the `MockCalendarSyncAdapter`) → a `CalendarSyncMapping` row exists (`SYNCED`, a minted mock `externalEventId`), `integration.calendar_reconciled` audited. **US3-AS2 (update)**: update the meeting → `pushMeeting` upserts the mapping (`SYNCED`, `lastSyncedAt` bumped) — no duplicate row. **US3-AS3 (cancel)**: cancel the meeting → `removeMeeting` → the mapping is `REMOVED` (no active external entry — mirrors the 002 `.ics` cancel). **US3-AS5 (conflict)**: simulate a conflicting external change to a VideoMeet-owned meeting → reconciliation **overwrites** to match the meeting (VideoMeet-authority, deterministic, never a merge), audited with a conflict marker. **US3-AS7 (audit + org-scope)**: each reconcile emits in-tx; a second org's connection/mappings are never affected (SC-013). **US3-AS6 (mock/no-live)**: assert **no** live OAuth/provider HTTP call is made (the mock adapter writes mapping rows only).
- [X] T039 [P] [US3] Test `apps/api/test/us3-calendar-port-interface-unchanged.spec.ts` (SC-008, FR-018 — the build-order interface-unchanged proof) — assert the **002 `CalendarSyncPort` interface is UNCHANGED**: the port still exposes exactly `pushMeeting(organizationId, meetingId)` + `removeMeeting(organizationId, meetingId)` (a type-level + shape assertion — no method added/removed/re-signatured); assert the bound provider for `CALENDAR_SYNC_PORT` in the booted app is the **real** `MockCalendarSyncAdapter` (not the declared-only/unbound default), and that `apps/api/src/meetings/calendar-sync.port.ts` is untouched except its binding; assert each lifecycle action maps to the right port call (create/update → `pushMeeting`, cancel → `removeMeeting`) and the right `CalendarSyncMapping` transition. The canonical place SC-008's interface-unchanged guarantee is pinned.
- [X] T040 [P] [US3] Integration test `apps/api/test/us3-calendar-connect.spec.ts` (SC-011/SC-012/SC-013, FR-021) — the **HTTP** connect/disconnect surface per [contracts/calendar.md](./contracts/calendar.md): **connect**: an Owner/Admin (MFA) `POST /orgs/:orgId/integrations/calendar/connect { provider:'GOOGLE' }` → 201 `CONNECTED`, `integration.calendar_connected` audited; a second CONNECTED for the same (org, provider) → 409 `CALENDAR_ALREADY_CONNECTED` (the partial-unique-index invariant). **list**: `GET …/calendar` → the org's connections. **disconnect**: `POST …/{id}/disconnect` → 200 `DISCONNECTED`, `integration.calendar_disconnected`; disconnect with no CONNECTED connection → 409 `CALENDAR_NOT_CONNECTED`; future reconciliation stops. **Auditor / cross-tenant / MFA**: AUDITOR connect/disconnect → 403 (recorded); without MFA → 403; org A on `/orgs/<orgB>/integrations/calendar` → 404.

### Backend implementation for User Story 3

- [X] T041 [P] [US3] Add the calendar DTOs to `apps/api/src/integrations/dto/calendar.dto.ts` (NEW) per contracts/calendar.md: `ConnectCalendarDto` (`provider @IsIn(['GOOGLE','MICROSOFT'])`, `accountLabel? @IsString()`), `CalendarConnectionDto` (`id, provider, status, accountLabel, createdAt`), `CalendarConnectionListDto` — explicit `@ApiProperty({ type, enum })` per property.
- [X] T042 [P] [US3] Create the connections service `apps/api/src/integrations/calendar/connections.service.ts` (NEW): `connect(orgId, dto, actor, tx)` — enforce one CONNECTED per (org, provider) (a second → `AppException(409,'CALENDAR_ALREADY_CONNECTED')`, the DB partial unique index is the backstop), persist the `CalendarConnection` (`CONNECTED`; **no** live OAuth token stored — mock/no-live), emit `integration.calendar_connected`; `list(orgId)` via the tenant client; `disconnect(orgId, id, actor, tx)` — no CONNECTED → 409 `CALENDAR_NOT_CONNECTED`, set `DISCONNECTED`/`disconnectedAt`, emit `integration.calendar_disconnected`. All in-tx, org-scoped (depends on T012, T041).
- [X] T043 [US3] Create the calendar reconciler `apps/api/src/integrations/calendar/calendar-reconciler.service.ts` (NEW — the create/update/cancel reconcile + the VideoMeet-authority conflict rule): `reconcileCreate/Update(org, meetingId)` upsert the `CalendarSyncMapping` via `CALENDAR_SYNC_PORT.pushMeeting` (`SYNCED`, mint/keep `externalEventId`, bump `lastSyncedAt`); `reconcileCancel(org, meetingId)` via `removeMeeting` (mapping → `REMOVED`); a conflict (the same meeting changed both sides) **overwrites the external entry to match the meeting** (deterministic authority-wins, never a merge); each reconcile emits `integration.calendar_reconciled` in-tx (with a conflict marker when applicable). Only reconcile when a CONNECTED connection exists for the org. Registered as a handler on the `IntegrationEventBus` for the meeting-lifecycle variant (depends on T013, T042, T046).
- [X] T044 [US3] Create the connect/disconnect controller `apps/api/src/integrations/calendar/connections.controller.ts` (NEW) per contracts/calendar.md: `@ApiTags('integrations')`, `@Controller('orgs/:orgId/integrations/calendar')`, `@OrgScoped()`; `POST connect` → `integration:manage` (MFA) → 201 `CalendarConnectionDto`; `GET` → `integration:read` → `CalendarConnectionListDto`; `POST :id/disconnect` → `integration:manage` → 200 `CalendarConnectionDto`. Foreign org → 404; non-Owner/Admin → 403 (recorded). Register the controller + `ConnectionsService` + `CalendarReconcilerService` in `IntegrationsModule` (depends on T041, T042, T043).
- [X] T045 [P] [US3] Create the **connector port + no-op stub adapters** `apps/api/src/integrations/connectors/connector.port.ts` + `apps/api/src/integrations/connectors/noop-connector.adapter.ts` (NEW — the same port/adapter pattern for CRM/file-storage, FR-022; **stub / safe-default tonight**, live behavior a later slice behind the unchanged port): the `ConnectorPort` interface (`push`/`remove` mirroring the calendar shape) + the `CONNECTOR_PORT` symbol + `NoopConnectorAdapter` (records intent, performs no live call). A `Connector` row models the connection. No HTTP surface is required for the stub tonight (the model + port establish the seam); document the V2 live-behavior deferral. Provide in `IntegrationsModule`.
- [X] T046 [US3] Create the **real `MockCalendarSyncAdapter`** `apps/api/src/integrations/calendar/mock-calendar-sync.adapter.ts` (NEW — the adapter FILLING the 002 `CalendarSyncPort` seam, **interface UNCHANGED**, mock/no-live): implements `pushMeeting(org, meetingId)` (upsert the `CalendarSyncMapping` via the reconciler, mint a stable mock `externalEventId` — **no** live Google/Microsoft call) and `removeMeeting(org, meetingId)` (mark the mapping `REMOVED`). Bind it to `CALENDAR_SYNC_PORT` in `IntegrationsModule` (T015) **replacing** the declared-only/unbound default. Then **rebind in `apps/api/src/meetings/meetings.module.ts`**: import `IntegrationsModule` and rebind `CALENDAR_SYNC_PORT → useExisting: MockCalendarSyncAdapter` (the 011/015/016 rebinding precedent) so the meetings feature reconciles through the real adapter — the `CalendarSyncPort` **interface** + `meeting-template.resolver.ts`/the `.ics` export are **untouched**. Wire the meeting-lifecycle emit (T037) to drive the reconciler. Verify `MeetingsModule`→`IntegrationsModule` is acyclic + `pnpm --filter @repo/api build` stays green (depends on T015, T043).

**Checkpoint**: US3 — an Owner connects/disconnects a calendar over an audited, MFA-gated surface; a meeting
create/update/cancel reconciles a create/update/cancel `CalendarSyncMapping` through the **unchanged 002
`CalendarSyncPort`** (the real `MockCalendarSyncAdapter`, mock/no-live); a cancel leaves no active external entry; a
conflict resolves by VideoMeet-authority; the connector port stub establishes the same pattern; everything is
org-scoped + audited. **The 002 calendar seam is filled and proven real (interface unchanged).**

---

## Phase 7: User Story 5 — Inbound integration payloads are validated and processed exactly-once (Priority: P2)

**Goal**: Deliver the owned **inbound boundary** — the `@Public() POST /integrations/inbound/calendar/:connectionId`
endpoint that authenticates the SENDER by a verifiable signature FIRST, **Zod-validates** the payload BEFORE any
business logic, maps to the org via the STORED connection ref (never client-asserted), and applies the effect
**exactly-once** via the unique `ProcessedInboundEvent` ledger — a duplicate/stale event is a no-op, an unknown/cross-tenant
ref is ignored (never a row), a malformed/unverified payload is rejected.

**Independent Test** (spec US5): send a **valid** inbound payload → applied; a **malformed/unverifiable** payload →
**rejected** before any logic (no partial effect); the **same** event twice → the second is a **no-op** (exactly-once);
an **unknown/cross-tenant** ref → **ignored** (never a row); the sender is authenticated by a **verifiable signature**,
not self-asserted identity.

**Why** (plan: "the inbound counterpart to the outbound webhook guarantees … hardens the inbound boundary the connectors
depend on"). **The inbound validation + exactly-once + tenant-isolation boundary (mirrors billing/notification
inbound-webhook precedents).**

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T047 [P] [US5] Integration test `apps/api/test/us5-inbound-exactly-once.spec.ts` (SC-009/SC-013, FR-023) — the **inbound boundary** over the booted app per [contracts/inbound.md](./contracts/inbound.md): connect a calendar (US3) to get a `connectionId` + its per-connection inbound secret. **US5-AS1/AS5 (sender auth FIRST + validated)**: `POST /integrations/inbound/calendar/:connectionId` with a valid `X-Calendar-Signature` (HMAC over canonical bytes) + a valid body → 200 `{ status:'applied' }`; a **missing/bad signature** → 401 `INVALID_TOKEN` (recorded `integration.inbound_rejected`) and **no** business logic ran (no `ProcessedInboundEvent` row). **US5-AS2 (malformed rejected before logic)**: a body failing `inboundCalendarEventSchema` (extra field / wrong type) → 400 `INBOUND_VALIDATION_FAILED`, nothing applied. **US5-AS3 (exactly-once)**: re-send the **same** `externalEventId` → 200 `{ status:'noop' }` (the unique `ProcessedInboundEvent (CALENDAR, externalEventId)` ledger; no double effect). **US5-AS4 (unknown/cross-tenant ignored)**: an unknown `connectionId` / a disconnected connection / a ref resolving to org B → 200 `{ status:'ignored' }` (never creates/mutates a row; org resolved via the STORED connection ref, never client-asserted). **Authority**: an inbound change to a VideoMeet-owned meeting is **recorded but does not override** VideoMeet authority (R8).

### Backend implementation for User Story 5

- [X] T048 [P] [US5] Add the inbound DTO/schema usage to `apps/api/src/integrations/dto/inbound.dto.ts` (NEW): the response DTOs (`{ status: 'applied'|'noop'|'ignored' }`) with `@ApiProperty`; the request body is validated by the **shared** `inboundCalendarEventSchema` Zod schema (T003) — NOT a class-validator DTO (it is an external third-party payload, Article XVII). Document the `X-Calendar-Signature` header contract.
- [X] T049 [US5] Create the inbound service `apps/api/src/integrations/calendar/inbound-calendar.service.ts` (NEW — the fail-closed pipeline, the billing/notification inbound precedent): `apply(connectionId, rawBody, signatureHeader)` — (1) load the `CalendarConnection` by `connectionId` (explicit lookup, not tenant client — this is the `@Public` boundary; unknown/disconnected → `ignored`, no row); (2) **verify the sender signature FIRST** (HMAC over canonical bytes with the per-connection inbound secret; bad/missing → reject `INVALID_TOKEN`, record `integration.inbound_rejected`, no logic); (3) **Zod-parse** via `inboundCalendarEventSchema` (malformed → `INBOUND_VALIDATION_FAILED`, record `integration.inbound_rejected`); (4) resolve the org from the **stored** connection (never client-asserted); (5) in one tx insert the unique `ProcessedInboundEvent (CALENDAR, externalEventId)` (a duplicate → caught `P2002` → `noop`), then apply the recorded external change **without overriding VideoMeet authority** for VideoMeet-owned meetings (R8), then audit. Returns `applied|noop|ignored` (depends on T003, T012, T042).
- [X] T050 [US5] Create the inbound controller `apps/api/src/integrations/calendar/inbound-calendar.controller.ts` (NEW) per contracts/inbound.md: `@ApiTags('integrations')`, `@Public()` `@Controller('integrations/inbound/calendar')`, `POST :connectionId` reading the raw body + `X-Calendar-Signature` header, delegating to the inbound service, returning 200 `{ status }` for applied/noop/ignored or 401/400 for bad-sig/malformed (the notification-webhook precedent — 200 for benign duplicates prevents retry-storms; 4xx for rejections). Register the controller + `InboundCalendarService` in `IntegrationsModule`. Document that the same boundary + `ProcessedInboundEvent (CONNECTOR, externalEventId)` ledger serves future connector inbound (V2, FR-022) (depends on T048, T049).

**Checkpoint**: US5 — an inbound calendar callback is authenticated (verifiable sender signature FIRST), Zod-validated
**before** any logic, org-mapped via the stored ref, and applied **exactly-once** (duplicate/stale → no-op,
unknown/cross-tenant → ignored, malformed/unverified → rejected); VideoMeet authority is never overridden. **The
hardened inbound boundary the connectors depend on.**

---

## Phase 8: User Story 6 — Integration access is rate-limited and every integration action is audited (Priority: P2)

**Goal**: Prove the owned **rate limiting within entitlements** (the `RateLimitGuard` from US1, T027) and the
**audit-completeness + no-unaudited-path** guarantee across every integration action. This story owns no new endpoint —
it is the rate-limit behavior proof + the comprehensive audit assertion atop US1–US5's surfaces (the 014 admin-* test
precedent).

**Independent Test** (spec US6): drive public-API calls past the limit → a clear typed **429**; within-limit calls
succeed; the limit respects the org's **entitlement-derived** allowance; drive each integration action (credential
issue/rotate/revoke, subscription create/change/delete, a delivery + a replay, a calendar connect + reconcile) → **each**
writes a corresponding **audit event** (no secret); no unaudited path; org-scoped.

**Why** (plan: "Rate limiting protects platform stability and enforces entitlements; comprehensive auditing is the
compliance guarantee … they harden and prove the core surfaces rather than being the surfaces themselves"). **P2 —
hardens + proves US1–US5.**

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T051 [P] [US6] Integration test `apps/api/test/us6-rate-limit.spec.ts` (SC-010, FR-005) — the **rate-limit** behavior over the booted app: **US6-AS1 (over/within)**: drive public-API calls for one credential past `INTEGRATION_RATE_LIMIT_PER_MIN` → 429 `RATE_LIMIT_EXCEEDED` with the typed body `{ code, message, retryAfterSeconds, limit }` + a `Retry-After` header (never an opaque 5xx); within-limit calls succeed. **US6-AS2 (entitlement-derived)**: an org with a higher plan entitlement (`apiRateLimitPerMinute` via the 015 `EntitlementService`) gets a **higher** bucket; the limit respects the entitlement-derived allowance (the API enforces fair use within the plan). **Per-credential isolation**: one credential's exhaustion does not throttle another credential/org (keyed by `credentialId`).
- [X] T052 [P] [US6] Integration test `apps/api/test/integration-audit-completeness.spec.ts` (SC-011, FR-024) — **every integration action is audited; no unaudited path**: drive each action — credential issue/scope/rotate/revoke, subscription create/update/delete, a delivery (succeeded + failed) + a replay, calendar connect/disconnect + a reconcile, an inbound apply + an inbound rejection — and assert **each** writes exactly one corresponding `integration.*` `AuditEvent` (actor or acting `credentialId` / action / `targetType`/`targetId` / correlation id / time) to the **009** hash-chained store **in the same transaction**, with **no secret** (`secret`/`secretHash`/`signingSecret`/`signingSecretEnc` never present — only references/hashes, FR-027); assert a **forced audit-write failure** (a stubbed recorder error) **rolls back** the integration state change (a change that cannot be audited is rejected — the 009 atomic-emit invariant); assert there is **no** owned integration path that mutates/delivers/reconciles without an audit event (a code-surface assertion that every `IntegrationsModule` mutating service calls `AuditRecorder.record` in its write tx). Confirms the integration surface authors **no parallel audit store**.

**Checkpoint**: US6 — public-API calls are rate-limited per credential/org within plan entitlements (typed 429 +
`Retry-After`); **every** integration action writes an `integration.*` audit event (no secret, in-tx, no unaudited
path); a change that cannot be audited rolls back; the surface emits through the existing 009 `AuditPort` (no parallel
store). **The rate-limit + audit-completeness hardening across all surfaces.**

---

## Phase 9: API client regeneration (after all contract-changing backend phases)

**Purpose**: All owned HTTP endpoints (US1–US5) + the machine-auth security schemes now exist; regenerate the typed
client **once** so the admin SPA consumes the final, stable contract (Articles XI/XIX). The `CALENDAR_SYNC_PORT` rebind
(US3 T046) + the event-bus fan-out wiring (US2 T037) changed **no** HTTP contract (TypeScript interfaces, not routes)
and carry no client-regen step.

- [X] T053 Emit the OpenAPI document + regenerate the typed client after the last contract-changing backend phase: `pnpm --filter @repo/api openapi:emit` (re-emits `apps/api/openapi.json` — now carrying the `ApiKey`/`OAuth2ClientCredentials` security schemes + the integration-config operations) then `pnpm --filter @repo/api-client generate` (regenerates `packages/api-client/src/schema.ts` — generated **and committed**). The new operations surface for `apps/admin`: `POST`/`GET`/`POST {id}/rotate`/`POST {id}/revoke`/`PATCH {id}/scope /orgs/{orgId}/integrations/credentials`, `POST`/`GET`/`PATCH {id}`/`DELETE {id} /orgs/{orgId}/integrations/webhooks` + `GET …/event-catalog`, `GET`/`GET {id}`/`POST {id}/replay /orgs/{orgId}/integrations/webhooks/deliveries`, `POST connect`/`GET`/`POST {id}/disconnect /orgs/{orgId}/integrations/calendar`, `POST /oauth/token`. Verify `pnpm -r typecheck` stays green (depends on T020, T026, T036, T044, T050).

**Checkpoint**: The contract is emitted (with the machine-auth schemes) and the client regenerated; every owned
operation is typed for the admin SPA. Frontend work can begin against the real client (and continues to mock via MSW
per Article XX).

---

## Phase 10: Frontend — the owned integration sections (`apps/admin`)

**Purpose**: Add the new **owned** admin integration section (machine credentials/keys, webhooks + delivery log +
replay, calendar connections), all over `@repo/api-client` only (Article XIX) with MSW per section (Article XX),
react-i18next (en+hi), and WCAG 2.2 AA. Each page has a component test; UI strings are i18n keys. Pages are independent
files → many are `[P]`. (The four stubbed hook files in `apps/admin/src/hooks/` from a prior feature are 014's; this
feature adds new integration hooks.)

### Hooks (TanStack Query over `@repo/api-client`)

- [ ] T054 [P] Add the data hooks under `apps/admin/src/hooks/` (mirroring the existing `use-audit.ts`/`use-recordings.ts` pattern — `@repo/api-client` `GET/POST/PATCH/DELETE` via TanStack Query v5, typed, with query keys + invalidation): `use-machine-credentials.ts` (`GET`/`POST credentials`, `POST :id/rotate`, `POST :id/revoke`, `PATCH :id/scope`), `use-webhooks.ts` (`GET`/`POST`/`PATCH`/`DELETE webhooks`, `GET event-catalog`), `use-webhook-deliveries.ts` (`GET deliveries`, `GET :id`, `POST :id/replay`), `use-calendar-connections.ts` (`POST connect`, `GET`, `POST :id/disconnect`). No hand-written request/response types (the generated client only). [P] — distinct files.

### MSW handlers + i18n strings

- [ ] T055 [P] Add MSW handlers per new section to `apps/admin/src/test/msw.ts` (the contract-driven mocks, Article XX) for all owned operations (credentials issue/list/rotate/revoke/scope — including the once-shown `secret`; webhooks create/list/update/delete + event-catalog — including the once-shown `signingSecret`; deliveries list/detail/replay — including a `RETRYING`/`FAILED` row with attempts; calendar connect/list/disconnect) returning the contract's example payloads so the pages render + test ahead of/independent of the live API.
- [ ] T056 [P] Add the integration i18n strings to `apps/admin/src/locales/en.ts` **and** `apps/admin/src/locales/hi.ts` (en + hi, Article-cross-cutting; the keys the pages + nav reference): the nav labels (`nav.integrations`, `nav.credentials`, `nav.webhooks`, `nav.calendar`), the credentials/webhooks/deliveries/calendar page copy + form labels, the **secret-shown-once** warning copy, the delivery-status labels (`PENDING|RETRYING|DELIVERED|FAILED` — text, not color), the typed-error messages (`UNKNOWN_EVENT_TYPE`, `INTEGRATION_SCOPE_EXCEEDS_ISSUER`, `RATE_LIMIT_EXCEEDED`, `CALENDAR_ALREADY_CONNECTED`, `DELIVERY_NOT_REPLAYABLE`), and the calendar mock/no-live note. Keep en + hi in sync (the i18n-parity test T062 asserts no missing key).

### Owned section pages (composing the generated client) + tests

- [ ] T057 [P] Create `apps/admin/src/pages/integrations/credentials.tsx` (NEW) — the machine-credential/key management surface (RHF + Zod over `use-machine-credentials`): lists credentials (`keyId`, kind, label, mappedRole, status, lastUsedAt — **never** the secret), an issue form (kind/label/mappedRole/permissionSubset/expiresAt) that shows the plaintext `secret` **exactly once** in a copy-once panel with a clear "won't be shown again" warning, and rotate/revoke/scope actions; surfaces `INTEGRATION_SCOPE_EXCEEDS_ISSUER` + the MFA-required + revoked states as clear errors. WCAG 2.2 AA (labeled, keyboard-navigable; status by text not color). Component test `apps/admin/src/pages/integrations/credentials.test.tsx` (renders, issues + asserts the once-shown secret, rotates, revokes via MSW). [P].
- [ ] T058 [P] Create `apps/admin/src/pages/integrations/webhooks.tsx` (NEW) — the webhook subscription + delivery-log + replay surface (over `use-webhooks` + `use-webhook-deliveries`): a register form (url + event-type multiselect populated from `GET event-catalog` — the catalog is the source of truth) that shows the `signingSecret` **once**, the subscription list with enable/disable/delete, and the org-scoped **delivery log** (status with a non-color cue, attempt count, last response code) with a **replay** action; surfaces `UNKNOWN_EVENT_TYPE`/`DELIVERY_NOT_REPLAYABLE` as clear errors. WCAG 2.2 AA. Component test `apps/admin/src/pages/integrations/webhooks.test.tsx` (registers + asserts the once-shown signing secret, lists deliveries, replays via MSW; asserts the catalog-driven multiselect). [P].
- [ ] T059 [P] Create `apps/admin/src/pages/integrations/calendar.tsx` (NEW) — the calendar connection surface (over `use-calendar-connections`): connect (provider select + optional accountLabel) / list / disconnect, with the **mock/no-live** note ("no live OAuth in this build"); surfaces `CALENDAR_ALREADY_CONNECTED`/`CALENDAR_NOT_CONNECTED` as clear errors. WCAG 2.2 AA. Component test `apps/admin/src/pages/integrations/calendar.test.tsx` (connects, lists, disconnects via MSW). [P].

### Routing + navigation

- [ ] T060 Register the new routes in `apps/admin/src/app.tsx` (the `<Routes>` block, after the existing admin sections): `/integrations/credentials` → `CredentialsPage`, `/integrations/webhooks` → `WebhooksPage`, `/integrations/calendar` → `CalendarPage`. Add the matching `<Link to=...>{t('nav....')}</Link>` entries to `apps/admin/src/components/admin-shell.tsx` (the nav, grouped under an Integrations heading) so every new section is reachable (depends on T057–T059).

**Checkpoint**: The admin SPA has the owned integration sections (credentials/keys, webhooks + delivery log + replay,
calendar connections), all over the generated client with MSW + en/hi i18n + WCAG 2.2 AA, reachable from the nav.
**The integration admin surface is complete; secrets are shown once; the delivery log + replay are usable.**

---

## Phase 11: Cross-cutting tests (the P1/P2 guarantees across every surface)

**Purpose**: The matrix/isolation guarantees that span **all** integration surfaces — the proofs the spec marks
"verified across every surface" (SC-012/SC-013/SC-014/SC-015). These run after the surfaces exist (they exercise the
whole feature). Each is a negative-bearing suite. (Audit-completeness is T052 in US6; rate-limit is T051 in US6.)

- [X] T061 [P] Integration test `apps/api/test/integration-authorization-matrix.spec.ts` (SC-012, FR-025) — **authorization is default-deny and the Auditor is read-only everywhere**: across **every** owned config-write route (`POST`/`POST :id/rotate`/`POST :id/revoke`/`PATCH :id/scope credentials`, `POST`/`PATCH :id`/`DELETE :id webhooks`, `POST :id/replay deliveries`, `POST connect`/`POST :id/disconnect calendar`), assert an **AUDITOR** is `403 PERMISSION_DENIED` (recorded `integration.access_denied`) and an Owner/Admin **without MFA** is `403 MFA_ENROLLMENT_REQUIRED`; assert each **read** route (`GET credentials`/`webhooks`/`deliveries`/`event-catalog`/`calendar`) **succeeds** for the Auditor (read-only access preserved) and is `403` for a role lacking `integration:read` (Host/Participant); assert an `AUDITOR`-mapped **machine credential** can perform no mutating public-API call (the matrix invariant via the public-API path, C5). Complements the `packages/shared` matrix test (T005) with the per-route runtime proof.
- [X] T062 [P] Integration test `apps/api/test/integration-tenant-isolation.spec.ts` (SC-013, FR-026) — **zero cross-organization exposure across every surface**: for a viewer of org A, assert **every** `/orgs/<orgB>/integrations/...` route (credentials, webhooks, deliveries, calendar) → `404 NOT_FOUND`; assert a credential of org A authenticating on the public API can **never** reach org B's data (cross-org call → 404); assert org A's subscriptions/deliveries/calendar mappings **never** appear in org B's reads; assert an inbound callback for org A's connection never mutates org B; assert a webhook delivery only carries its own org's events. Enforced at the data-access layer (`TenantPrismaService` + the org-scoped machine-auth resolution), spanning **all** surfaces.
- [ ] T063 [P] Frontend i18n + a11y parity test `apps/admin/src/locales/integrations-i18n.test.ts` (SC-015, FR-028) — **accessibility + internationalization across the integration surfaces**: assert en + hi have **identical key sets** for all integration namespaces added in T056 (no missing/dangling key — the existing `attendance-i18n.test.ts`/`admin-console-i18n.test.ts` pattern), and that every new page's delivery/credential/calendar status is conveyed with a **non-color cue** (text/icon — assert the rendered status elements expose a label/role, not color alone) and forms are labeled/keyboard-navigable (the WCAG 2.2 AA acceptance check, reusing the existing testing-library a11y assertions).
- [X] T064 [P] Integration test `apps/api/test/integration-residency-minimization.spec.ts` (SC-014, FR-014/FR-027) — **residency + data minimization across every off-platform surface**: **(payload minimization)** for **every** webhook event type in `WEBHOOK_EVENT_TYPES`, build + enqueue a delivery and assert its canonical `payload` carries **only** the minimum-metadata keys (`id`, `type`, `occurredAt`, `organizationId`, and a `data` object of **ids only**) and contains **no** message body, file content, recording media URL, secret, or token (a deep scan for `secret`/`signingSecret`/`token`/media-url shapes finds nothing) — extends T030's `recording.ready` spot-check to the whole catalog; assert the same for the outbound calendar reconcile (the `CalendarSyncMapping` push carries ids only — no live token, no meeting content leaves the platform). **(residency / no off-region egress)** assert the build is **mock/no-live**: the `WEBHOOK_SENDER_PORT` is bound to `MockWebhookSenderAdapter` and the `CALENDAR_SYNC_PORT` to `MockCalendarSyncAdapter`, so **no** outbound HTTP / live provider call is made (no off-region egress in this build); assert secrets are at-rest only as `secretHash` (argon2id, in-region DB) / `signingSecretEnc` (AES-256-GCM) — no plaintext secret is persisted, returned after issue, or carried off-platform (the residency posture: secrets + processing stay in the in-region store, Article IV). The canonical place SC-014's residency + data-minimization guarantee is pinned (complements the per-payload checks in T030/T052).

**Checkpoint**: Cross-cutting — authorization is default-deny with the Auditor read-only on every surface (and an
`AUDITOR` credential cannot mutate via the public API); cross-tenant is 404 everywhere (incl. the public-API path);
only minimum non-sensitive metadata leaves the platform and the build makes no off-region/live egress (residency +
minimization, SC-014); the surfaces are WCAG 2.2 AA + en/hi. **All P1/P2 guarantees verified across every integration
surface** (with audit-completeness T052 + rate-limit T051 in US6).

---

## Phase 12: Final validation (quality gates)

**Purpose**: Run the full gate set from the repo root (the orchestrator's gate list; quickstart §10). All must be green
before the stage reports success.

- [X] T065 Run the quality gates from the repo root (set `$env:DATABASE_URL` first for DB-hitting tests): `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build`, and the TEST gate **sequentially** `pnpm -r --workspace-concurrency=1 test` (the jsdom admin/web suites must not run concurrently with the api/DB suite). Targeted while finishing: `pnpm --filter @repo/api test` (`IntegrationsModule` + the credential-lifecycle/public-API-authz/webhook-signing/calendar-reconcile/inbound/rate-limit suites + the calendar-port-interface-unchanged proof + the cross-cutting matrix/isolation/audit suites), `pnpm --filter @repo/admin test` (the new pages/hooks — re-run in isolation if a UI test flakes under load), `pnpm --filter @repo/shared test` (the RBAC matrix — the Auditor/`AUDITOR`-credential holds none of the new mutating permission). If `@repo/api` fails **only** with "Worker exited unexpectedly" (no `× test name`), re-run it (up to 3×) — a Windows vitest/tinypool infra crash, not a test failure; if the only failure is DB connectivity, restore `videomeet-pg` (`docker start videomeet-pg`) and retry. Confirm the contract was regenerated (T053) and committed.

**Checkpoint**: All gates green — typecheck, lint, build, and the sequential test suite. **Feature 019 is complete: the
public-API machine-auth path (RBAC/entitlement parity, no escalation), the signed/at-least-once/idempotent/retried/replayable
webhook pipeline, the machine-credential lifecycle (hashed secrets), the calendar reconcile (the filled 002 seam,
interface unchanged), the inbound exactly-once boundary, rate limiting, and full audit are delivered; the 002 calendar
seam is filled and proven; the owning features' events are consumed and fanned out.**

---

## Dependencies & Execution Order

**Phase order (hard gates)**:

1. **Setup (Phase 1)** — shared RBAC/audit/event-catalog/error-codes/env. No dependency; all `[P]` across packages
   (with the intra-`@repo/shared` ordering T001→T005 below).
2. **Foundational (Phase 2)** — models + migration + partial-unique index + module skeleton + event-bus + sender port.
   Depends on Setup. **BLOCKS every user story.**
3. **User stories (Phases 3–8)** — in the sequenced order **US4 → US1 → US2 → US3 → US5 → US6** (credentials →
   public-API auth → webhooks → calendar → inbound → rate-limit+audit). US4 precedes US1 (the public-API
   `MachineAuthGuard` verifies against the credential `secretHash` US4 issues); US1's revoked/expired-credential proof
   (T021-AS5) uses US4's revoke; US3's reconcile rebind (T046) consumes the Foundational event-bus + the US2 fan-out
   wiring (T037 emits the meeting-lifecycle variant the reconciler T043 handles — T046 depends on T015+T043, T043 on
   T037's meeting emit); US5's inbound uses US3's `CalendarConnection`; US6 proves the US1 `RateLimitGuard` (T027) +
   audits across US4/US2/US3/US5. Each story is independently testable; within a story, **tests precede
   implementation**.
4. **Client regen (Phase 9)** — after **all** contract-changing backend phases (US1–US5). One regen.
5. **Frontend (Phase 10)** — after the client regen (consumes the generated client; MSW lets pages test independently).
6. **Cross-cutting (Phase 11)** — after the surfaces exist (exercises the whole feature).
7. **Final gates (Phase 12)** — last.

**Critical-path dependencies (within/across phases)**:

- T001 (extend the `Permission` union in `rbac.ts`) → T005 (the `Record<Permission, …>` `EXPECTED_MATRIX` in
  `rbac.test.ts` only typechecks once the union has the two new members).
- T002/T003 (shared audit actions + event catalog) → T004 (recorder allow-list) + T012 (event constructors) + T032
  (catalog validation) + T049 (inbound Zod).
- T008→T009→T010 (schema→relations→migrate+partial-index); T011 (tenant-register) needs T008.
- T012 (event constructors) + T013 (event bus) + T014 (sender port) → T015 (module skeleton).
- **US4**: T016 (scope-bounds/hash unit) → T019 (service) → T020 (controller).
- **US1**: T019 (credential service) → T023 (machine-auth resolution) → T024 (guard) → T025 (oauth controller) +
  T026 (security schemes) + T027 (rate-limit guard).
- **US2**: T003 (catalog) + T033 (signer) → T032 (subscriptions) + T034 (deliveries) → T035 (sweeper) → T036
  (controllers); T013 (bus) + T034 → T037 (fan-out wiring).
- **US3**: T015 (module) + T043 (reconciler) → T046 (mock adapter + meetings rebind); T037 (meeting-lifecycle emit) →
  T043 (reconciler handler); T039 (interface-unchanged proof) asserts T046's binding.
- **US5**: T003 (inbound schema) + T042 (connections) → T049 (inbound service) → T050 (inbound controller).
- **US6**: T027 (rate-limit guard, US1) → T051 (rate-limit proof); all `integration.*` emitters (US4/US2/US3/US5) →
  T052 (audit completeness).
- **T053 (client regen)** depends on **all** owned controllers (T020, T026, T036, T044, T050).
- All Phase-10 pages depend on T053 + their hook (T054) + MSW (T055) + i18n (T056).

**Parallelization**:

- **Setup**: T001–T007 are `[P]` across packages (distinct files), with **one intra-`@repo/shared` ordering
  constraint**: T005 (`rbac.test.ts`, the `Record<Permission, …>` matrix map) only typechecks once T001 (`rbac.ts`)
  has added the two members to the `Permission` union — land T001 with/before T005. T003 (barrel re-export) depends on
  T001+T002 (same package).
- **Foundational**: T012–T014 `[P]` after T008–T011; T015 (module) is sequential after T012–T014.
- **Within each user story**: the test tasks are `[P]` (distinct spec files); the DTO task is `[P]`; the
  service→controller→wiring are sequential (same/adjacent files). US2's `subscriptions.service`/`deliveries.service`
  are distinct files → `[P]` for their initial creation but T034 depends on T032's catalog validation reuse.
- **Frontend (Phase 10)**: T057–T059 are `[P]` (independent page files); T054/T055/T056 `[P]`; T060 (routing/nav) is
  sequential against shared files.
- **Cross-cutting (Phase 11)**: T061–T064 all `[P]` (distinct test files).

## Implementation Strategy

**MVP-first (the P1 owned core)**: deliver Setup + Foundational + **US4 (credentials) → US1 (public-API auth) → US2
(webhooks) → US3 (calendar reconcile)** — the four P1 user stories are the headline acceptance criteria (secure,
revocable credentials; the public API under the same permission model with no escalation; signed/retried/replayable
webhooks; calendar create/update/cancel reconciliation through the filled 002 seam). Then **US5 (inbound exactly-once,
P2) → US6 (rate-limit + audit, P2)** atop them, then the frontend + cross-cutting. Each user story is an independently
testable increment; the build-order obligations (the filled 002 `CalendarSyncPort` seam + the consumed owning-feature
events) are proven within US3/US2 by tests driving the **unchanged** port + the event-bus fan-out.

**Independent test criteria** (per story, from spec "Independent Test"): US4 — issue → once-shown secret + hash-only;
rotate/revoke; over-scope rejected; audited; org-scoped. US1 — permitted op succeeds with app-parity; out-of-mapping
403; cross-org 404; entitlement-gated denied; revoked/expired 401; single contract. US2 — signed + verifiable +
tamper-breaks; only subscribed types deliver; unknown type rejected; retry/backoff/bound; same idempotency key; replay;
minimum metadata; audited. US3 — connect; create/update/cancel reconcile through the **unchanged** 002 port; cancel
leaves no active entry; conflict authority-wins; mock/no-live; audited. US5 — valid applied once; duplicate no-op;
unknown/cross-tenant ignored; malformed/unverified rejected before logic; verifiable sender. US6 — over-limit typed
429, within-limit succeeds, entitlement-derived; every action audited, no unaudited path, no secret; org-scoped.

## Notes

- **[P]** = different files, no incomplete-task dependency. Verify the file path is not also edited by a concurrent
  task before running two `[P]` tasks together.
- Every integration action is audited **in the same transaction** through the **existing 009 `AuditRecorder`** — the
  integration surface authors **no** parallel audit store (FR-024); a change that cannot be audited rolls back.
- The **public API IS the existing OpenAPI 3.1 contract** (Article XI) — this feature adds the machine-auth security
  schemes + the owned integration-config endpoints to the **one** document; it authors **no** parallel API surface and
  the **same** `PermissionsGuard` + `EntitlementService` gate every external call (no API-only escalation, C5/FR-003).
- Secrets are **never** plaintext at rest: API-key/OAuth secrets are **argon2id one-way hashes** (`secretHash`,
  verify-only); the webhook signing secret is **AES-256-GCM encrypted** (`signingSecretEnc`, reproducible to sign);
  both are shown **once** at issue and **never** logged or audited (Article XIII / FR-008 / FR-027).
- Webhook delivery is **server-authoritative + idempotent** (Article X/XII): the `@Cron` sweeper claims due rows with
  `FOR UPDATE SKIP LOCKED`, retries with exponential backoff up to `WEBHOOK_MAX_ATTEMPTS` then `FAILED` (not infinite,
  still replayable); every retry + replay reuses the **same idempotency key** (at-least-once, the receiver de-dups).
- The **002 `CalendarSyncPort` interface is FROZEN** — 019 swaps only the **binding** (to the real
  `MockCalendarSyncAdapter`) and supplies the **reconcile behavior** (create/update → `pushMeeting`, cancel →
  `removeMeeting`); it never reshapes the port or rewrites the meeting service / `.ics` export (the build-order
  obligation; T039 proves it).
- Inbound third-party payloads are authenticated by a **verifiable sender signature FIRST**, then **Zod-validated
  before any logic** (Article XVII), org-mapped via the **stored** connection ref (never client-asserted), and applied
  **exactly-once** via the unique `ProcessedInboundEvent` ledger (the billing/notification precedent).
- **Deferred dependencies** (recorded in plan.md "Deferred dependencies", all behind **unchanged** ports — 019 is the
  last feature, so these are later-slice deferrals, not stubs against a higher-numbered owner): **live** Google/Microsoft
  OAuth + provider connectivity (mock/no-live now via `MockCalendarSyncAdapter`); the **CRM/file-storage** connectors'
  **live** behavior (`ConnectorPort` + `NoopConnectorAdapter` stub now, T045); the **durable BullMQ+Redis** transport
  (the `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` sweeper satisfies the at-least-once/backoff/bounded behavior now);
  **automation recipes / partner ecosystem** = **V2** (built on the webhook + public-API surface this feature ships).
  No in-scope MVP/V1 work is skipped.
- Commit per phase/story for reviewable increments; the orchestrator owns all git state changes.
