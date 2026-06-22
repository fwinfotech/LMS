# Data Model: Presence & Conflict Inbox (052)

## Table `conflict_cards` (durable, mutable — NOT append-only)

| column        | type          | notes |
|---------------|---------------|-------|
| id            | uuid PK       | card id (uuidv7) |
| workspace_id  | uuid NOT NULL | tenant scope (Art. II) |
| node_id       | uuid NOT NULL | the node the conflict is on |
| field         | text NOT NULL | the conflicting scalar field |
| candidates    | jsonb NOT NULL| ordered `Candidate[]` (value, author, device, at, clientId) |
| owner         | text NOT NULL | the person who owns resolution |
| status        | text NOT NULL | `open` \| `resolved` |
| created       | timestamptz   | default now() |
| resolution    | jsonb         | `Resolution` (value, resolvedBy, choice, at) when resolved |

Indexes:
- `conflict_cards_open_key` — **partial unique** on `(workspace_id, node_id, field) WHERE status='open'`
  → at most one open card per node+field (FR-006 / INV-CONFLICT-DEDUP).
- `conflict_cards_ws_status_idx` on `(workspace_id, status, created)` → filtered, workspace-scoped list (FR-003).

History/accountability lives in the append-only `audit_log` (`conflict.resolved`), not here.

## Table `presence` (ephemeral, mutable, swept — NOT append-only)

| column       | type          | notes |
|--------------|---------------|-------|
| workspace_id | uuid NOT NULL | tenant scope (Art. II) |
| node_id      | uuid NOT NULL | the viewed node |
| account_id   | uuid NOT NULL | the viewer |
| last_seen    | timestamptz NOT NULL | server-assigned heartbeat time |

PK `(workspace_id, node_id, account_id)` → a repeated heartbeat is an UPSERT that refreshes in place
(one row per member+node, FR-015). Index `presence_node_last_seen_idx` on `(node_id, last_seen)` backs
the viewer query + the expiry sweep (FR-019).

## Domain shapes (reused)

- `ConflictCard<T>` / `Candidate<T>` / `Resolution<T>` — `@novaflow/conflicts/src/conflict.ts` (verbatim).
- `ViewingPresence` — `@novaflow/presence/src/presence.ts`: `{ workspaceId, nodeId, accountId, lastSeen }`.

## Ports

- `ConflictStore` — `upsertOpen`, `listByWorkspace(status)`, `getInWorkspace`, `resolveIfOpen`.
  Adapters: `InMemoryConflictStore` (default), `PgConflictStore` (durable).
- `PresenceStore` — `heartbeat`, `listActive(now, windowMs)`, `leave`, `sweep(now, windowMs)`.
  Adapter: `PgPresenceStore`.
