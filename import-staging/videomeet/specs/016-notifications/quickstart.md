# Quickstart: Notifications & Reminders (016)

How to exercise feature 016 locally. NO-LIVE-SEND is on everywhere — every notification is
rendered + recorded to `NotificationLog` and captured by the dev mailbox; nothing is transmitted
to a real inbox. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the
[plan](./plan.md); does not duplicate field lists or implementation bodies.

## Prerequisites

- Postgres dev container up: `docker start videomeet-pg` (Postgres 17 on `localhost:5434`).
- From repo root, install + generate Prisma client: `pnpm install`.
- Set the DB URL for DB-hitting commands (PowerShell):
  `$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration

```powershell
pnpm --filter @repo/database migrate:dev -- --name notifications
```
Adds `NotificationTemplate` + `NotificationLog` + the three new enums + the `NOTIFICATION_LOG`
retention class. Migration dir: `packages/database/prisma/migrations/20260612100000_notifications/`.
Verify the additive change does not touch other features' tables:
```powershell
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Regenerate the API contract + client (after the controllers exist)

```powershell
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates the client
```
Confirms the new `/orgs/{orgId}/notifications/...` + `/notifications/webhooks/{provider}`
operations appear in `packages/api-client/src/schema.ts` (committed).

## 3. Run the API

```powershell
pnpm --filter @repo/api start:dev
```
Boots `NotificationsModule` and rebinds the delivery ports (002 reminder/cancel/reschedule, 003
waiting, 008 recording-started, 013 certificate, 015 billing) to the real adapters. The dev
mailbox controller (feature 001) captures any "sent" email for inspection.

## 4. Exercise the flows

### A. Reminder delivery + exactly-once (US1)
1. As an Admin, create a meeting (feature 002) with a near-future occurrence and a 10-minute
   lead time so a reminder is due soon (or insert a `ReminderScheduleEntry` due now).
2. The 002 `ReminderSweeper` (per-minute cron) fires the due intent → 016's
   `EmailNotificationAdapter` renders + records a `NotificationLog` row (status `RENDERED`).
3. Inspect: `GET /orgs/{orgId}/notifications/log?kind=MEETING_REMINDER` — exactly **one** row per
   (occurrence, recipient, offset), in the recipient's locale.
4. Re-run the sweeper / re-fire the same intent → **no second row** (the `dedupeKey` unique guard
   no-ops). The 10-minute offset renders the `JOIN_NOW` state; a 1440-minute (24h) offset renders
   `STARTING_SOON`.

### B. Someone-waiting host alert + coalescing (US2)
1. Drive feature 003's lobby arrival for a host's meeting → 016 delivers a `SOMEONE_WAITING`
   alert to the host (one row).
2. A second arrival within `WAITING_COALESCE_WINDOW_SEC` (default 120s) → **no second alert**
   (same coalescing bucket → dedupe no-op). The in-app live queue (003) still shows both.

### C. Template authoring (US3)
1. `PUT /orgs/{orgId}/notifications/templates/MEETING_REMINDER/STARTING_SOON/hi` with a custom
   Hindi subject/body (Admin + MFA). See [contracts/templates.md](./contracts/templates.md).
2. Fire a reminder for a Hindi-locale recipient → it renders from the **authored** template.
3. As a non-Admin (or Auditor), attempt the same PUT → **403** (recorded). Leave the `hi`
   `JOIN_NOW` variant unauthored → a Hindi recipient still renders from the **built-in default**
   (no "missing template" failure).

### D. Cancel / reschedule notices (US4)
1. Cancel the meeting (feature 002) → 002 invalidates the pending schedule rows AND fires
   `meetingCancelled` → 016 delivers a `MEETING_CANCELLED` notice. The previously-PENDING
   reminder never fires. Cancel again → **no second notice** (idempotent).
2. Reschedule a meeting → 016 delivers a `MEETING_RESCHEDULED` notice carrying `{{newStartTime}}`
   in the recipient locale; 002 recomputes the new-time reminders, which then deliver normally
   (each de-duplicated).

### E. Recording / no-show / feedback + certificate / billing (US5/US7)
1. Start a recording (feature 008) → each participant gets one `RECORDING_STARTED` alert; a
   re-fired start → no duplicate.
2. Finalize attendance with a no-show (feature 013) → that participant gets one `NO_SHOW_FOLLOW_UP`;
   a present participant gets none.
3. Issue a certificate (feature 013) → the subject gets one `CERTIFICATE_READY` with a
   `{{certificateUrl}}` affordance.
4. Trigger a billing intent (feature 015 trial sweeper / webhook) → the billing contact gets one
   notice; **no card/financial-sensitive data** appears in the content or log.

### F. Delivery log + provider webhook (US6)
1. `GET /orgs/{orgId}/notifications/log` (Admin or read-only Auditor) — see each entry's kind,
   channel, locale, status, dedupeKey, timestamp, and the non-reversible `recipientRef`.
2. Simulate a bounce: `POST /notifications/webhooks/mock` with a signed payload referencing a
   send's `providerMessageId` (`event: "bounced"`). See [contracts/webhook.md](./contracts/webhook.md).
   The matching send → `BOUNCED` + `notification.bounced` audit. Replay the same webhook → `noop`
   (idempotent). A webhook for an unknown id → `ignored` (nothing created).

## 5. Run the gates

```powershell
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck
pnpm -r lint
pnpm -r build
pnpm -r --workspace-concurrency=1 test   # run package suites SEQUENTIALLY (see CLAUDE.md)
```

Feature-specific suites to expect green (`apps/api/test/`):
- `us1-reminder-delivery.spec.ts`, `us1-reminder-dedupe-idempotency.spec.ts`
- `us2-someone-waiting-alert.spec.ts`
- `us3-template-authoring.spec.ts`
- `us4-cancel-reschedule-notices.spec.ts`
- `us5-recording-noshow-feedback.spec.ts`
- `us6-delivery-log-and-webhook.spec.ts`, `us7-certificate-billing-delivery.spec.ts`
- `notifications-authorization-matrix.spec.ts`, `notifications-tenant-isolation.spec.ts`,
  `notifications-audit-completeness.spec.ts`, `notifications-locale-fallback.spec.ts`

Admin component tests: `pnpm --filter @repo/admin test` (template editor, lead-times, delivery
log; MSW handlers from the OpenAPI contract).

## What "done" looks like

- A reminder is rendered + recorded exactly once per (occurrence, recipient, offset), in the
  recipient locale, with the right state — and re-firing produces no duplicate.
- Cancel/reschedule deliver their notices idempotently; stale reminders never fire.
- Someone-waiting / recording-started / no-show / feedback / certificate / billing all deliver
  through the same dedupe path.
- The delivery log is the readable, tenant-isolated, PII-minimized evidence trail; notable sends
  are in the 009 audit chain; a provider webhook reconciles status idempotently.
- All quality gates green (re-run the api suite on a Windows worker-exit crash per CLAUDE.md).
