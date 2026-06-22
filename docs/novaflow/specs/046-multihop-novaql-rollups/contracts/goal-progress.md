# Contract: `GET /v1/goals/:id/progress`

Derived Goal/OKR progress as a read-time downstream roll-up (US2, FR-012..FR-017). Authorized:
`requirePrincipal` + `node:read`. Never overwrites the stored `Goal.progress`.

## Response — `200`

```jsonc
{
  "data": {
    "goalId": "uuid",
    "fraction": 0.5,            // completeCount / totalCount, 0 when no leaves (no divide-by-zero)
    "completeCount": 2,         // transitive leaf work items with status = done
    "totalCount": 4,           // transitive leaf work items (non-Goal/non-Sprint)
    "contributingNodeIds": ["uuid", "uuid", "uuid", "uuid"] // explainability (FR-016)
  },
  "meta": { "requestId": "..." }
}
```

- No children → `{ fraction: 0, completeCount: 0, totalCount: 0, contributingNodeIds: [] }` (FR-015).
- Cycle-safe: each leaf counted once even across a `part_of`/`child_of` loop (FR-017).

## Errors

- Unknown / cross-workspace goal id → `NOT_FOUND` (404).
- Never a 500 on bad input (FR-008).
