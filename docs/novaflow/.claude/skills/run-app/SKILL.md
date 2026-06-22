---
name: run-app
description: Launch and drive the NovaFlow sync-server (the backend API) on a real socket against a local Postgres, then smoke-test every route. Use when asked to run/start the app, boot the server, or confirm a change works end-to-end (not just via the test suite). There is no web UI yet — the runnable app is apps/sync-server.
---

# Run NovaFlow

The runnable application is **`apps/sync-server`** — a Fastify REST/GraphQL graph + CRDT
sync server on top of the workspace packages. `apps/web` is listed in the README but is **not
built**, so there is no frontend to launch. "Run the app" = boot the sync-server and drive it.

The server needs a live Postgres. The pool connects lazily, so the process will `listen()`
without a DB, but every route 500s until `DATABASE_URL` points at a migrated database with the
FK-required `workspaces`/`accounts` rows seeded.

## Verified launch (one shot)

```bash
cd /Users/fwinfotech/NovaFlow
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"   # psql/createdb on PATH

# 1. Build all packages + the server (sync-server imports the packages' dist output)
pnpm turbo run build

# 2. Runtime DB — dedicated, NOT novaflow_test (the test suite truncates that one)
createdb -h localhost -U fwinfotech novaflow 2>/dev/null || true
export DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow"
pnpm --filter @novaflow/database db:push           # applies 0001_init, 0002_append_only, 0003_idempotency

# 3. Seed the FK roots (workspaces/accounts) — nodes/edges/crdt_ops all REFERENCE workspaces(id)
psql "$DATABASE_URL" -f .claude/skills/run-app/scripts/seed.sql

# 4. Boot on a real socket. PORT 3000 is often taken by another local app (the Lumen LMS),
#    so default to 3100. Run in the background.
DATABASE_URL="$DATABASE_URL" PORT=3100 node apps/sync-server/dist/server.js &
#    -> "NovaFlow sync-server listening on http://127.0.0.1:3100"

# 5. Smoke-drive every route (health, graph CRUD, edges, impact, NovaQL, authz, isolation,
#    idempotency, CRDT co-edit, time-travel, append-only trigger)
bash .claude/skills/run-app/scripts/smoke.sh http://localhost:3100
```

`pnpm --filter @novaflow/sync-server dev` runs the same thing under `tsx watch` (live reload)
if you're iterating on server code — but it needs `DATABASE_URL` exported first.

## Auth: header-based dev principal

There is no login yet (WebAuthn/SSO is deferred, PRD §11). Every request carries the principal
in headers — no headers means `401`:

```
x-account-id:   11111111-1111-1111-1111-111111111111   (seeded account)
x-workspace-id: aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa   (seeded workspace "Acme HQ")
x-role:         org_owner | org_admin | member | guest
```

The seed also creates a second workspace `bbbb…bbbb` ("Rival Corp") so you can prove tenant
isolation (workspace B can't see workspace A's nodes → `404`).

## Gotchas (learned the hard way)

- **Valid node types only:** `Task, Epic, Doc, Goal, Person, Team, ExternalObject` — there is no
  "Milestone". Unknown type → `422 VALIDATION_FAILED`.
- **Task `status` enum:** `open | in_progress | blocked | done` (not "todo"). `priority`:
  `low | medium | high | urgent`. `title` is required.
- **NovaQL is GraphQL-ish, not Cypher:** `tasks(filter: {status: "done"})`,
  traversal `tasks ->depends_on-> epics`, aggregate `tasks aggregate: count by status`.
  Collections are plural-or-singular aliases (`tasks`/`task` → `Task`). Malformed queries return
  `422 PARSE_ERROR` with line/col — they never 500.
- **CRDT ops are binary Yjs updates, base64-encoded.** You can't hand-write them. Generate valid
  ones with `node .claude/skills/run-app/scripts/gen-ops.mjs` (uses the built `@novaflow/crdt`),
  then POST them to `/v1/docs/:docId/ops`. `smoke.sh` does this for you.
- **Append-only tables:** `crdt_ops` and `audit_log` reject `UPDATE`/`DELETE` via a DB trigger
  (`novaflow_block_mutation`). That's expected, not a bug.

## Stop / reset

```bash
kill $(lsof -tiTCP:3100 -sTCP:LISTEN)         # stop the server
dropdb -h localhost -U fwinfotech novaflow    # wipe runtime data (optional)
```
