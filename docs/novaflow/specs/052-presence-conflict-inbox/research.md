# Research: Presence Heartbeat & Durable Conflict Inbox (052)

## Decision 1 — Presence storage: dedicated table vs. `edges`

**Decision**: store presence in a dedicated `presence` table, NOT the `edges` table.

**Rationale**: the spec requires the `viewing` relationship to be excluded from every
dependency/impact/time-travel traversal (FR-012). Storing it in `edges` would require a filter on
*every* traversal query (a back-edge waiting to leak). A dedicated table makes
INV-PRESENCE-NOT-IN-GRAPH true *by construction* — there is no code path by which a presence row can
enter a graph traversal. The `viewing` edge type is still registered (`EPHEMERAL_EDGE_TYPES`) for
vocabulary recognition, but it is absent from `SYSTEM_EDGE_TYPES` and `DEPENDENCY_EDGE_TYPES`.

**Rejected**: `edges`-with-filter (leak risk, traversal cost), a Redis/ws presence channel (the live
`ws` server is deferred — realtime-lite is REST polling).

## Decision 2 — Expiry & sweep strategy

**Decision**: judge expiry against the SERVER clock (`last_seen > now - window`) on read, and run a
periodic bounded `DELETE` sweep (interval ≈ expiry window).

**Rationale**: a client-supplied `lastSeen` could keep a viewer artificially present (clock skew);
the server assigns `last_seen` on every heartbeat and the read predicate uses the server `now`, so a
skewed client cannot game presence (spec edge case). The sweep keeps the table proportional to active
viewers even if clients crash without a leave (FR-019). Defaults: heartbeat ~15s, expiry ~45s.

## Decision 3 — Idempotent resolve under concurrency

**Decision**: a conditional `UPDATE conflict_cards SET status='resolved' ... WHERE status='open'`
returns the affected row; the winner is whichever UPDATE matched the still-open row.

**Rationale**: two near-simultaneous resolves race on one row-level UPDATE; exactly one matches
`status='open'` and returns a row (the winner, which writes the single audit entry); the other gets
zero rows and the service returns the existing resolution with no second audit entry
(INV-RESOLVE-ONCE / FR-005). A re-resolve of an already-resolved card short-circuits before the
UPDATE. The partial-unique index `conflict_cards_open_key` guarantees at most one open card per
(workspace, node, field) even under concurrent detect (INV-CONFLICT-DEDUP / FR-006).

## Decision 4 — Keep `pg` out of the browser bundle

**Decision**: the durable adapters live in infra packages/subpaths the web bundle never imports —
`@novaflow/conflicts-pg` (separate package) and `@novaflow/presence/pg` (subpath). The browser-safe
`@novaflow/conflicts` and `@novaflow/presence` barrels export only the ports + pure logic.

## Decision 5 — Rate limiting heartbeats

**Decision**: an in-process token-bucket limiter behind a `HeartbeatRateLimiter` interface
(pluggable). Refresh-in-place (PK UPSERT) already bounds rows per member+node; the limiter bounds
request rate (FR-020). The interface lets a durable counter drop in per the constitution's note.
