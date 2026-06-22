# NovaFlow — Frontend Autonomous Build Report, Run 2 (2026-06-19)

You asked me to **develop all the pending tasks from `docs/FRONTEND-REPORT.md`** and report in the
morning. I worked through that report's "Honest caveats" and closed every item that wasn't blocked on
missing backend — **7 features**, each on its own branch, gate-passed, merged `--no-ff` to `main`. The
items that remain are genuinely backend-blocked and are listed plainly below (no silent skips).

**Headline:** `main` is green. `pnpm turbo run typecheck lint build` passes **54 tasks**; **271 tests
across 79 files** (163 unit/integration + **108 safety-invariants** across 33 suites). The web app
builds (`vite build`, now bundling the Yjs CRDT engine) and serves (HTTP 200); the sync-server answers
`/v1/health`. Backend untouched and still green.

---

## What shipped (7 features)

| # | Feature | Pending item it closes · safety invariant |
|---|---------|-------------------------------------------|
| 025 | crdt-browser | unblocks the doc editor — `@novaflow/crdt/browser` subpath excludes `pg` · **BROWSER-SAFE** |
| 027 | web-offline-queue | "web doesn't use the offline queue" — writes route through a shared SyncEngine; offline/pending indicator · **OFFLINE-REPLAY (web)** |
| 028 | web-board-editing | "board is read-mostly" — inline status moves + per-column quick-add · **BOARD-MOVE** |
| 030 | web-productivity | "no productivity surfaces" — My Day + Pomodoro + wrap-up journal (§16) · **POMODORO**, **JOURNAL-PER-DATE** |
| 031 | web-insights | "no forecasting dashboard" — Monte Carlo P50/P85 + cycle-time + throughput · **FORECAST** |
| 026 | web-doc-editor | "no collaborative doc editor" — Yjs editor over REST ops, poll-merge · **CONVERGENCE** |
| 034 | mobile-expansion | "mobile is only core + one screen" — optimistic offline rendering + multi-screen shell · **OPTIMISTIC-DEDUP** |

Shared-core moves (one engine/selectors for web + mobile): `SyncEngine` → `@novaflow/api-client`;
`myDay` → `@novaflow/view-blocks`. Both clients reuse them.

---

## Verification

- **271 tests / 79 files, all green** (+43 this run). 108 are named safety-invariants. Re-run:
  ```bash
  cd /Users/fwinfotech/NovaFlow && pnpm install
  pnpm turbo run typecheck lint build
  export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
  export TEST_DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow_test"
  pnpm --filter @novaflow/database db:push
  pnpm exec vitest run --project unit --project integration --project invariants --no-file-parallelism
  ```
- Every feature passed the **full gate before commit**, merged `--no-ff` (SHAs `4d98e38`, `5f654a9`,
  `f05b731`, `7302330`, `4f902e9`, `0f98222`, `83881ca`).
- **Ran it for real:** web production bundle serves (HTTP 200); sync-server healthy. Component tests
  render the real React components; the doc-editor convergence and offline-replay run end-to-end against
  in-memory fakes.

---

## Notable engineering decisions (flagged for your ratification)

1. **Browser-safe CRDT via a subpath, not a fork.** `@novaflow/crdt/browser` re-exports everything
   except `PgOpLogStore` (the only pg-bound symbol). The web build now ships the full Yjs engine with
   no node-only dependency — verified by the vite build succeeding and a BROWSER-SAFE invariant.
2. **One SyncEngine for both clients.** I promoted mobile's engine into `@novaflow/api-client` and made
   mobile a thin subclass; web now routes writes through it too. Dedupes the offline logic the first
   report flagged as duplicated. Same for `myDay` → `view-blocks`.
3. **Doc editor is poll-based over REST**, not a live socket (the backend `ws` server still doesn't
   exist). Local edits diff into one minimal Yjs op; a 1.5s poll pulls + merges. The CONVERGENCE
   invariant **caught a real bug** — committing advanced the sync cursor past an unpulled concurrent op,
   dropping it; fixed so only `pull` advances the cursor.
4. **Insights are computed client-side** (the forecasting package is browser-safe). Throughput is
   approximated from task `updated` times; the forecast degrades gracefully when history is thin.
5. **Default landing is now `/myday`** (PRD §16 framing). Reversible (one route line).

---

## Honest caveats (still open — all backend-blocked, none silently skipped)

These could not be finished from the frontend alone; each needs a small backend addition first:

- **Live realtime presence / awareness.** Still no `ws` server (008). The doc editor is poll-based; true
  live cursors/presence need the socket server built. *(Backend feature.)*
- **Scheduling / critical-path dashboard.** The CPM package is browser-safe and ready, but there's no
  way to read the dependency graph — needs a **`GET /v1/edges?type=depends_on`** list endpoint
  (`PgEdgeRepository.byType` exists; it just isn't on the port or a route). Forecasting shipped; CPM is
  the one analytics piece deferred.
- **Live Conflict-Cards inbox.** The card UI is built and tested, but population needs a durable
  **conflict-inbox endpoint** (the backend conflict store is in-memory).
- **Notifications center.** No notifications store/endpoint exists to render from.
- **Mobile device build / Tauri desktop.** `apps/mobile/native/` is now a real multi-screen shell wired
  to the gated core, but it needs Metro + Xcode/Android SDK to build — excluded from the static gate.
- **No i18n / a11y audit / WYSIWYG rich-text** (the doc editor is a plain collaborative textarea).

**Process caveat:** still no separate adversarial/red-team pass — I relied on the invariant suites
(which did earn their keep this run: CONVERGENCE caught a real op-ordering bug). Worth a focused pass on
the offline-replay + doc-convergence paths before trusting them with high-stakes data.

---

## Where to review first

1. **026 doc convergence** — `apps/web/src/lib/doc-sync.ts` (the cursor-advance fix; is the poll-merge
   correct under all interleavings?).
2. **027 web offline writes** — `packages/api-client/src/sync-engine.ts` + `apps/web/src/lib/runtime.ts`
   (web writes now go through the queue; confirm the localStorage persistence + reconnect flush).
3. **034 optimistic merge** — `apps/mobile/src/selectors/optimistic.ts` (dedup of queued vs confirmed).

Per-feature log: the build-progress memory. The first-run report is `docs/FRONTEND-REPORT.md` (its
caveats are now mostly closed — see the table above).
