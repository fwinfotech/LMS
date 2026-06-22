# Quickstart: Backend Analytics Service (048)

Call the server-computed delivery-analytics route and read the payload. A second client needs
**only** the shared `@novaflow/analytics` contract + this route — no re-implementation of the metric
math (SC-005).

## The route

`POST /v1/analytics/summary` — authenticated, role `member`+ (action `analytics:read`). The workspace
is taken from the resolved principal; the body never carries a workspace id. A safe read: no
`Idempotency-Key`, deterministic given inputs.

### Request (all fields optional; safe defaults applied)

```jsonc
{
  "collection": "Task",      // node type to analyze (default "Task")
  "now": 1781827200000,      // epoch-ms reference clock (default: server clock)
  "periods": 12,             // throughput windows, oldest first (clamped to [1,520])
  "periodMs": 604800000,     // window width (default 1 week)
  "doneStatus": "done",      // status treated as "done"
  "seed": 42,                // seeds the Monte-Carlo draw → reproducible forecast
  "metrics": ["forecast"],   // optional selector; omit ⇒ full summary (FR-016)
  "cfd": { "start": 1, "end": 100, "bucketMs": 10 },  // CFD range + bucket
  "ageBands": [{ "label": "<1w", "maxAgeMs": 604800000 }, { "label": ">1w", "maxAgeMs": null }]
}
```

Invalid input (unknown collection field, end-before-start range, non-positive bucket, periods beyond
the safe max) → `422 VALIDATION_FAILED`, never a 500.

### Response — `{ data, meta }` envelope, NO raw nodes

```jsonc
{
  "data": {
    "collection": "Task",
    "now": 1781827200000,
    "backlog": 2,
    "forecast": { "p50": 8, "p85": 23, "runs": 1000, "samplesUsed": 12, "distribution": { "7": 42 } },
    //   or, on insufficient history: { "unavailable": true, "reason": "INSUFFICIENT_HISTORY" }
    "cycleTime": { "p50": 2, "p85": 3, "p95": 3, "count": 12 },
    "throughput": { "periodMs": 604800000, "periods": 12, "counts": [0, 1, 2, ...] },
    "cfd": { "bands": ["done", "open"], "buckets": [{ "t": 100, "counts": { "done": 1, "open": 2 } }] },
    "aging": { "now": 1781827200000, "bands": [...], "bandCounts": [1, 0, 1, 0], "items": [{ "ageMs": 1728000000, "band": 2 }] }
  },
  "meta": { "requestId": "..." }
}
```

The payload carries zero node ids / properties; its size is bounded by the period/bucket/age-band
config, not by the node count (SC-003).

## From a TypeScript client

```ts
import { NovaFlowClient } from '@novaflow/api-client';

const client = new NovaFlowClient({ baseUrl, auth });
const summary = await client.getAnalyticsSummary({ now: Date.now(), seed: 42 });
//    ^ typed AnalyticsSummary from the shared @novaflow/analytics contract
```

## Sanity check (curl, dev headers)

```sh
curl -s -X POST http://localhost:3100/v1/analytics/summary \
  -H 'content-type: application/json' \
  -H 'x-account-id: acct' -H 'x-workspace-id: <WORKSPACE_UUID>' -H 'x-role: member' \
  -d '{"now": 1781827200000, "seed": 42}' | jq .data
```

A `guest` role is denied with `403 FORBIDDEN` before any compute.
