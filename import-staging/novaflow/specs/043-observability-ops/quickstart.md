# Quickstart: Observability, Rate Limiting & Deploy/Ops (043)

This slice makes the NovaFlow sync-server observable, defensible, and reproducibly deployable.

## Run the stack with Docker Compose

From the repo root:

```bash
cp .env.example .env          # safe defaults; no real secrets
docker compose up --build
```

- `postgres` comes up first and reports healthy via `pg_isready`.
- `sync-server` waits for Postgres (`depends_on: condition: service_healthy`), runs the existing
  migrations on boot with DB-not-ready retry, then listens on `:3000` and reports healthy via
  `GET /v1/health`.

## Observe it

```bash
curl -s localhost:3000/v1/health          # {"data":{"status":"ok"},"meta":{...}}
curl -s localhost:3000/metrics            # Prometheus exposition (gated by METRICS_ENABLED)
curl -si localhost:3000/v1/health | grep -i x-request-id   # correlation id echoed to the caller
```

Every request emits exactly one structured JSON completion line carrying the request id, method,
route, status, and latency. A caller-supplied `x-request-id` is reused (sanitised + length-bounded);
otherwise one is minted. Auth headers/tokens and request bodies are never logged.

## Trip the rate limiter

With a low `RATE_LIMIT_MAX`, exceed it from one caller; the over-limit request returns HTTP 429 in the
`{ error: { code: "RATE_LIMITED" }, meta }` envelope with a `Retry-After` header (never a 500). A
second caller is counted independently. `/v1/health` and `/metrics` are exempt.

## Graceful shutdown

`SIGTERM`/`SIGINT` stops accepting new connections, drains in-flight requests, and closes the pool
within `SHUTDOWN_TIMEOUT_MS` (hard-deadline fallback forces exit).

## CI

`.github/workflows/ci.yml` runs the constitution hard gate on every change: `turbo run typecheck lint
build`, then the Vitest `unit`/`integration`/`invariants` projects against a provisioned Postgres
(`TEST_DATABASE_URL`). DB-backed tests skip cleanly if no database is configured.

## Known limitation (FR-020)

The baseline rate limiter is **per-process** (in-memory counters via `@fastify/rate-limit`). Running
N instances behind a load balancer multiplies the effective limit by N. A distributed/shared-store
limiter (e.g. Redis) is an explicit **out-of-scope follow-up**, not part of this epic. Likewise,
OpenTelemetry distributed tracing, log shipping/aggregation, dashboards, and alerting are follow-ups.
```
