# Phase 0 Research — Collaboration (050)

## Mention syntax & resolution
- Mentions are written in a comment body as `@handle` where a handle is `[A-Za-z0-9_.-]+`. Parsing is
  pure (`parseMentionHandles`) and de-dups by lowercased handle in first-appearance order.
- Resolution maps a handle → a workspace-member account id. A handle may be an account id, an email
  local-part, or a display name; resolution joins `workspace_members` to `accounts` (case-insensitive on
  email-local / display name). Non-members are reported as `unresolved` in response `meta` (FR-012) — the
  body text is saved as written, no edge, no notification.
- One `mentions` edge per DISTINCT resolved member regardless of repeats (FR-007). The edge is a
  self-edge on the Comment (`from_id = to_id = comment`) carrying `recipient` (the account id) in
  properties — accounts are not nodes, so this mirrors 045's `shared_with` modeling. The reverse "inbox"
  query keys on `(workspace, properties->>'recipient')` (index `edges_mentions_recipient_idx`).

## OR-set fold strategy (reactions)
- A reaction is a `reacted_to` edge (self-edge on the target, `actor`+`emoji` in properties). Each add is
  a distinct edge id = the OR-set element tag. An observed-remove tombstones (soft-delete) the specific
  edges it saw. The converged set folds live/tombstoned edges: a `(reactor, emoji)` is PRESENT iff any
  add-tag survives — ADD-WINS OBSERVED-REMOVE. Output sorted by `(emoji, reactor)` → byte-identical on
  every replica (SC-005). The natural-key unique index keeps at most one LIVE edge per
  `(workspace, target, actor, emoji)` so retries collapse to one (FR-020).

## Cascade bound (followers)
- Subscriptions cascade DOWNWARD along `part_of`: following an ancestor delivers descendant activity. For
  an activity on node T we walk T's `part_of` ancestor chain and union each ancestor's direct followers,
  dedup, drop the actor (self-suppression FR-017), and CAP at `maxRecipients` (default 5000) so a
  high-fan-out epic never produces an unbounded set (FR-016). `part_of` is acyclic; the walk is also
  visited-guarded + depth-bounded defensively.

## Outbox vs 051 decision
- This epic OWNS event production + idempotent enqueue, not transport/delivery (051 owns `decide()` +
  inbox). A durable `notification_outbox` table (migration 0012) holds events with a unique
  `(workspace_id, dedup_key)` so a retried mention/follow enqueues exactly once (SC-002). If 051 lands a
  durable queue first, this table is consumed rather than authored (guarded by `IF NOT EXISTS`).

## Rate limiting
- Collaborative write surfaces (comment create/edit, mention processing, reaction add) are rate-limited
  per principal via a DURABLE Postgres counter (`collab_rate_limits`) — the constitution requires durable
  rate-limit counters before trust beyond one instance. Over-limit → a typed 429 (`RATE_LIMITED`), never
  a 500 (SC-009). The port is swappable for Redis later.
