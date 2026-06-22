# Contract: WIP-limit config + throughput series

## WIP-limit config (workspace surface)

- **GET `/v1/wip-limits`** → `{ data: { wipLimits: { [status]: number }, wipLimitsByUser?: {...} }, meta }`
- **PUT `/v1/wip-limits`** (admin) → body `{ wipLimits: { [status]: number } }`, persisted to
  `workspaces.properties.wipLimits`. Workspace-scoped. Idempotent (config replace).

Evaluation is pure read-side (`evaluateWip` in `@novaflow/view-blocks`): over-limit iff owned count of a
configured status strictly exceeds its limit (inclusive boundary). Absent/zero/negative ⇒ no warning.

## Throughput series (epic 048 consumer)

- **GET `/v1/analytics/throughput?period=day|week&window=N&user=<id?>`**
  → `{ data: ThroughputProjection, meta }` where `ThroughputProjection.samples` plugs directly into
  `ForecastInput.throughputSamples`.

Workspace-scoped (always) and optionally user-scoped. Empty window ⇒ well-formed zero series, never an
error. Reopen-safe (a reopened-then-recompleted task counts once per period).
