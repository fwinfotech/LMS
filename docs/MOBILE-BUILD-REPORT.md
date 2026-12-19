# Lumen Mobile — Autonomous Build Report (slices 200–215)

> **Historical note.** Written while this repository also contained the VideoMeet (conferencing) and
> NovaFlow (workspace) products. Both were removed before the open-source release; findings about them
> no longer apply.

Built the **entire planned mobile app** for the bare-React-Native learner app (`apps/mobile`): a real
auth gate, a typed API client with auth/refresh, native-backed persistence (keychain/AsyncStorage/RNFS),
and live screens across the full learner surface — Home, Catalog, Course-detail+enroll, the Course
player, Certificates/Programs, Profile/Preferences/Security, Assessments, Reviews/Discussions, Live
sessions, Workspace, and Support/Consent. **All 16 slices (200–215) are merged to `main`** (current tip
`faf0cad8`). The roadmap is in `docs/MOBILE-DEV-PLAN.md`; remaining items are follow-ups (below), not
unbuilt slices.

> **Isolation:** a concurrent overnight session was building the **backend** in the shared
> the main checkout. Slices 200–207 were built in an isolated git worktree on branch
> `mobile-build` (non-colliding **200-band** numbering) and merged to `main` (`1c8a4009`); the worktree
> was then removed and slice 208 built directly on `main` once the backend session went idle.

## What shipped

| # | Slice | Substance (safety property it guarantees) |
|---|-------|-------------------------------------------|
| — | Phase 0 | Plan + constitution + roadmap (`docs/MOBILE-DEV-PLAN.md`) |
| 200 | api-client | Typed `@repo/api-client` (openapi-fetch + committed schema) + auth/refresh transport — AUTH-HEADER, NO-TOKEN-LEAK, REFRESH-ONCE |
| 201 | config-identity | Central config + JWT claim decode — TENANT-FROM-TOKEN (org from token, not a constant) |
| 202 | auth-session | Token store + auth state machine + login/refresh + sign-out — SESSION-PERSIST, SIGNOUT-WIPE (fail-closed) |
| 203 | api-integration | Client singleton, auth bridge, concrete AuthApi, wired offline fetchers — AUTHED-OFFLINE-FETCH, ORG-FROM-TOKEN |
| 204 | auth-shell | `AuthProvider`/`AuthGate`, real sign-in, live-token offline wiring, learnerId from token |
| 205 | learn-data | Defensive `{data}` mappers + query hooks (enrollments/curriculum/progress) — ENVELOPE-SAFE |
| 206 | home-course | Live Home (enrollments + titles + continue hero) & Course player (curriculum + progress) — PROGRESS-REFLECTS-OFFLINE |
| 207 | catalog-enroll | Catalog browse/search + course detail + self-enroll mutation — ENVELOPE-SAFE (catalog) |
| 208 | certificates-programs | Live Certificates (program credentials) + Program-detail progress — ENVELOPE-SAFE (programs) |
| 209 | native-persistence | Bind keychain (session) + AsyncStorage (queue/index) + RNFS (media) via DI ports — PERSISTENCE-ROUNDTRIP |
| 210 | profile-settings | Profile/Preferences/Security screens + full fail-closed sign-out wipe wired — ENVELOPE-SAFE; SIGNOUT-WIPE realized in-app |
| 211 | assessments | Assessment list/take/result + answer model — NO-SUBMIT-WHEN-CLOSED, NO-STRAY-ANSWERS, ENVELOPE-SAFE |
| 212 | social | Course ratings/reviews + discussion threads/posts — ENVELOPE-SAFE (DMs + new-thread deferred) |
| 213 | conferencing-bridge | Course live-sessions + LMS token bridge into the conferencing fold — ENVELOPE-SAFE, TOKEN-BRIDGE |
| 214 | workspace-live | NovaFlow "My Day" mapping pipeline (toViewNodes → myDay) — ENVELOPE-SAFE (live source blocked) |
| 215 | support-consent | Support tickets (list/create/reply) + consent grant/withdraw — ENVELOPE-SAFE |

**Before:** a design-accurate shell rendering hardcoded `COURSES`/`LESSONS`; offline providers fed
`() => null` for the token; a non-persistent, never-mounted login. **After:** a real sign-in gate;
tenant/learner derived from the token; a typed client that auto-refreshes on 401; live Home, Catalog,
Course-detail (enroll), and Course player (curriculum + progress with offline completions reflected
immediately).

## Verification

- **Whole-repo suites green on `main`** (deps/dists/Prisma client built): **`pnpm test` (unit) = 2181
  passed**, 19 skipped, **0 failed**; **invariants = 351 passed**, 307 skipped, **0 failed**. (In a fresh
  worktree, first run `pnpm install` + `pnpm turbo run build` + `pnpm --filter @repo/database
  db:generate` or the cross-repo suite won't collect.) The skips are **DB-gated** tests
  (`skipIf(!hasTestDb)`) — `TEST_DATABASE_URL` was intentionally not set here, as the DB suites are the
  backend session's responsibility and would contend with it on `lumen_test`. Mobile changes are
  frontend-only and cannot affect them.
- **`typecheck` + `lint` + `build` green** for `@repo/mobile` + `@repo/api-client` (+ deps).
- Mobile suite (unit + invariants) grew to **166 tests**; **15 `*.invariant.test.ts` files** carry the
  named safety properties.
- Every slice passed its gate before commit, each on its own branch, merged `--no-ff`. Slices 200–207
  → main via the `mobile-build` worktree (`1c8a4009`); 208–215 built directly on `main`:
  208 `377a4ccf` · 209 `4959d13e` · 210 `2c156f34` · 211 `2792fd2b` · 212 `c8bd1a03` · 213 `f1363023`
  · 214 `b96f6671` · 215 `faf0cad8` (current main).

> **Worktree prerequisite (important):** a fresh git worktree has no `node_modules`, no built package
> `dist/`, and no generated Prisma client (all gitignored). Before the *full-repo* suite will even
> *collect*, run: `pnpm install` → `pnpm turbo run build` → `pnpm --filter @repo/database db:generate`.
> (My per-slice mobile/api-client gates never needed this; only the cross-repo total does.)

## Notable engineering decisions

- **Committed `openapi.json` + generated `schema.ts`** for `@repo/api-client` (they were gitignored), so
  the typed client is reproducible without booting the 36-ESM-package API overnight.
- **Wrapper-fetch auth/refresh** (not openapi-fetch middleware) — version-stable, unit-testable; the
  single retry is structurally loop-proof.
- **Tenant from token, learner from token `sub`** — no `/me/profile` round-trip at startup; authed
  requests never carry the demo bootstrap org.
- **UI components kept in `apps/mobile`** (not promoted to `@repo/ui-native`) to avoid a `tsup`+RN
  package-build fight overnight; promotion is a follow-up.
- **Split planned slice 203 → 203 (testable api-integration) + 204 (auth-shell glue)**; the original 205
  (ui-primitives) was deprioritized in favor of the testable data layer.
- **Catalog search is client-side** (`filterCatalog`) because the OpenAPI contract omits the catalog
  query params; server-side search/facets is a follow-up.

## Honest caveats (follow-ups, not blockers)

- **Not runtime-verified.** The gate covers typecheck + lint + pure Vitest. **No iOS/Android/simulator
  run, no live-API E2E, no Metro bundle** ran (toolchain/API unavailable unattended). The RN screens
  (`App.tsx`, Home, Catalog, CourseDetail, Course, Login) are **typecheck-only — QA on a device first**,
  and confirm `@repo/api-client` (consumed as TS source) resolves under Metro.
- **Native persistence is bound (209) but not runtime-verified.** keychain/AsyncStorage/RNFS are wired
  through DI ports in `src/native/persistence.ts` and the adapter logic is unit-tested, but it needs a
  device/simulator run before it actually persists. **`pod install` now succeeds** — slice **216**
  replaced the unmaintained `react-native-fs@2.20.0` (legacy-only, broke RN-0.86 New-Arch codegen) with
  the maintained drop-in fork **`@dr.pogodin/react-native-fs@2.39.1`** (pod: `ReactNativeFs`). The RNFS
  adapter (recursive size/delete, base64 read) still needs on-device QA.
- **Full sign-out wipe is now wired (210)** via `useSignOut` (offline flush → downloads wipe → clear
  stores → token clear) — but, like all screens, it's typecheck-only and unverified on device.
- **Deferred / blocked features (flagged, not silently skipped):**
  - **Live NovaFlow workspace data (214) is BLOCKED** — the unified API exposes no workspace endpoints
    and the NovaFlow runtime needs its own base-url/auth (identity unification = needs-human). The
    mapping pipeline is built + tested; the screen shows labelled sample data until a source is wired.
  - **Direct messages + new-thread creation (212)** deferred; **notification feed (215)** has no API
    endpoint (only preference toggles, which ship in Preferences).
  - **Conferencing room (213):** entering the WebRTC room is the conferencing fold's job (Meetings tab) —
    not runtime-verified; deep SessionRoom-from-course integration is a follow-up.
- **Untyped OpenAPI request bodies** (PUT /me/preferences, submissions, reviews, posts, tickets) are sent
  via a `as unknown as Record<string, never>` cast — runtime is correct but untyped. Fix by adding the
  DTOs to the API's OpenAPI doc, then regenerating `schema.ts`.
- **Backend gaps** (scoped around): `/me/enrollments` has no course title; no `GET /programs/:id` (no
  program titles); catalog query params absent; **refresh-token contract unconfirmed**; no
  per-course-certificate / checkout-create / push-token endpoints; paid enroll hits the entitlement gate
  (mobile checkout deferred to web).
- **Demo creds prefilled** in Login (gate behind a build flag pre-launch).
- **No adversarial review** on the auth/security/privacy slices — worth a focused pass on `auth/*`,
  `api-client`, and the sign-out wipe.

## Status — merged to `main`

All 16 slices (200–215) are on `main` (`faf0cad8`): 200–207 via the `mobile-build` worktree merge
(`1c8a4009`), 208–215 built directly on `main` afterward. The worktree and the `mobile-build` branch were
removed. Work continues directly in the main checkout.

## Where to review first

1. **`packages/api-client/src/index.ts` + `apps/mobile/src/auth/*` + `useSignOut`** — the
   security/privacy-sensitive core. Start with the `*.invariant.test.ts`.
2. **`apps/mobile/App.tsx` + all screens** — typecheck-only glue needing a device/QA pass (`pod install`).
3. **The committed `openapi.json`/`schema.ts` decision** + the untyped-body casts.

## Remaining — follow-ups only (all planned slices 200–215 shipped)

On-device QA incl. `pod install`; RNFS adapter QA; live NovaFlow source (needs-human auth); DMs +
new-thread + notification-feed (backend gaps); RN video player; Metro resolution check; server-side
catalog
search, refresh-token contract, no GET /programs/:id → program titles).
