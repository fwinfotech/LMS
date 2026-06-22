# NovaFlow — Full Verification Report (2026-06-19)

You asked me to **verify all the UI and backend for all the specs, one by one**. I drove the real
system end-to-end — the live API over a socket, and the web app in a real headless browser — not just
the test suite. **Two real production bugs surfaced that only a real browser could catch; I fixed both,
gated, and merged them.** `main` is green.

**Headline:** `pnpm turbo run typecheck lint build` passes **54 tasks**; **277 tests / 81 files**
(169 unit/integration + **108 safety-invariants** across 33 suites). The web app was driven in
headless Chrome against the live sync-server: **all 11 routes render with live data, and a read+write
round-trip persists to the DB.** Backend endpoints, append-only triggers, and CORS verified live.

---

## Bugs found and fixed during verification (the most important output)

| # | Bug | Why tests missed it | Fix |
|---|-----|---------------------|-----|
| 035 | **No CORS on the API.** Preflight `OPTIONS /v1/nodes` returned **404**; cross-origin responses had no `access-control-allow-origin`. Every browser call carries custom headers (`x-account-id…`, `Idempotency-Key`) → forces a preflight → **the SPA was blocked from the API entirely.** | Component tests use a fake transport (no browser CORS); the curl smoke sends no `Origin`. | `@fastify/cors` registered first in `buildApp` (reflect origin in dev, `CORS_ORIGINS` allowlist in prod). |
| 036 | **`fetch` "Illegal invocation" in the browser.** `FetchTransport` stored `globalThis.fetch` on the instance and called `this.fetchImpl(...)`, so `this` was the transport, not the Window — every data load threw. | Node/undici and jsdom tolerate the wrong `this`; only a real browser enforces it. | Bind the resolved fetch to `globalThis` in the constructor; regression test asserts `this === globalThis`. |

Both are merged (`553191a`, `d368e90`) with tests. After the fixes, the re-driven browser shows every
data route loading live data (screenshots: `/tmp/nf-board.png`, `/tmp/nf-insights.png`).

---

## Backend — verified live (real socket + real Postgres)

Drove `.claude/skills/run-app/scripts/smoke.sh` against the running server, plus direct SQL/curl:

| Spec | Verified behaviour |
|------|--------------------|
| 003 api-platform | health envelope; **idempotency** replay → same id (exactly-once) |
| 004 graph-core | node create/get/patch/delete; edge create; **impact** (downstream correct); **tenant isolation** → 404 |
| 005 novaql | filter, traversal, `aggregate: count by status`; malformed query → **422 PARSE_ERROR** (never-500) |
| 006/011 crdt + temporal | doc co-edit converges; `at/:version` reconstructs; restore appends an op (history intact) |
| 009 permissions | no-auth → **401**; guest create → **403** |
| 001/019 append-only | `UPDATE crdt_ops` → rejected by trigger; `audit_log` BEFORE UPDATE/DELETE row-trigger confirmed in `information_schema` |
| 035 CORS | preflight → **204** with allow-origin/methods/headers; exposes `idempotent-replay` |

Backend features with **no HTTP route** (workflow-engine sandbox, scheduling CPM, notifications,
conflict inbox, audit-event emission) were verified by their **invariant suites only** — they have no
live surface to drive (and several are flagged elsewhere as not-yet-wired to routes).

---

## Web UI — verified in a real browser (headless Chrome via CDP, against the live API)

Signed in (the form pre-fills the seeded workspace), then navigated every route and read the rendered
DOM + captured screenshots:

| Route | Verified |
|-------|----------|
| Sign in | renders; "Enter workspace" signs in |
| My Day | live tasks bucketed (4 under "No date"); Pomodoro 25:00 + controls; wrap-up journal |
| Board | kanban `open 2 / done 2` with real cards, ◀▶ move controls, quick-add; **screenshot ✓** |
| Table | sortable rows of live tasks |
| Timeline / Calendar | "4 unscheduled" / month grid with "4 undated" |
| Insights | **forecast from live data** — backlog 2, P50 9wk, P85 24wk, cycle-time P50/P85/P95, throughput chart; **screenshot ✓** |
| Inspect / Query / Docs / History | static surfaces render (await user input) |
| Conflicts | honest "pending a backend endpoint" empty state |
| Header | **Synced** indicator green; workspace switcher; role; sign out |

**Write round-trip:** quick-added a task on the Board in the browser → card appeared → persisted to the
DB (`verify-write-001 | open`). Proves the full path (CORS preflight → POST with auth + Idempotency-Key
→ DB → query-invalidate → refetch → render). Error degradation also confirmed: before the fixes, data
routes showed a graceful `NETWORK_ERROR` banner, never a blank screen (NEVER-500-UI holds).

---

## Honest caveats (what was NOT fully verified)

- **No automated click-through of every interaction.** I drove sign-in, all-route navigation, and one
  representative write in a real browser; the rest of the interactions (e.g. doc-editor convergence
  across two live tabs, time-travel restore from the UI, board move persisting) are covered by the
  component/invariant tests, not re-driven live. No Playwright/CDP test was committed (none installed) —
  the CDP driver was a throwaway script.
- **Mobile not run on a device/simulator.** The core is node-tested (SyncEngine, AsyncStorage, myDay,
  optimistic merge); `native/` needs Metro + Xcode/Android SDK (deferred), so the screens weren't run.
- **Non-HTTP backend features** (workflow sandbox, CPM, notifications, conflict inbox) verified by
  invariant suites only — no live HTTP surface exists to drive them.
- **No adversarial/red-team pass.** Relied on the invariant suites (which earned their keep — the
  doc-editor CONVERGENCE invariant caught a real op-ordering bug in a prior run).

---

## Net result

`main` is green: **54 tasks, 277 tests (169 + 108)**. The web app now actually works against the API in
a browser (it did not before this pass — two blocking bugs). The running system (sync-server `:3100`,
web preview `:4173`) is left up for you to click through. First things to re-check yourself: the two
fixes — `apps/sync-server/src/cors.ts` and `packages/api-client/src/transport.ts`.
