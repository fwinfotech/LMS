# Tasks: Notifications

**Feature ID:** `021-notifications` · plan: `specs/021-notifications/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.
>
> Reflects what was **actually built**: a single-file `notifications` module providing an in-app
> notification center + a single in-process delivery surface (`notify`). Tasks for the deferred
> multi-channel/outbox/preferences/templates/suppression/announcement vision are listed under
> **Phase 8 — Follow-ups (not built)**.

## Phase 1 — Setup
- [x] T001 [setup] Add `notifications` module under `apps/api/src/modules/notifications`; register it
  in the API app module. (NOTIF)

## Phase 2 — Schema & data model
- [x] T010 [schema] Add Prisma `Notification` model (`id`, `tenant_id`, `recipient_id`, `type`,
  `title`, `body`, `data` JSON, `read_at?`, `created_at`) with index `(tenant_id, recipient_id,
  read_at)`; mapped to table `notification`. Update the test-harness TRUNCATE list. (NOTIF)
- [x] T011 [test] Tenant + recipient isolation invariant test — a notification is visible only to its
  recipient within its tenant (no cross-recipient, no cross-tenant). → `notification.invariant.test.ts`

## Phase 3 — Domain (pure)
- [x] T020 [domain] `NotifyInput` shape + notification read/unread semantics (read = `read_at` set).
  Kept inline in the module (no separate aggregate file — thin slice). (NOTIF)
- [x] T021 [test] Covered by the integration/invariant test (no standalone domain rules to unit-test).

## Phase 4 — Application (use cases)
- [x] T030 [app] `NotificationsService` with `notify` (create via injected `IdGenerator`),
  `listMine` (tenant+recipient filtered, optional unread-only, newest-first, capped at 100),
  `unreadCount`, `markRead` (owner-scoped, idempotent via `read_at IS NULL`, stamped via injected
  `Clock`), `markAllRead`. (NOTIF)
- [x] T031 [test] Integration test: deliver → unread count = 1 → list shows it → mark read →
  unread count = 0. → `notification.invariant.test.ts`

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] Direct Prisma client access (`getClient('primary')`) for all reads/writes
  (deliberate single-file simplification; no repository port in this slice). (NOTIF)
- [x] T041 [test] Integration coverage runs against local Postgres via `@repo/database/testing`
  (`createTestClient` + `resetDatabase`, `describe.skipIf(!hasTestDb)`).

## Phase 6 — Presentation
- [x] T050 [api] `NotificationsController` under `JwtAuthGuard`, `/v1`: `GET /notifications`
  (`?unread=true`), `GET /notifications/unread-count`, `POST /notifications/:id/read` (204),
  `POST /notifications/read-all` (204); `@CurrentUser()` supplies the recipient principal. OpenAPI
  tag `notifications`; regenerate `@repo/api-client`. (NOTIF)
- [x] T051 [test] Recipient/tenant ownership exercised via the service-level integration test
  (controller is a thin pass-through).

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Export `NotificationsService` from `NotificationsModule` (imports `AuthModule`) so
  producing features can call `notify()`. (NOTIF)

## Phase 8 — Follow-ups (NOT built — documented in spec.md / build-progress memory)
- [ ] T070 [followup] Wire producers (enrolled / grade / certificate / deadline / announcement) to the
  delivery surface via a single outbox→notification subscriber (Art. XIV); no producer calls `notify()`
  today.
- [ ] T071 [followup] Email + push (FCM/APNs) channels behind a `NotifierPort`; per-channel
  independent send.
- [ ] T072 [followup] Per-event-type × per-channel `NotificationPreference`; required vs optional
  categories; consent-gate contact channels (Art. VI).
- [ ] T073 [followup] Localized `NotificationTemplate` (type × locale), timezone-correct rendering
  (Art. XV).
- [ ] T074 [followup] `DeliveryAttempt` status machine (queued→sent→delivered|failed|suppressed) +
  bounded retry/backoff + DLQ (Art. VII); BullMQ queues + Redis dedup/rate windows.
- [ ] T075 [followup] `SuppressionEntry` list + Zod-validated, signature-verified provider
  deliverability callback (coordinated with 028).
- [ ] T076 [followup] `Announcement` authoring (`POST /v1/announcements`, `Idempotency-Key`,
  append-only audit) + audience targeting [NEEDS CLARIFICATION].
- [ ] T077 [followup] Notification-center UI in `@repo/ui-web` / `@repo/ui-native` + device-push
  registration in `apps/mobile`; cursor pagination on the list.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 A notification is visible only to its recipient within its tenant — no cross-recipient and
  no cross-organization access succeeds (`notification.invariant.test.ts`).
- [x] INV-2 The unread count equals the number of unread notifications, and mark-read is owner-scoped +
  idempotent (re-marking has no further effect) (covered by `notification.invariant.test.ts`).
