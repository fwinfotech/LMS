# Quickstart: Search & Discovery (044)

## The endpoint — `GET /v1/search`

Finds nodes by a title fragment in the caller's active workspace and returns `{ id, type, title }`
summaries (plus a relevance `rank`), so the inspector can be opened with no UUID. Standard
`{ data, meta }` envelope; bad input maps to a machine-readable error code, never a 500.

```bash
# member of a workspace (dev-header auth in dev/test)
curl -s 'http://localhost:3100/v1/search?term=roadmap&limit=20&offset=0' \
  -H 'x-account-id: acct' \
  -H 'x-workspace-id: <WORKSPACE_UUID>' \
  -H 'x-role: member'
# => { "data": { "hits": [ { "id": "...", "type": "Task", "title": "Quarterly Roadmap", "rank": 1.2 } ],
#                "total": 1, "limit": 20, "offset": 0 }, "meta": { "requestId": "..." } }
```

Query params:

- `term` (required) — free text. Empty / whitespace-only → empty-success (no scan). Special FTS
  characters (`& | : ' " ( )`) are literal user text (no operator interpretation, no injection). A
  term beyond the 256-char domain bound → `422 VALIDATION_FAILED` (details `searchCode:
  SEARCH_TERM_TOO_LONG`).
- `limit` (1–100, default 20), `offset` (≥0, default 0). A page past the last returns an empty page.

Scoping guarantees (the named safety invariant): results are always within the caller's workspace,
exclude soft-deleted nodes, and exclude nodes the caller may not read (and never the security node
types ApiKey/Invitation).

## Web client surfaces

- **Search box** (always available in the header): type a fragment → live ranked results → click a
  result to open the inspector by id. Clearing the box clears results; switching workspace purges
  stale results; an API error renders an inline banner (never a blank screen).
- **Command palette**: open with **Cmd/Ctrl+K** (input auto-focused). Type a fragment, move the
  selection with **↑/↓**, **Enter** navigates to the highlighted node, **Esc** closes and restores
  focus. A no-match shows an explicit empty state. The palette reuses the SAME `useSearch` hook as the
  box, so ranking/scoping are identical.

Both surfaces navigate to `/inspect?id=<id>`; the inspector reads `?id=` and targets that node.

## Architecture (the port)

`@novaflow/search` exposes a single `SearchPort` with two adapters behind one contract:

- `InMemorySearchAdapter` — tests only.
- `PgSearchAdapter` — production: a generated `title_tsv` tsvector (+ GIN) over
  `properties->>'title'` (migration `0005_node_title_search`), maintained automatically across node
  create/update/soft-delete.

Routes, the NovaQL planner, and web code depend ONLY on the port + `SearchService` (the
composition root in `apps/sync-server/src/routes.ts` is the single place naming `PgSearchAdapter`).
The **port-isolation** invariant enforces this; the **search workspace-and-read isolation** invariant
enforces the scoping guarantees against both adapters.

## Running the DB-backed tests

DB-backed tests (`*.integration.test.ts` and the Postgres half of the isolation invariant) skip
cleanly when `TEST_DATABASE_URL` is unset. To run them:

```bash
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
export TEST_DATABASE_URL="postgresql://<user>@localhost:5432/novaflow_test"
pnpm --filter @novaflow/database db:push   # applies 0005_node_title_search
pnpm exec vitest run --project unit --project integration --project invariants --no-file-parallelism
```

NovaQL's `contains`→`ILIKE` substring path (`planner.ts:60-63`) is unchanged and remains the
in-query filter; the indexed `GET /v1/search` is the primary discovery path (FR-016).
