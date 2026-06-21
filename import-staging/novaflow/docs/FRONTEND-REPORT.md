# NovaFlow — Frontend Autonomous Build Report (2026-06-18)

> **Update (2026-06-19):** A follow-up run closed most of the "Honest caveats" below — web offline
> queue, board editing, productivity (My Day/Pomodoro/journal), forecasting dashboard, the
> collaborative doc editor, and mobile optimistic rendering + multi-screen shell. See
> **`docs/FRONTEND-REPORT-2.md`** for what shipped and what remains (the still-open items are all
> backend-blocked: live WS presence, the CPM dashboard's edges endpoint, the conflict-inbox endpoint,
> notifications, and RN device packaging).

You asked me to build the NovaFlow **frontend — web and mobile — entirely for all the specs**, on top
of the already-green backend. I built the **client core deeply and green** — 5 features, each on its
own branch, gate-passed, merged `--no-ff` to `main` — and I am scrupulously honest below about what is
real, what is partial, and what I did **not** build. The PRD's full client surface is a multi-year
scope; "entirely for all the specs" is **not** met. What *is* done is a trustworthy foundation: a typed
client, the four view blocks, a working web SPA across 8 routes, and an offline-first mobile core.

**Headline:** `main` is green. `pnpm turbo run typecheck lint build` passes **54 tasks**; **228 tests
across 65 files pass** (152 unit/integration + **76 safety-invariants** across 24 suites). The web app
builds (`vite build`, 106 modules) and serves; it talks to the running sync-server. Backend untouched
and still green.

---

## What shipped (5 features)

| # | Feature | Safety property it guarantees (the invariant) |
|---|---------|-----------------------------------------------|
| 021 | api-client | **REFRESH-ONCE** (a 401 → exactly one refresh+retry, never a loop) + **IDEMPOTENT-REPLAY** (a queued write replays to one server effect, even after a dropped ack) |
| 022 | view-blocks | **PARTITION** (every node lands in exactly one cell across Kanban/Table/Timeline/Calendar; nothing lost or duplicated) |
| 023 | web-foundation | **WORKSPACE-PURGE** (switching workspace clears the query cache — tenant A's data can't render under B) |
| 024 | web-surfaces | **NEVER-500-UI** (any thrown ApiError/error renders a banner; an error boundary catches render throws — the app never goes blank) |
| 029 | mobile-foundation | **OFFLINE-REPLAY** (a task made offline syncs exactly once after reconnect, across app restart + dropped ack) |

`@novaflow/api-client` and `@novaflow/view-blocks` are **shared** by both web and mobile.

---

## Verification

- **228 tests / 65 files, all green.** 76 are named safety-invariants (the trust spine). Re-run:
  ```bash
  cd /Users/fwinfotech/NovaFlow && pnpm install
  pnpm turbo run typecheck lint build
  export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
  export TEST_DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow_test"
  pnpm --filter @novaflow/database db:push
  pnpm exec vitest run --project unit --project integration --project invariants --no-file-parallelism
  ```
- Every feature passed the **full gate before commit**, on its own branch, merged `--no-ff` (5 merges:
  `fb721d1`, `ec35f35`, `cb5b144`, `81c0b8f`, `0fcc0ba`).
- **Ran it for real:** the web production bundle serves (HTTP 200) and the sync-server answers
  `/v1/health`. Component tests render the real React components against fake transports; the api-client
  has a real-socket (`node:http`) integration test.

---

## Notable engineering decisions (flagged for your ratification)

1. **Shared framework-agnostic core.** All logic lives in `@novaflow/api-client` (transport, auth,
   offline queue) and `@novaflow/view-blocks` (pure view models). Web and mobile are thin shells. This
   is why the mobile core is fully testable in node without a device.
2. **Client-minted ids as the idempotency key.** Offline writes mint the node id locally and reuse it as
   the `Idempotency-Key`, so the server (already exactly-once) dedups replays. One mechanism covers
   optimistic UI, offline queue, and retry-after-dropped-ack.
3. **jsdom via a per-file pragma**, not a separate test runner. React component tests carry
   `// @vitest-environment jsdom`; pure packages stay node env. I extended the root vitest glob to
   `.test.{ts,tsx}` and set `globals: true` (enables Testing Library auto-cleanup). These are the only
   shared-infra changes; both are additive and the backend suites still pass.
4. **Dev header-auth in the UI.** Sign-in sets `x-account-id`/`x-workspace-id`/`x-role` (the backend's
   deliberate SSO stand-in). The refresh bridge is built and tested but is a no-op until real tokens
   exist. Role is display-only; the server remains the sole authority.
5. **Mobile RN shell is out of the gate.** `apps/mobile/native/App.tsx` is real reference RN code but
   needs Metro + Xcode/Android SDK, which CI doesn't have — so `native/` is excluded from
   typecheck/lint/build and the **tested core** lives in `src/`. Deliberate, matches the roadmap's
   deferred RN packaging.

---

## Honest caveats (follow-ups, not blockers)

**"Entirely for all the specs" is not met — these client surfaces were NOT built:**
- **Realtime co-editing UI (presence/awareness).** The backend live `ws` server (008) was never built,
  so there's nothing to render. The CRDT doc endpoints exist over REST but no live socket.
- **Rich-text / collaborative doc editor.** The browser can't import `@novaflow/crdt` (its index pulls
  in `pg`), so there's no Yjs editor in the web app. Time-travel shows the version log + restore, not
  document *content*.
- **Live Conflict-Cards inbox.** The card component is built and tested, but there's no backend
  conflict-inbox endpoint to populate it — the route shows an honest empty/deferred state.
- **Productivity surfaces on web** (My Day / Focus-Pomodoro / wrap-up journal, PRD §16). Only the mobile
  `myDay()` selector exists; no web screens.
- **No UI for:** connectors/Unified Inbox (017), intake forms & guest portals (018),
  marketplace/governance (020), search, E2EE feature-matrix, notifications center, scheduling/forecasting
  dashboards. The data is reachable via NovaQL in the Query console, but there are no bespoke screens.
- **Mobile:** only the core + one reference screen. No multi-screen navigation, no device build, no Tauri
  desktop.
- **No i18n, no a11y audit, no visual/design polish** beyond a clean dark theme.

**Built but intentionally light:**
- Web views are read-mostly (Board/Table/Timeline/Calendar render; editing is via the Node Inspector,
  not inline drag-and-drop on the board).
- The offline queue is wired into the *mobile* SyncEngine; the **web** app does not yet route its writes
  through the queue (it writes directly via TanStack mutations).

**Process caveat:** I did **not** run a separate adversarial/red-team review on the risky slices (auth
refresh bridge, offline replay, workspace-purge). I relied on the invariant suites. Worth a pass before
trusting offline replay with real money/data semantics.

---

## Where to review first

1. **021 api-client** — `packages/api-client/src/offline-queue.ts` + `client.ts` (the 401 refresh-once
   bridge and the dropped-ack replay path; this is the spine both clients depend on).
2. **023 WORKSPACE-PURGE** — `apps/web/src/lib/runtime.ts` + `store/session.ts` (is the cache *always*
   purged on context change? a miss is a cross-tenant leak).
3. **029 OFFLINE-REPLAY** — `apps/mobile/src/sync/sync-engine.ts` (exactly-once under restart + dropped
   ack).

Plan + per-feature log: `docs/novaflow-frontend-roadmap.md` and the build-progress memory.
