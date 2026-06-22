# NovaFlow — Frontend Build Roadmap (web + mobile)

Derived from `docs/novaflow-roadmap.md` (rows 021–022 + the deferred RN/Tauri clients) and the PRD
constitution. The backend (sync-server + 13 packages) is built and green on `main`; this roadmap builds
the **client surface entirely** — a React 19 + Vite web app and a bare React Native mobile app — on top
of the existing REST/GraphQL + CRDT API.

Same loop as the backend build: branch `NNN-slug` → layers → gate green → `merge --no-ff` → memory →
next. Each feature ships unit + integration + ≥1 named safety-invariant test.

## Frontend constitution (inherits the platform constitution)

1. **Envelope discipline.** The API speaks `{ data, meta }`; the client unwraps `.data` and maps
   `{ error: { code } }` to typed client errors — a handler never sees a raw envelope or a bare throw.
2. **Auth is display-only on the client.** Decoded role/claims drive UI affordances only; the server is
   the sole authority. A 401 triggers **exactly one** refresh+retry, never a loop.
3. **Workspace context is explicit.** Every request carries the active workspace; switching workspace
   purges cached data so tenant A's nodes can never render under tenant B (mirrors backend isolation).
4. **Offline-first writes are idempotent.** Queued mutations key by a natural/idempotency id; replay
   produces exactly one server effect (carries `Idempotency-Key`). Survives reconnect.
5. **CRDT content stays binary.** Collaborative doc edits ride the existing base64 Yjs op endpoints;
   the client never invents ops by hand and converges deterministically.
6. **Pure view models.** View renderers (Kanban/Table/Timeline/Calendar) are pure data→viewmodel
   transforms — every node lands in exactly one place, nothing is dropped or duplicated.
7. **Shared core, thin shells.** Logic lives in framework-agnostic packages (`api-client`, `view-blocks`)
   reused by both web and mobile; React/RN components are thin presentation.

## Roadmap (execute top to bottom)

| # | Branch | Implements | Safety invariant | Depends |
|---|--------|-----------|------------------|---------|
| 021 | 021-api-client | `@novaflow/api-client`: typed transport, `{data,meta}` unwrap + error map, auth/refresh bridge, workspace context, Idempotency-Key, **offline mutation queue** | **IDEMPOTENT-REPLAY** (queued write replays once) + **REFRESH-ONCE** (401→one refresh) | 007,009 |
| 022 | 022-view-blocks | `@novaflow/view-blocks`: pure Kanban / Table / Timeline / Calendar view-models + inter-block selection model | **PARTITION** (every node in exactly one cell, none lost) | 004,005 |
| 023 | 023-web-foundation | `apps/web` React 19 + Vite SPA: app shell, router, auth bridge, TanStack Query + Zustand store, workspace switcher, board (Kanban) view wired to api-client + view-blocks | **WORKSPACE-PURGE** (switch clears cache) | 021,022 |
| 024 | 024-web-surfaces | Node detail + edit, NovaQL query console, impact view, Conflict Cards inbox, time-travel (history/restore) screens | **NEVER-500-UI** (parser/api errors render, never blank-screen) | 023 |
| 029 | 029-mobile-foundation | `apps/mobile` bare RN: app shell, `KeyValueStore` port (in-memory default), offline queue reuse, My Day + board screens over api-client | **OFFLINE-REPLAY** (mobile queue idempotent across restart) | 021,022 |
| 030 | 030-mobile-surfaces | Capture (quick-add node), node detail, NovaQL-backed lists, sync status | reuses 021 invariants | 029 |

## Decisions / deviations (ratify in the morning)

- **Numbering continues the existing scheme** (021+); 021/022 were planned-but-unbuilt in the backend
  roadmap, now realized as the client foundation. Reversible (rename only).
- **Component tests use jsdom + @testing-library** via a per-file `// @vitest-environment jsdom` pragma,
  keeping the single root Vitest config. Pure packages (api-client, view-blocks) stay in node env.
- **Realtime presence (008) is partial backend-side** (no live `ws` server). The web/mobile CRDT editor
  rides the REST op endpoints (commit/load/since) and converges; live awareness/presence push is flagged
  deferred, matching backend reality.
- **Mobile is bare RN with thin screens**; all testable logic lives in `api-client`/ports tested in node
  env. Full Metro/device packaging (Tauri too) stays deferred per the platform roadmap.

## Deferred (interfaces present, runtime not built tonight)

Live WebSocket presence/awareness UI · Tauri desktop packaging · RN device/Metro build & store packaging ·
rich-text WYSIWYG doc editor (CRDT plumbing built; editor surface is minimal) · E2EE UI matrix · full
i18n/a11y audit pass. All re-listed in the morning report.
