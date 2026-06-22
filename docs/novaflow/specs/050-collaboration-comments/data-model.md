# Phase 1 Data Model — Collaboration (050)

All collaboration artifacts reuse the existing `nodes` / `edges` / `crdt_ops` / `audit_log` /
`idempotency_keys` tables (Art. I). The only additive schema is migration `0012_collaboration` (indexes
+ a durable outbox + a durable rate-limit counter).

## Comment (node, `type = 'Comment'`)
| property   | type    | notes |
|------------|---------|-------|
| `bodyDocId`| string  | the CRDT doc id holding the collaborative body (`@novaflow/crdt`) |
| `resolved` | boolean | LWW scalar flag (default false) |
| `parentId` | string  | denormalized immediate `part_of` target (node or parent comment) |

- `created_by` = the resolved principal account id (server-set). Authorship/ownership signal for
  edit/delete (author-or-admin). Also emitted as a `created_by` self-edge for graph traceability.
- Attached to its target by a `part_of` edge (Comment → target node, or Comment → parent Comment).
- Thread root = the first non-Comment node reached by walking `part_of` (exactly one, INV-5).

## `mentions` edge (Comment → recipient)
- Self-edge on the Comment (`from_id = to_id = comment`); `recipient` = mentioned account id in
  properties. One per distinct resolved member (FR-007). Reverse index:
  `edges_mentions_recipient_idx (workspace_id, properties->>'recipient') WHERE type='mentions' AND deleted IS NULL`.

## `reacted_to` edge (member → target)
- Self-edge on the target (`from_id = to_id = target`); `actor` = reactor account id, `emoji` = the emoji
  in properties. OR-set element tag = the edge id. Natural key (live):
  `edges_reacted_to_natural_key UNIQUE (workspace_id, to_id, actor, emoji) WHERE deleted IS NULL`.

## `subscribed_to` edge (member → node)
- Self-edge on the node; `actor` = follower account id in properties. Natural key (live):
  `edges_subscribed_to_natural_key UNIQUE (workspace_id, to_id, actor) WHERE deleted IS NULL`.

## `notification_outbox` (table)
| column | notes |
|--------|-------|
| `workspace_id`, `recipient_id`, `actor_id`, `target_id`, `reason`, `payload` | the event |
| `dedup_key` | stable per logical event; `UNIQUE (workspace_id, dedup_key)` → exactly-once enqueue |
| `delivered_at` | set by the 051 drainer (this epic only enqueues) |

## `collab_rate_limits` (table)
- `(subject, surface)` PK windowed counter; the durable per-principal rate limiter (FR-027).

## Type registrations (`@novaflow/graph-core`)
- `SYSTEM_NODE_TYPES` += `Comment`. `SYSTEM_EDGE_TYPES` += `reacted_to`, `subscribed_to` (`mentions`
  already present; `part_of` / `created_by` reused).
