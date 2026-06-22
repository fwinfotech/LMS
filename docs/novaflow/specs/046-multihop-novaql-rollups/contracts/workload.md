# Contract: `GET /v1/workload`

Per-Person (or Team) workload roll-up via reverse `assigned_to` → `sum estimate group by` (US3,
FR-018..FR-022). Authorized: `requirePrincipal` + `node:read`.

## Query params

- `team` (optional): scope to People who are `part_of` the given Team node id.
- `sort` (optional): `total` (default, descending by summed estimate) — surfaces over-allocation first.

## Response — `200`

```jsonc
{
  "data": {
    "rows": [
      { "groupId": "person-uuid", "totalEstimate": 13, "itemCount": 5 }
    ]
  },
  "meta": { "requestId": "..." }
}
```

- Task with no `estimate` → contributes 0 to the sum, still counted as one item (FR-020).
- A Person with no assigned work appears with `totalEstimate: 0, itemCount: 0` (FR-021).
- Sorted by `totalEstimate` descending, then `groupId` for determinism.

## Errors

- Malformed `sort` / unknown `team` → typed code (`VALIDATION_FAILED`/`NOT_FOUND`), never a 500.
