# Quickstart: Integrations (019)

How to exercise feature 019 locally. All external connectivity is **mock/no-live**: no live Google/Microsoft OAuth, no live provider/CRM/storage calls, no live outbound webhook POSTs in tests (the `WebhookSenderPort` mock records requests). References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

## Prerequisites

- Postgres dev container up: `docker start videomeet-pg` (Postgres 17 on `localhost:5434`).
- From repo root, install + generate the Prisma client: `pnpm install`.
- Set the DB URL for DB-hitting commands (PowerShell):
  `$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration

```powershell
pnpm --filter @repo/database migrate:dev -- --name integrations
```
Adds `MachineCredential`, `WebhookSubscription`, `WebhookDelivery`, `WebhookDeliveryAttempt`, `CalendarConnection`, `CalendarSyncMapping`, `Connector`, `ProcessedInboundEvent` + the new enums + the `Organization` back-relations, plus the partial unique index (one CONNECTED connection per org+provider) in the migration's extra SQL. Migration dir: `packages/database/prisma/migrations/20260612130000_integrations/`. Verify the change is additive and other features' tables are untouched:
```powershell
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Configure env (mock/no-live defaults)

Add to `apps/api/.env` (documented in `.env.example`); all have safe dev defaults:
```
WEBHOOK_MAX_ATTEMPTS=6
WEBHOOK_BACKOFF_BASE_SEC=30
WEBHOOK_DISPATCH_SWEEP_ENABLED=false      # tests invoke the sweeper directly (Article X)
OAUTH_TOKEN_TTL_SEC=900
INTEGRATION_RATE_LIMIT_PER_MIN=600        # safe-permissive default when no plan entitlement set
INTEGRATION_SIGNING_ENC_KEY=<base64 32 bytes>   # AES-256-GCM for signing-secret-at-rest (dev default = 32 zero bytes)
```

## 3. Regenerate the API contract + client (after the controllers exist)

```powershell
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The public API IS this contract (Article XI) with the new machine-auth security schemes; the admin SPA consumes the regenerated `@repo/api-client` only (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 4. Issue a machine credential and call the public API (US1, US4)

1. As an Owner/Admin (with MFA), `POST /orgs/{orgId}/integrations/credentials` `{ kind: "API_KEY", label, mappedRole: "HOST", permissionSubset: ["meeting:create","meeting:read"] }`. The response shows the plaintext `secret` ONCE.
2. Call an existing app endpoint the mapping permits, e.g. `GET /orgs/{orgId}/meetings`, with `Authorization: Bearer vmk_<keyId>.<secret>` → same authorization outcome as a HOST in the app.
3. Call an endpoint OUTSIDE the subset (e.g. a `member:role:update` route) → **403 PERMISSION_DENIED** (no escalation).
4. Call another org's resource → **404 NOT_FOUND** (tenant isolation).
5. `POST /orgs/{orgId}/integrations/credentials/{id}/revoke`, then re-call → **401 CREDENTIAL_REVOKED** (default-deny).
6. OAuth path: issue an `OAUTH_CLIENT`, `POST /oauth/token` `grant_type=client_credentials` → a short-lived JWT; call the public API with it.

## 5. Register a webhook, trigger an event, replay (US2)

1. `POST /orgs/{orgId}/integrations/webhooks` `{ url, eventTypes: ["session.started","recording.ready"] }` → `signingSecret` shown ONCE.
2. Trigger a subscribed event (start a meeting / finalize a recording). A `WebhookDelivery` is enqueued (`PENDING`).
3. Drive the sweeper directly (test/dev): `webhookDispatchSweeper.dispatchDue()` → the `MockWebhookSenderAdapter` records a POST with `X-VideoMeet-Signature` (HMAC over canonical bytes) + `X-VideoMeet-Event-Id` (idempotency key). Verify the signature recomputes; mutate one byte → it fails.
4. Simulate a failing endpoint (mock returns 500): the delivery → `RETRYING`, `nextAttemptAt` backs off; after `WEBHOOK_MAX_ATTEMPTS` → `FAILED` (each attempt logged in `WebhookDeliveryAttempt`).
5. `POST …/deliveries/{id}/replay` → a new delivery with the SAME idempotency key (audited `integration.webhook_delivery_replayed`).
6. Confirm an UNSUBSCRIBED event type delivers nothing, and payloads carry ids/type/timestamp only (no bodies/media/secrets).

## 6. Connect a calendar and reconcile (US3 — the 002 seam filled)

1. `POST /orgs/{orgId}/integrations/calendar/connect` `{ provider: "GOOGLE" }` → `CONNECTED` (mock; no live OAuth).
2. Create a VideoMeet meeting → the event bus invokes `CALENDAR_SYNC_PORT.pushMeeting` (the `MockCalendarSyncAdapter`) → a `CalendarSyncMapping` (`SYNCED`, mock `externalEventId`).
3. Update the meeting → `pushMeeting` upserts the mapping. Cancel it → `removeMeeting` → mapping `REMOVED` (no active external entry).
4. Confirm the port interface is unchanged (the interface-unchanged test) and each reconcile is audited `integration.calendar_reconciled`, org-scoped.

## 7. Inbound callback (US5)

1. `POST /integrations/inbound/calendar/{connectionId}` with a valid signature + body → `{ "status": "applied" }`.
2. Re-send the same `externalEventId` → `{ "status": "noop" }` (exactly-once).
3. Send an unknown `connectionId` / cross-tenant ref → `{ "status": "ignored" }` (no row created).
4. Send a bad signature → **401**; a malformed body → **400 INBOUND_VALIDATION_FAILED**.

## 8. Rate limiting + audit completeness (US6)

1. Drive public-API calls past `INTEGRATION_RATE_LIMIT_PER_MIN` for one credential → **429 RATE_LIMIT_EXCEEDED** with `Retry-After`; within-limit calls succeed.
2. Confirm each integration action (credential issue/rotate/revoke, subscription create/change/delete, a delivery + a replay, calendar connect + reconcile) wrote a corresponding `integration.*` audit event with NO secret — verified by the audit-completeness suite.

## 9. Admin SPA (apps/admin)

```powershell
pnpm --filter @repo/admin dev
```
Open the Integrations section: manage credentials (issue/rotate/revoke, secret shown once), configure webhooks + view the delivery log + replay, connect/disconnect a calendar. All via the generated client + RHF/Zod/TanStack Query; en + hi i18n; MSW mocks the integration config + delivery log from the contract.

## 10. Run the gates (all green before report)

```powershell
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck
pnpm -r lint
pnpm -r build
pnpm -r --workspace-concurrency=1 test    # run package suites SEQUENTIALLY (jsdom + DB suites must not thrash)
```
Targeted spec files: `apps/api/test/us1-public-api-authz.spec.ts`, `us2-webhook-signing-retry-replay.spec.ts`, `us3-calendar-reconcile.spec.ts` (+ interface-unchanged), `us4-credential-lifecycle.spec.ts`, `us5-inbound-exactly-once.spec.ts`, `us6-rate-limit-and-audit.spec.ts`, plus `integration-tenant-isolation.spec.ts`, `integration-authorization-matrix.spec.ts`, `integration-audit-completeness.spec.ts` (the 014 admin-* test-suite precedent).
