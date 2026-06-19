# Quickstart: Notifications

**Feature ID:** `021-notifications`

> Demo the delivered in-app slice end-to-end: raise a notification for a recipient, then list it, see the
> unread count, mark it read, and confirm recipient + tenant isolation.

## Prerequisites

- Local Postgres reachable via `TEST_DATABASE_URL` / `DATABASE_URL` (see the
  `local-postgres-db-tests` memory note).
- `apps/api` builds and boots (`pnpm --filter @apps/api build` then `node dist/main.js`, per the
  runtime-packaging note in build-progress).

## Run the tests for this slice

```bash
# integration + invariant (recipient/tenant isolation, deliver/list/count/mark-read)
pnpm --filter @apps/api test -- notification.invariant.test.ts

# part of the full gate
pnpm test:integration
pnpm test:invariants:gate
```

If `hasTestDb` is false the suite is skipped (`describe.skipIf`), so set the test DB URL first.

## Demo over HTTP

All routes are under `/v1` and require a bearer token (`JwtAuthGuard`); the recipient is the
authenticated principal. Authenticate as a learner first (feature 008) and send `X-Org-Id`.

```bash
# 1) Raise a notification for the caller.
#    No public POST exists in this slice — notifications are created by the in-process delivery
#    surface NotificationsService.notify({ tenantId, recipientId, type, title, body? }).
#    In tests it is called directly; in production a producing feature (follow-up) calls it.

# 2) See it in the center (newest-first; ?unread=true to filter).
curl -s $API/v1/notifications -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG"
# -> [{ "id", "type", "title", "body", "read": false, "createdAt": "..." }]

# 3) Unread count.
curl -s $API/v1/notifications/unread-count -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG"
# -> { "count": 1 }

# 4) Mark one read (204).
curl -s -X POST $API/v1/notifications/$ID/read -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG"

# 5) Or clear everything in one action (204).
curl -s -X POST $API/v1/notifications/read-all -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG"

# 6) Unread count is now 0.
curl -s $API/v1/notifications/unread-count -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG"
# -> { "count": 0 }
```

## Confirm isolation (the safety invariant)

A notification is visible only to its recipient within its tenant:
- listing as a **different recipient** in the same tenant returns it as absent;
- listing as the **same recipient in a different tenant** returns it as absent.

The invariant test (`notification.invariant.test.ts`) asserts both.

## Not in this slice (follow-ups)

Email/push delivery, per-channel preferences, localized templates, delivery-attempt status + retry,
suppression list, provider deliverability callbacks, admin announcements, the outbox→notification
subscriber, and the notification-center UI (web/mobile) — see `spec.md` and `tasks.md` Phase 8.
