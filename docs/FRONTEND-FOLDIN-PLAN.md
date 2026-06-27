# Workstream D — frontend fold-in plan (conferencing-web + novaflow-web → apps/web)

> Build-ready, ordered increment plan for folding the two standalone frontends into the unified `apps/web`
> shell (the Learn / Meetings / Workspace pillars from `080`). Produced 2026-06-27 by a 4-reader parallel
> assessment of the actual code; the Haiku-generated sizing has been corrected to realistic estimates.

## Architecture (how the fold works)

- **Mount strategy:** add nested route objects under `/meetings/*` (conferencing) and `/workspace/*`
  (novaflow) in `apps/web/src/router.tsx`, lazy-loaded. Folded screens **reuse apps/web's providers** —
  `AuthProvider` (session, `apiFetch`, logout), the shared `QueryClient`, `ThemeProvider`, i18n context,
  and `@repo/ui-web` — instead of each app's standalone copies. The two friction points are conferencing's
  standalone auth/query setup and novaflow's `RuntimeProvider` context — each needs a thin adapter.
- **API clients — KEEP AS-IS short-term.** conferencing uses `@repo/conferencing-api-client` (OpenAPI-gen,
  ~20 consumers); novaflow uses hand-written `@repo/novaflow-api-client` (~30 consumers). Both are
  battle-tested. Merging into one `@repo/api-client` needs a combined OpenAPI emit (B4) and ~50 import
  rewrites — **infrastructure work that does NOT unblock the folds**, so defer it (it's a B/E task, not a
  D blocker). Folded screens keep their existing client.
- **Design-tokens / i18n — safe to merge** (zero collision: Lumen raw hex vs novaflow `--nf-` prefixed CSS
  vars; Lumen 5 i18n keys vs novaflow 83 namespaced keys). But it is *reconciling two token architectures*,
  not a trivial concat — budget real time.
- **Entitlement gating:** today the nav uses `VITE_FEATURE_MEETINGS` / `_WORKSPACE` flags + role/tenantId
  from the JWT. Replace the flags with real per-org `productScopes` once the unified token (`075`) ships.
- **Infra dependencies:** the live conferencing room needs the `/session` Socket.IO namespace + a LiveKit
  SFU running; novaflow CRDT docs need `/v1/docs/*` endpoints. Both are gated behind those.
- **Tests:** Vitest + jsdom component tests (the `nav.test.tsx` pattern). Gate via the canonical combined
  run (`vitest run --project unit --project integration --no-file-parallelism`).

## Ordered increments (lowest-risk first; each its own NNN-slug, gate-green + merged)

| # | Slug | What | Size (realistic) | Notes |
|---|------|------|------|-------|
| ✅ 080 | web-shell-pillars | the Learn/Meetings/Workspace nav IA + landing routes | done | shipped |
| D1 | provider-bridge | adapter so conferencing/novaflow screens read apps/web's auth + shared QueryClient (no standalone providers) | S–M | prerequisite for every route fold; the real risk is the auth-state shape (conferencing uses `useSyncExternalStore`, novaflow a `RuntimeProvider`) |
| D2 | design-tokens-i18n-merge | one `@repo/design-tokens` (both token sets) + one `@repo/i18n` (novaflow catalog, namespaced); WCAG-contrast invariant across both themes | M | "lightweight" only in collision terms — reconciling two token systems is real |
| D3 | meetings-account | fold the 5 VideoMeet account-settings pages (profile/password/sessions/mfa/privacy) under `/meetings/account/*` — stateless, `useAuth` + `apiFetch`, no socket/LiveKit | M | **best first real fold** — proves the D1 bridge end-to-end |
| D4 | meetings-public | guest join `/meetings/join/:token` + invite-accept (public, outside RequireAuth) | M | orthogonal to auth |
| D5 | meetings-scheduler | meetings list/create/detail CRUD under `/meetings` (TanStack Query, no realtime) | M | real scheduler UX |
| D6 | meetings-lobby | pre-room lobby/prejoin/waiting (Socket.IO roster, device picker, no media) | M | needs `/session` socket (mock in tests) |
| D7 | meetings-room | the live room: roster/chat/screenshare/breakouts/recording/files/consent (Socket.IO + LiveKit) | L | **needs live `/session` + LiveKit SFU**; biggest single piece; after it, delete conferencing-web |
| D8 | workspace-basics | novaflow MyDay + Board + Table under `/workspace/*` via a Runtime→apps/web adapter | M | needs the RuntimeProvider bridge |
| D9 | workspace-views | calendar/timeline/insights/activity/mentions/conflicts + admin (marketplace/connectors, role-gated) | L | post-MVP-ok |
| D10 | workspace-crdt-docs | Yjs collaborative DocEditor + TimeTravel | L | **stretch** — needs `/v1/docs/*` endpoints; defer to post-launch |

**Sequence:** D1 → D2 → D3 (proves the pattern) → D4/D5 → D6 → D7 (infra) ; D8 → D9 → D10 (novaflow, parallel-able after D1/D2). After D7 the conferencing-web app is deletable; after D8–D10 novaflow-web is deletable.

**Honest caveats on the assessment:** the per-page "stateless/simple" claims (esp. D3) are the optimistic
read of a Haiku agent — verify each page's actual hook/provider usage before folding. The auth-bridge (D1)
is the load-bearing risk: get the session-shape adapter right and D3–D9 fold cleanly; get it wrong and
every fold fights it.
