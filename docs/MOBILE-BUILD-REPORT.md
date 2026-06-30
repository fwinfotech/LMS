# Lumen Mobile — Autonomous Build Report (slices 200–207)

Built the foundation and the complete **core learner journey** for the bare-React-Native app
(`apps/mobile`): a real auth gate, a typed API client with auth/refresh, persisted-session plumbing,
and live screens for Home, Catalog, Course-detail+enroll, and the Course player. Paused at a coherent,
fully-green milestone; the remaining feature slices (208–214) are specified in
`docs/MOBILE-DEV-PLAN.md`.

> **Isolation:** a concurrent overnight session was actively building the **backend** in the shared
> `/Users/fwinfotech/LMS` (it merged slice 112 mid-run). To avoid corrupting it, all mobile work was done
> in a separate git worktree (`/Users/fwinfotech/LMS-mobile-build`) on branch **`mobile-build`**, with a
> non-colliding **200-band** numbering. **The merge to `main` is deferred — see "Handoff".**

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

**Before:** a design-accurate shell rendering hardcoded `COURSES`/`LESSONS`; offline providers fed
`() => null` for the token; a non-persistent, never-mounted login. **After:** a real sign-in gate;
tenant/learner derived from the token; a typed client that auto-refreshes on 401; live Home, Catalog,
Course-detail (enroll), and Course player (curriculum + progress with offline completions reflected
immediately).

## Verification

- **Whole-repo suites green in the worktree** (after `pnpm turbo run build` + `pnpm --filter
  @repo/database db:generate` — see note): **`pnpm test` (unit) = 2143 passed**, 19 skipped, **0 failed**;
  **invariants = 337 passed**, 307 skipped, **0 failed**. The skips are **DB-gated** tests
  (`skipIf(!hasTestDb)`) — `TEST_DATABASE_URL` was intentionally not set here, as the DB suites are the
  backend session's responsibility and would contend with it on `lumen_test`. Mobile changes are
  frontend-only and cannot affect them.
- **`typecheck` + `lint` + `build` green** for `@repo/mobile` + `@repo/api-client` (+ deps).
- Mobile test count grew **42 → 98 unit**; **api-client 0 → 15**; **~19 new safety-invariant assertions**
  across 7 new `*.invariant.test.ts` files.
- Every slice passed its gate before commit, each on its own `200-*` branch, merged `--no-ff` into
  `mobile-build`. Merges: 200 `99208bff` · 201 `edb27021` · 202 `59b33cb5` · 203 `eefd4c10` · 204
  `e99b591f` · 205 `214cd329` · 206 `7a4f855c` · 207 `9518d5f1`.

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
- **Native at-rest persistence not bound.** AsyncStorage / keychain / RNFS aren't installed, so the token
  store + offline queue + downloads use in-memory defaults → **a session does not survive an app restart
  yet.** Ports + the SESSION-PERSIST/SIGNOUT-WIPE invariants are built; binding is a one-liner in
  `App.tsx` once the native deps are added.
- **Sign-out wipe not yet user-triggered.** `signOutSession` (fail-closed) is built and tested, but
  `AuthProvider.logout` currently only clears tokens; the full wipe wires in with the Profile screen (208+).
- **Backend gaps** (scoped around, flagged): `/me/enrollments` has no course title (Home resolves it per
  course); catalog query params absent from OpenAPI; **refresh-token contract unconfirmed** (login may set
  it as an httpOnly cookie); no notification-feed / per-course-certificate / checkout-create / push-token
  endpoints; paid enroll will hit the entitlement gate (mobile checkout deferred to web).
- **Demo creds prefilled** in Login (gate behind a build flag pre-launch).
- **No adversarial review** on the auth/security slices — worth a focused pass on `auth/*` + `api-client`.

## Handoff — merging to `main`

`mobile-build` is green and mergeable; it was **not** auto-merged because a concurrent session owns
`main`. When that session is idle:

```bash
cd /Users/fwinfotech/LMS && git checkout main && git pull
git merge --no-ff mobile-build
git worktree remove /Users/fwinfotech/LMS-mobile-build
```

Mobile files are disjoint from the backend slices; the only shared edits are additive (`.gitignore`,
`pnpm-lock.yaml`, `apps/mobile/package.json`), so the merge should be clean.

## Where to review first

1. **`packages/api-client/src/index.ts` + `apps/mobile/src/auth/*`** — the security-sensitive core. Start
   with the `*.invariant.test.ts`.
2. **`apps/mobile/App.tsx` + screens** — typecheck-only glue needing a device/QA pass.
3. **The committed `openapi.json`/`schema.ts` decision** — confirm you're happy tracking them.

## Remaining roadmap (specified in `docs/MOBILE-DEV-PLAN.md`)

208 certificates + programs · 209 profile/settings (+ full sign-out wipe) · 210 assessments ·
211 discussions/DMs/reviews · 212 conferencing bridge · 213 workspace live data ·
214 notifications/support/consent. Plus follow-ups above (native binding, RN video, Metro check,
server-side catalog search, refresh-token contract).
