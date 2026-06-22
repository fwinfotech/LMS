# Quickstart: Presence & Conflict Inbox (052)

Prereqs: a running sync-server against Postgres (`run-app` skill), dev headers enabled
(`x-account-id`, `x-workspace-id`, `x-role`). Use real uuids for account/node ids.

## Conflict inbox (US1)

1. Seed an open conflict card (in production the merge engine raises it; for a smoke test insert one
   via the store / SQL into `conflict_cards`).
2. `GET /v1/conflicts` (header role member+) → the card is listed with both candidate values + owner.
3. Restart the server, `GET /v1/conflicts` again → the same card persists (durable, SC-002).
4. `POST /v1/conflicts/:id/resolve` body `{ "choice": "theirs" }` → status flips to `resolved`,
   resolution records resolver/choice/value/at, one `conflict.resolved` audit row is written (SC-004).
5. `GET /v1/conflicts?status=open` → the resolved card is excluded. `?status=all` includes it.
6. Re-`POST .../resolve` → returns the existing resolution, writes NO second audit row (idempotent).

## Presence (US2)

1. From client A: `POST /v1/nodes/:id/presence` (body `{}`) → returns the current viewers incl. A.
2. From client B on the same node: `POST /v1/nodes/:id/presence` → `GET /v1/nodes/:id/presence`
   lists both A and B (SC-006).
3. Stop B's heartbeats; after the expiry window (~45s) `GET .../presence` no longer lists B (judged
   by the server clock).
4. `DELETE /v1/nodes/:id/presence` (as A) → A is cleared immediately.
5. A heartbeat to a missing/cross-workspace/unreadable node → `NOT_FOUND`, no presence written.
