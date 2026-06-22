# Quickstart: Rich-Text Collaborative Editor & Document Time-Travel (053)

This validates US1 (rich editor), US2 (historical preview + restore), and US3 (concurrent convergence)
manually against the running stack.

## Prerequisites

```bash
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
export TEST_DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow_test"
pnpm install
pnpm turbo run build
pnpm --filter @novaflow/database db:push
```

## 1. Run the backend

```bash
pnpm --filter @novaflow/sync-server dev   # Fastify + the /v1/docs op + temporal endpoints
```

The doc/time-travel endpoints used by this feature:

- `GET    /v1/docs/:docId`              — load reconstructed state (workspace-scoped)
- `GET/POST /v1/docs/:docId/ops`        — pull / commit binary Yjs ops
- `GET    /v1/docs/:docId/history`      — version log
- `GET    /v1/docs/:docId/at/:version`  — read-only historical content (preview source)
- `POST   /v1/docs/:docId/restore`      — non-destructive restore (new op; `node:update` required)

All authenticate via the dev headers `x-account-id` / `x-workspace-id` / `x-role`.

## 2. Run the web SPA

```bash
pnpm --filter @novaflow/web dev
```

### US1 — author a formatted document

1. Open the Document editor, enter a fresh doc id (any uuid), click **Open**.
2. The empty doc shows an editable canvas + a formatting toolbar (no error).
3. Apply each format via the toolbar/shortcuts: H1/H2/H3, bold, italic, inline code, bullet + numbered
   list, code block, a hyperlink.
4. Reload the page and re-open the same doc id — the structure renders identically (round-trip).

### US2 — preview a historical version before restoring

1. Make several distinct edits (each commit is a version).
2. Open Time-travel, enter the doc id, click **Load history**.
3. Click a version's number — the **read-only preview** renders that version's content using the same
   renderer as the editor. Switching versions updates the preview. No op is committed during preview.
4. As a write-capable role, click **Restore this version**: a new op is appended (history stays
   intact). As a `guest` role, the Restore affordance is hidden (server stays the sole authority).
5. Request an invalid version (e.g. hit `/v1/docs/:id/at/abc`) → `VALIDATION_FAILED` (422), surfaced
   as an error banner, never a blank screen and never a current-version fallback.

### US3 — concurrent convergence

1. Open the same doc id in two browser tabs.
2. Edit disjoint regions in each (one adds a heading at the top, the other formats a word lower down).
3. Within ~1.5 s (the poll cadence) both tabs converge to the same rendered structure; an in-progress
   edit is never clobbered by an incoming remote op.

### US4 — diff

1. In Time-travel, select an older version and click **Compare to current** — added (green `+`) and
   removed (red `-`) lines are shown; identical versions report "No differences".

## 3. Tests

```bash
pnpm exec vitest run --project unit --project integration --project invariants --no-file-parallelism
```

Named invariants proved: `INV-RICH-ROUNDTRIP`, `INV-PREVIEW-READ-ONLY`, `INV-RICH-CONVERGENCE`,
`INV-RESTORE-NON-DESTRUCTIVE`, `INV-WORKSPACE-ISOLATION`.
