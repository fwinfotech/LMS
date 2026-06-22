# Contract: `GET /v1/sprints/:id`

Sprint summary / burndown / forecast (US4, FR-023..FR-029). Authorized: `requirePrincipal` +
`node:read`. Member Tasks join via `Task part_of Sprint` edges. `?view=summary|burndown|forecast`
(default `summary`).

## `?view=summary` — `200`

```jsonc
{
  "data": {
    "sprintId": "uuid",
    "total": 18, "complete": 4, "remaining": 14,
    "remainingEstimate": 47   // sum of estimate over not-done members (missing estimate = 0)
  }
}
```

## `?view=burndown` — `200`

```jsonc
{
  "data": {
    "sprintId": "uuid",
    "points": [ { "date": "2026-06-01", "remaining": 18 }, ... ] // ordered start -> end/today
  }
}
```

## `?view=forecast` — `200`

```jsonc
{
  "data": {
    "sprintId": "uuid",
    "remaining": 14, "total": 18,
    "p50": 3, "p85": 5,        // periods to finish; P85 >= P50 (deterministic for a fixed seed)
    "label": "P85 finish 14 of 18",
    "insufficientData": false  // true (and p50/p85 = null) when throughput history is empty (FR-029)
  }
}
```

## Errors

- Unknown / cross-workspace sprint id → `NOT_FOUND` (404).
- Bad `view` → `VALIDATION_FAILED` (422). Never a 500.
