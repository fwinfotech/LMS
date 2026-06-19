# Research: Notifications

**Feature ID:** `021-notifications`

> Key decisions for the delivered slice and the alternatives weighed. Grounded in the input prompts and
> the actual implementation; items the code reveals beyond the prompt are marked **(inferred)**.

## Decisions

### D1 — Ship the in-app notification center first; defer channels/outbox
**Decision:** deliver the MVP in-app center (single `Notification` model + list / unread-count /
mark-read / read-all) and one in-process delivery surface (`notify`); defer email/push, per-channel
preferences, localized templates, delivery-attempt tracking, suppression, deliverability callbacks,
admin announcements, and the outbox→notification subscriber to follow-ups.
**Why:** the spec's P1/P2 are independently testable and shippable without the heavier machinery; this
keeps the slice small and gate-green while establishing the single delivery owner.
**Alternatives rejected:** building the full multi-channel/outbox vision up front (large, slows the MVP);
the input plan itself frames the broad scope, but the build prioritized a viable in-app MVP.

### D2 — Single delivery surface (`notify`) owned by the notifications module (Art. XIV)
**Decision:** expose one `NotificationsService.notify(NotifyInput)` that any feature calls to raise a
notification; the module is the single creation point.
**Why:** centralizes notification creation so the same concept is owned in one place (Art. XIV intent),
ready to be fed by an outbox subscriber later.
**Alternatives rejected:** letting each producer write `notification` rows directly (scatters ownership,
defeats the single-owner goal).
**(inferred) Gap:** the surface is exported but **no producer calls it yet** — wiring producers via the
outbox subscriber is the next increment.

### D3 — Single-file module, direct Prisma access (deviation from full hexagonal)
**Decision:** keep service + controller + `NotifyInput` in one `notifications.module.ts`; read/write via
`getClient('primary')` rather than a repository behind a domain port.
**Why:** the slice has no domain rules beyond CRUD; layering would add files without behavior. Matches
the "single-file module for the small ones" pattern used across 014–024.
**Alternatives rejected:** full domain/app/infra/presentation folders + a `NotificationRepository` port —
indirection with no second adapter to justify it (recorded in Complexity Tracking).

### D4 — Free-form `type` string, caller-supplied `title`/`body`
**Decision:** store `type` as a string and accept `title`/`body` verbatim from the caller; no template
rendering or locale resolution in this slice.
**Why:** localized templates (Art. XV) depend on the deferred multi-channel slice and on producers being
wired; the in-app MVP simply persists what the caller provides.
**Alternatives rejected:** a constrained `NotificationType` enum bound to localized templates per
locale — deferred to the follow-up.

### D5 — Owner-scoped, idempotent mark-read via `read_at`
**Decision:** model read state as a nullable `read_at`; `markRead`/`markAllRead` update only rows with
`read_at IS NULL` scoped to `(tenantId, accountId)`.
**Why:** makes mark-read idempotent and impossible to apply to another recipient's rows; keeps the
unread count consistent (Art. IV/V).
**Alternatives rejected:** a boolean `read` flag (loses the read timestamp; re-marking would still touch
already-read rows).

### D6 — Index for both hot reads
**Decision:** a single composite index `(tenant_id, recipient_id, read_at)`.
**Why:** the same index serves the center list (tenant+recipient, optional unread) and the unread-count
query (tenant+recipient where `read_at IS NULL`).
**Alternatives rejected:** separate indexes per query (redundant for this access pattern); raw-SQL
`SKIP LOCKED` picker from the input plan (only relevant once queued multi-channel sends exist).
