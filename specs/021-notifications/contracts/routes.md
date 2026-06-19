# Contracts: Notifications REST routes

**Feature ID:** `021-notifications` · OpenAPI 3.1 tag: `notifications`

> All routes under `/v1`, behind `JwtAuthGuard`. The acting recipient is taken from the authenticated
> principal (`@CurrentUser()` → `accountId` + `tenantId`); there is no recipient path/query parameter,
> which is what enforces recipient + tenant isolation (Art. IV/V). Regenerate `@repo/api-client` on change.

## Delivered routes (in-app notification center)

### `GET /v1/notifications`
List the caller's notifications, newest-first, capped at 100.

- **Query:** `unread` (optional, `"true"` filters to unread-only).
- **200:** array of `{ id, type, title, body, read: boolean, createdAt: ISO-8601 string }`.
- **Auth:** authenticated; results scoped to `(tenantId, recipientId = accountId)`.

### `GET /v1/notifications/unread-count`
Return the caller's unread count.

- **200:** `{ count: number }` (count of the caller's notifications with `read_at IS NULL`).

### `POST /v1/notifications/:id/read`
Mark a single notification read. Owner-scoped and idempotent.

- **Path:** `id` — notification id.
- **204:** no content. Only flips `read_at` when the row belongs to the caller's `(tenantId, accountId)`
  and is currently unread; a foreign or already-read id is a silent no-op (no row matched).

### `POST /v1/notifications/read-all`
Mark all of the caller's unread notifications read in one action.

- **204:** no content. Sets `read_at` for every `(tenantId, accountId)` row where `read_at IS NULL`.

## Typed errors

- **401** — missing/invalid token (`JwtAuthGuard`).
- **403** — *(inferred)* the consent gate (Art. VI) applies only to contact-detail channels, which are a
  **follow-up**; no 403 path exists in the delivered in-app slice.
- **409 / 422** — *(inferred)* no invalid-state or body-validation surface in this slice: mark-read on a
  foreign/already-read id is a no-op (not 409), and there are no request bodies to validate (422). These
  status codes attach to the **follow-up** routes below.

## Follow-up routes (NOT built — inferred from the input plan)

- `GET /v1/notifications/preferences` · `PUT /v1/notifications/preferences` — per-type × per-channel
  preferences (422 on invalid shape).
- `POST /v1/announcements` — admin/instructor-authored announcement; **`Idempotency-Key` required**;
  403 on authorization, 422 on validation; append-only audit on send.
- Provider deliverability callback (bounce/complaint) — public, **Zod-validated**, signature-verified,
  replay-safe; coordinated with feature 028.
