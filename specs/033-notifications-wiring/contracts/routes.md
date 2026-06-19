# Contracts: Notification Delivery & Producer Wiring

**Feature ID:** `033-notifications-wiring` · OpenAPI 3.1 tags: `notifications`, `announcements`

> The 021 in-app center routes (`GET /v1/notifications`, `/unread-count`, `POST /:id/read`, `/read-all`)
> are **unchanged** and not re-documented here. This slice adds the preference and announcement routes and
> the public provider deliverability callback, plus the internal (non-HTTP) subscriber/queues/ports/events
> that do the heavy lifting. JWT routes are behind `JwtAuthGuard` with the recipient taken from
> `@CurrentUser()` (no recipient path/query param — that is what enforces isolation, Art. IV/V). Device
> **push-token registration is owned by 032** (mobile), not this slice. Regenerate `@repo/api-client` on
> change.

## HTTP routes

### `GET /v1/notifications/preferences`
Return the caller's preference matrix (required + optional categories × channels).

- **Auth:** authenticated recipient.
- **200:** `{ items: { category, channel, enabled, required }[] }` — required rows are
  `enabled=true, required=true` (non-mutable); optional rows reflect stored prefs (default-on), intersected
  with the `UserProfile` per-channel master switch.
- **Errors:** `401` missing/invalid token.

### `PUT /v1/notifications/preferences`
Mute/unmute an **optional** category on a contact channel. Idempotent (full upsert of the named pairs).

- **Request body:** `{ items: { category: string, channel: "email"|"push", enabled: boolean }[] }`.
- **204:** no content.
- **Errors:**
  - `401` missing/invalid token.
  - `409 Conflict` — attempt to set a **required** category (non-mutable;
    `RequiredCategoryNotMutableError`).
  - `422 Unprocessable Entity` — unknown category/channel or non-boolean `enabled` (`ValidationPipe`,
    `whitelist:true`).

### `POST /v1/announcements`
Author and send an announcement to the whole organization or one course's enrolled learners. Persisted as
a `DiscussionThread (kind="announcement")` (022) and fanned out via the `AnnouncementPosted` event.

- **Auth:** admin or course instructor (resource-scoped policy in the application layer, Art. V).
- **`Idempotency-Key`:** **required** (non-idempotent fan-out POST, Art. X).
- **Request body:**
  `{ audienceType: "organization"|"course", courseId?: string, title: string, body: string }`
  (`courseId` required iff `audienceType="course"`).
- **202 Accepted:** `{ announcementId: string, audienceType, targetedCount: number }` — fan-out is off the
  request path; per-recipient notifications created idempotently.
- **Errors:**
  - `401` missing/invalid token.
  - `403 Forbidden` — caller may not announce to this org/course (`AnnouncementForbiddenError`).
  - `409 Conflict` — replay with a different body under the same `Idempotency-Key`.
  - `422` — `courseId` missing for a course audience, or empty title/body.
- Writes an append-only `AuditRecord` (`action: announcement.sent`) via `AUDIT_RECORD` (Art. II/IX).

### `POST /v1/notifications/provider-callbacks/:provider` *(public, signature-verified)*
Ingest provider bounce/complaint callbacks. Rides 028's inbound pattern: signature + replay-window
verified (`CredentialVerifierPort` / `verifyInbound`), then a **Zod-validated** payload at the boundary
(Art. XVIII), idempotent on the provider event id (like `inbound_webhook_event`). Not behind
`JwtAuthGuard` — it authenticates by signature.

- **Path:** `provider` — the configured provider key.
- **Headers:** `X-Signature`, `X-Timestamp` (per 028).
- **Request body (Zod):** `{ providerEventId: string, type: "bounce"|"complaint", channel: "email"|"push",
  address: string, providerMessageId?: string }`.
- **204:** processed (a redelivery of the same `providerEventId` is a safe no-op). A hard bounce/complaint
  upserts a `SuppressionEntry` and advances the matching `DeliveryAttempt` to `failed`/`suppressed`.
- **Errors:**
  - `401 Unauthorized` — bad signature / outside replay window (`verifyInbound` reject).
  - `422` — payload fails Zod validation.

## Typed-error summary
- **401** — missing/invalid JWT, or signature reject on the callback.
- **403** — announcement authorization (`AnnouncementForbiddenError`). The *delivery-time* consent gate
  (Art. VI) is internal (a `suppressed (no_consent)` attempt), not an HTTP 403 on these routes.
- **409** — required-category mutation attempt; idempotency-key body mismatch on announcements.
- **422** — body/shape validation (`ValidationPipe` internal; Zod on the external callback).

## Internal contracts (non-HTTP)

### Worker subscriber (Art. XIV — single owner)
- **`NotificationOutboxSubscriber`** — registered in the worker's outbox dispatch path (alongside the
  `OutboxDispatcher`/`OutboxRepository`/`InMemoryEventBus` in `apps/worker/src/main.ts`). Consumes the six
  in-scope event types — `LearnerEnrolled`, `GradeCalculated`, `CertificateIssued`, `BadgeAwarded` (new,
  024), `AnnouncementPosted` (new, 022), and the deadline reminder firing — maps each to
  `{ recipientId, category, notificationType, payload }`, then runs the in-app pipeline + enqueues contact
  channels. Wrapped in `runOnce(envelopeMessageId, 'notifications', …)` for effectively-once handling.

### Application use cases / ports
- **`HandleDomainEvent`** — the subscriber: event → category + recipients → per-channel fan-out.
- **`SendOnChannel`** — resolve preference + consent + suppression, render the template, attempt delivery,
  record the `DeliveryAttempt`.
- **`RecordDeliveryStatus`**, **`UpdatePreferences`**, **`IngestDeliverabilityFeedback`** (bounce/complaint
  → suppression + status), **`SendAnnouncement`**, **`ScheduleReminders`** / **`FireDueReminders`**.
- **`NotifierPort`** (domain port) with adapters `InAppNotifier` (delegates to 021's
  `NotificationsService.notify`), `EmailNotifier`, `PushNotifier`; default `LoggingNotifier` until a vendor
  is provisioned (research D2).
- **`PreferenceResolver`** — `(tenantId, recipientId, category, channel) → boolean` (required ⇒ true,
  intersected with `UserProfile.notify*`).
- **`TemplateRenderer`** — over `@repo/i18n` (`formatDateTime`/`formatNumber`, INR default) in the
  recipient's `UserProfile.locale`/`timezone`.
- **`ConsentService.isGranted(tenantId, recipientId, 'contact_details')`** — reused from 009 to gate
  email/push.

### BullMQ queues (via `@repo/jobs` `BullJobQueue`)
- `notifications.fanout` — event → per-channel split.
- `notifications.send.email`, `notifications.send.push` — per-channel sends with bounded retry + DLQ.
- `notifications.reminders` — the reminder firing tick.

### Worker modes
- `notifications` mode — registers `NotificationOutboxSubscriber` + runs the channel-send workers.
- `scheduler` mode — runs `ScheduleReminders` (scan upcoming `Assessment.dueAt`, write `ReminderSchedule`
  rows) and `FireDueReminders` (`FOR UPDATE SKIP LOCKED` claim of due, un-fired reminders); missed-tick
  alarm via `@repo/jobs` `isTickMissed`/`nextTick`.

### Config
- `NOTIFICATIONS_EMAIL_PROVIDER`, `NOTIFICATIONS_PUSH_PROVIDER` (adapter selection; default logging),
  `NOTIFICATIONS_MAX_DELIVERY_ATTEMPTS` (bounded retry), provider-callback signing secret (per 028).
  Reminder lead times are fixed constants (24h, 1h) — not configurable this release.

## Deferred (not in this release)
- Per-user/per-org reminder lead-time overrides; digest/batch email; SMS/WhatsApp channels.
- Finer announcement cohort/segment targeting (org or single course only).
- Device push-token registration route (owned by 032, mobile).
- A `NotificationDelivered`/`Failed` **outbox** event (no downstream consumer yet). (inferred)
