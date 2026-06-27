# NovaFlow

> **⚠️ ARCHIVED — historical design docs for the original standalone NovaFlow product.** NovaFlow has
> been merged into the Lumen LMS monorepo. The Fastify `apps/sync-server` described below was
> **retired** (2026-06-27); its entire route surface now runs as the NestJS **`workspace` module** in
> `apps/api/src/modules/workspace` (one app, one gate). The `apps/sync-server` paths and the
> `docker-compose.yml` here no longer build. Kept for design/PRD reference only — see
> [`docs/INTEGRATION-ROADMAP.md`](../INTEGRATION-ROADMAP.md) for the live architecture and what remains.

Open-core, real-time, **graph-native** task & project management. Every entity — task, doc, goal,
person, dependency — is a node in one connected graph. Teams edit live, work offline, compose their own
views, and automate deterministically.

Built from `NovaFlow-PRD.md` v2.0. See [`docs/novaflow-roadmap.md`](docs/novaflow-roadmap.md) for the
build plan, constitution, and scope.

## Layout (PRD §4)

```
apps/
  sync-server/     Fastify + WS sync + REST/GraphQL (the API)
  web/             React SPA (Vite)
packages/
  shared-kernel/   ids, errors, result, clock, lamport, api envelope
  database/        pg pool, SQL migration runner, schema, test harness
  graph-core/      node/edge model, type registry, traversal, impact analysis
  novaql/          query language (lexer, parser, planner, executor)
  crdt/            Yjs adapter, op model, LWW/OR-set, snapshots, GC
  permissions/     node/edge RBAC evaluation
  scheduling/      critical path / dependency scheduling
  forecasting/     Monte Carlo + cycle-time stats (pure)
  notifications/   rule-based notification engine
  connectors-sdk/  TS SDK for building connectors
  view-blocks/     Kanban, Table, Timeline, Calendar renderers
  api-client/      typed client for the web app
docs/
```

## Develop

```bash
pnpm install
pnpm turbo run typecheck lint build      # static gate
# DB-backed tests (local Postgres):
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
export TEST_DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow_test"
pnpm --filter @novaflow/database db:push # apply schema to the test DB
pnpm exec vitest run --project unit --project integration --no-file-parallelism
pnpm test:invariants:gate                # safety-invariant suite
```

DB-backed tests skip automatically when `TEST_DATABASE_URL` is unset.

## License

Open-core. © 2026 NovaFlow.
