# Quickstart: Notification Delivery & Producer Wiring

**Feature ID:** `033-notifications-wiring`

Demonstrates the slice end-to-end: a producing event creates exactly one in-app notification off the
request path, fans out to email/push behind the `NotifierPort`, honors preferences + consent +
suppression, fires the 24h/1h deadline reminders, and stays safe under redelivery and tenant isolation.

## Prerequisites
- A running `apps/api` **and** `apps/worker` against local Postgres + Redis (see the
  run-full-stack-locally memory). The worker runs the outbox relay; this slice registers the
  `NotificationOutboxSubscriber` on it and adds the `notifications` + `scheduler` worker modes.
- Migrations applied (the five new tables + seeded default `NotificationTemplate` rows).
- A published course with a due-dated assessment (017) and an enrolled learner (015) whose `UserProfile`
  has a locale/timezone and `notifyEmail = true`. Email consent (`contact_details`, 009) granted.
- With no real provider configured, email/push run through the default `LoggingNotifier` — attempts are
  recorded and logged, not actually transmitted.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- notifications
# the worker-side subscriber + reminder ticks
pnpm --filter @repo/worker test -- notifications
# or run the whole gate (typecheck + lint + build + unit + integration + invariants)
pnpm gate
```
The integration suite (`apps/api/src/modules/notifications/notifications.integration.test.ts`), the
async/idempotency suite, and the invariant suite (`notification.invariant.test.ts`) run against
`TEST_DATABASE_URL` and are skipped when no test DB is configured. `pnpm test:invariants:gate` covers
exactly-once-per-event, no-deliver-to-suppressed, no-deliver-without-consent, and
cross-tenant/cross-recipient isolation.

## Demo (event → notification, off the request path)

1. **Produce an event.** Enroll the learner over `/v1` (015). This appends `LearnerEnrolled` to the
   outbox in the enrollment's transaction — the producer never calls notifications directly.
2. **Subscriber fans out.** The worker's `OutboxDispatcher` claims the event (`FOR UPDATE SKIP LOCKED`)
   and hands it to `NotificationOutboxSubscriber`, wrapped in `runOnce`. Within ~3s:
   - one in-app `notification` row (021) appears for the learner — verify via
     `GET /v1/notifications` (it is localized in the learner's locale/timezone);
   - one `DeliveryAttempt` per eligible channel is recorded (`in_app: delivered`, `email: queued→sent`
     via the logging adapter).
3. **Prove idempotency.** Force a redelivery (re-run the relay tick / re-insert the same envelope). The
   `runOnce` `ProcessedMessage` guard makes it a no-op — still exactly one notification, no second email
   attempt.

## Preferences, consent, suppression

4. **Mute an optional category.** `PUT /v1/notifications/preferences` with
   `{ items: [{ category: "badges", channel: "email", enabled: false }] }`. A subsequent `BadgeAwarded`
   (024) produces an in-app notification but **no** email attempt for that channel.
   - Try to mute a **required** category (`certificates_grades`) → `409` (`RequiredCategoryNotMutableError`);
     a `CertificateIssued` still delivers in-app and email.
5. **Withdraw email consent.** Withdraw `contact_details` (009), then trigger an event. The email
   `DeliveryAttempt` is recorded `suppressed (no_consent)` and nothing is sent; the in-app notification
   still appears.
6. **Suppress an address.** POST a bounce to
   `POST /v1/notifications/provider-callbacks/:provider` (signed per 028, Zod-validated):
   `{ providerEventId, type: "bounce", channel: "email", address }`. A `SuppressionEntry` is written and
   the matching attempt becomes `failed`. A later event to that address records
   `suppressed (suppressed_address)` and never sends. Re-post the same `providerEventId` → safe no-op.

## Deadline reminders (24h + 1h)

7. **Schedule.** Run the `scheduler` worker mode (`ScheduleReminders`). For the enrolled learner's
   due-dated assessment it writes two `ReminderSchedule` rows (`leadTime = h24`, `h1`) at
   `dueAt − 24h` and `dueAt − 1h`.
8. **Fire.** Advance the clock past a `fireAt` and run `FireDueReminders`. It claims the due, un-fired
   row (`FOR UPDATE SKIP LOCKED`), raises a `deadline_approaching` notification through the channel
   pipeline, and stamps `firedAt`. Re-running the tick fires nothing more for that `(learner, assessment,
   leadTime)` (idempotent).

## Announcements

9. `POST /v1/announcements` (as an admin/instructor) with an `Idempotency-Key` and
   `{ audienceType: "course", courseId, title, body }` → `202` with `targetedCount`. Each enrolled
   learner gets exactly one `announcements` notification. Replaying the same `Idempotency-Key` is a
   no-op; an append-only `announcement.sent` audit row is written.

## Negative / isolation paths
- Non-admin/non-instructor posts an announcement → `403`.
- A redelivered event, a re-run reminder tick, and a re-posted callback all double-notify **zero** times.
- A second organization's worker never sees this tenant's events; reading notifications / preferences /
  delivery attempts under a different org returns nothing (tenant + recipient isolation, SC-005).
