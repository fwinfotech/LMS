# Contract: TimeEntry create / list

TimeEntry rides the existing `POST /v1/nodes` + `POST /v1/edges` unsafe-write surface. No new route.

## Create (POST /v1/nodes)

```jsonc
// request
{ "type": "TimeEntry",
  "properties": { "startedAt": "...", "endedAt": "...", "durationSeconds": 1500, "source": "focus", "note": "..." } }
// header: Idempotency-Key: <client-stable-key>   (exactly-once on replay)
// 201 response
{ "data": { "id": "...", "type": "TimeEntry", "properties": {...}, "createdBy": "<accountId>", ... }, "meta": {} }
```

Then link to the task:

```jsonc
// POST /v1/edges
{ "type": "tracked_for", "from": "<timeEntryId>", "to": "<taskId>" }
```

## List / aggregate

Per-task total + entry list is derived client/read-side from inbound `tracked_for` edges and the entry
nodes via `totalTrackedSeconds(entries)` (pure, in `@novaflow/view-blocks`).

## Validation error codes (machine-readable, never a 500 — 422 VALIDATION_FAILED envelope)

| Detail code | Condition |
|-------------|-----------|
| `time_entry.end_before_start` | `endedAt` < `startedAt` |
| `time_entry.duration_negative` | `durationSeconds` < 0 |
| `time_entry.duration_over_cap` | `durationSeconds` > 86_400 (24h) |

All are returned in the `{ error: { code: 'VALIDATION_FAILED', details: { reason } } }` envelope.
