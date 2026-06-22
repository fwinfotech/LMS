# Quickstart: Notifications — Delivery, Inbox & Routing (051)

Produce an event → route it through `decide()` → see it in the inbox → run the worker → (optionally) an
email via the capturing fake. All routing math is UTC.

## Run the gate

```bash
cd /Users/fwinfotech/NovaFlow
pnpm turbo run typecheck lint build
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
export TEST_DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow_test"
pnpm --filter @novaflow/database db:push
pnpm exec vitest run --project unit --project integration --project invariants --no-file-parallelism
```

## Verify end to end (sync-server)

1. Boot the server (`apps/sync-server`); the delivery worker starts automatically (interval ≤5s) and
   stops on graceful shutdown. The email channel is unsupported until an `EmailAdapter` is wired.
2. Authenticate with the dev headers `x-account-id` / `x-workspace-id` / `x-role` (dev/test only).
3. A mention/assignment/follow event is produced server-side via the `NotificationService`
   (`produceAndRoute` / `produceNodeChange`). Each eligible recipient (never the actor, never an
   unreadable recipient) gets one notification carrying the engine's `action`, `scheduledFor`, and the
   `reasons[]` "why fired" trace.
4. `GET /v1/notifications` — the recipient's inbox (newest-first, `?status=unread`, paginated).
5. `GET /v1/notifications/unread-count` — the unread badge count.
6. `POST /v1/notifications/:id/read` / `POST /v1/notifications/read-all` — mark handled (idempotent).
7. `GET` / `PATCH /v1/notifications/preferences` — quiet hours, digest hour, urgent-bypass, per-category
   channels. Invalid input (e.g. `quietStartHour: 25`) → `VALIDATION_FAILED` (422), no partial write.
8. The worker delivers due items exactly once: deliver-now immediately, `defer`/`batch` at their
   `scheduledFor`; a recipient's `batch` items combine into ONE digest delivery.

## Named safety invariants

- **INV-051-A (no-leak / self-notify)** — `packages/notifications/src/no-leak.invariant.test.ts`
  (producer) + `apps/sync-server/src/notifications.invariant.test.ts` (route boundary, DB-backed).
- **INV-051-B (exactly-once)** — `packages/notifications/src/exactly-once.invariant.test.ts` (producer
  dedup + delivery dedup) + re-asserted end-to-end in the worker integration test.
