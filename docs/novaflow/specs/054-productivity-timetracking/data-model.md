# Data Model: Productivity — WIP Limits, Celebrations & Time-Tracking

## TimeEntry (node type)

A durable record of tracked work. Reuses the `nodes` table (`type='TimeEntry'`); no new table.

| Property | Type | Required | Notes |
|----------|------|----------|-------|
| `startedAt` | date (ISO) | yes | session/manual start |
| `endedAt` | date (ISO) | yes | session/manual end; MUST be ≥ `startedAt` |
| `durationSeconds` | number | yes | non-negative, ≤ 86_400 (24h cap) |
| `source` | enum `focus` \| `manual` | yes (default `manual`) | how the entry was produced |
| `note` | string | no | optional free text |

Ownership: `nodes.created_by` (set from the resolved principal, never client-supplied).
Tenancy: `nodes.workspace_id` (from the principal).

## Edges

- **`tracked_for`** — TimeEntry (from) → Task (to). A task's total tracked time is the exact sum over
  inbound `tracked_for` (INV-TIME-SUM). One Task per TimeEntry.
- Authorship reuses the existing `created_by` ownership mechanism (no separate `logged_by` edge in v1).

## WipLimit (configuration, not a node)

Stored as jsonb on `workspaces.properties.wipLimits` (and optionally on a per-user override map). Shape:

```jsonc
{ "wipLimits": { "in_progress": 3 } }                 // workspace default
{ "wipLimitsByUser": { "<accountId>": { "in_progress": 2 } } } // optional per-user override
```

A status maps to a maximum allowed owned-in-progress count. Absent/zero/negative ⇒ no limit (silent).

## Throughput projection (derived, not stored)

A per-period count of completed Tasks over a window, shaped as `ForecastInput.throughputSamples`:

```ts
interface ThroughputProjection {
  period: 'day' | 'week';
  timezoneOffsetMinutes: number;          // consistent bucketing
  buckets: { start: string; count: number }[]; // chronological
  samples: number[];                      // === buckets.map(b => b.count) → throughputSamples
}
```

Reopen-safe: a Task completed→reopened→recompleted within one period counts once (INV-NO-DOUBLE-COMPLETE).
Empty window ⇒ well-formed zero series, never an error.
