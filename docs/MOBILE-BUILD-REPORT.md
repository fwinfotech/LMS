# Lumen Mobile — Autonomous Build Report (slices 200–206)

Built the foundation and the complete **core learner loop** for the bare-React-Native app
(`apps/mobile`): a real auth gate, a typed API client with auth/refresh, persisted sessions, and live
Home + Course-player screens. Paused at a coherent, fully-green milestone; the remaining feature slices
(207–214) are specified in `docs/MOBILE-DEV-PLAN.md`.

> **Isolation:** a concurrent overnight session was actively building the **backend** in the shared
> `/Users/fwinfotech/LMS` (it merged slice 112 mid-run and continued). To avoid corrupting it, all mobile
> work was done in a separate git worktree (`/Users/fwinfotech/LMS-mobile-build`) on branch
> **`mobile-build`**, using a non-colliding **200-band** numbering. **The merge to `main` is deferred —
> see "Handoff" below.**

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

**Before:** the app was a design-accurate shell rendering hardcoded `COURSES`/`LESSONS`, with the offline
providers fed `() => null` for the token and a non-persistent in-memory login that was never mounted.
**After:** it gates on a real sign-in, derives tenant/learner from the token, talks to the API through a
typed client that auto-refreshes on 401, and renders real enrollments, course curricula and progress —
with offline completions reflected immediately.

## Verification

- **Full repo suite green:** `pnpm test` (unit) = **1340 passed**; invariants = **265 passed** (8
  DB-gated tests skipped — no `TEST_DATABASE_URL` set, by design; mobile changes are frontend-only).
- **`typecheck` + `lint` + `build` green** for `@repo/mobile` + `@repo/api-client` (+ deps) via turbo.
- Mobile test count grew **42 → 93 unit**; **6 new safety-invariant files** (~18 assertions) added.
- Every slice passed its gate before commit, on its own `200-*` branch, merged `--no-ff` into
  `mobile-build`. Commits: 200 `08e9b7c1` · 201 `…` · 202 `59b33cb5` · 203 `eefd4c10` · 204 `e99b591f`
  · 205 `214cd329` · 206 `7a4f855c`.

## Notable engineering decisions

- **Committed `openapi.json` + generated `schema.ts`** for `@repo/api-client` (they were gitignored).
  Rationale: makes the typed client reproducible from a clean checkout **without booting the 36-ESM-pkg
  API** overnight. Refresh path documented in the package README.
- **Wrapper-fetch auth/refresh** (not openapi-fetch middleware) — version-stable and unit-testable;
  the single retry is structurally loop-proof.
- **Tenant from token, learner from token `sub`** — no extra `/me/profile` round-trip at startup, and the
  org id for authed requests is never the demo bootstrap constant (the login-only org).
- **UI components kept in `apps/mobile`** (not promoted to `@repo/ui-native`) to avoid fighting a
  `tsup`+RN package build overnight; promotion is a follow-up.
- **Split planned slice 203 into 203 (testable api-integration) + 204 (auth-shell glue)** so the merge
  history separates proven logic from typecheck-only wiring.

## Honest caveats (follow-ups, not blockers)

- **Not runtime-verified.** The automated gate covers typecheck + lint + pure Vitest. **No
  iOS/Android/simulator run, no live-API E2E, no Metro bundle** was executed (toolchain/API not available
  unattended). The RN screens (`App.tsx`, Home, Course, Login) are typecheck-only — **review/QA them on a
  device first.** Specifically verify `@repo/api-client` (consumed as TS source) resolves under Metro.
- **Native at-rest persistence not bound.** `AsyncStorage` / `react-native-keychain` / `RNFS` aren't
  installed deps, so the token store + offline queue + downloads use the in-memory defaults → **a session
  does not survive an app restart yet.** The ports + the SESSION-PERSIST/SIGNOUT-WIPE invariants are
  built and tested; binding is a one-liner in `App.tsx` once the native deps are added.
- **Sign-out wipe not yet user-triggered.** `signOutSession` (fail-closed flush→wipe→clear) is built and
  tested, but `AuthProvider.logout` currently only clears tokens; the full content wipe wires in with the
  Profile screen (slice 209).
- **Backend gaps** (flagged, scoped around): `/me/enrollments` returns no course title (Home resolves it
  via per-course `GET /courses/:id`); no notification-feed / per-course-certificate / checkout-create /
  push-token endpoints; **refresh-token contract unconfirmed** (login may set it as an httpOnly cookie —
  if so, mobile silent-refresh needs a body token or a different mechanism).
- **Demo creds prefilled** in the Login screen (gate behind a build flag pre-launch).
- **No adversarial review** was run on these slices (auth touches security): worth a focused pass on
  `auth/*` + `api-client` before production — the token-leak / refresh-loop / tenant-isolation invariants
  cover the main risks but a skeptic pass is cheap insurance.

## Handoff — merging to `main`

`mobile-build` is green and mergeable. It was **not** auto-merged to `main` because a concurrent session
owns `main`. When that session is idle:

```bash
cd /Users/fwinfotech/LMS
git checkout main && git pull
git merge --no-ff mobile-build
git worktree remove /Users/fwinfotech/LMS-mobile-build
```

Mobile files are disjoint from the backend slices, so the merge should be clean (the only shared edits
are additive: `.gitignore`, `pnpm-lock.yaml`, `apps/mobile/package.json`).

## Where to review first

1. **`packages/api-client/src/index.ts` + `apps/mobile/src/auth/*`** — the security-sensitive core
   (token handling, refresh, tenant derivation, sign-out wipe). Start with the `*.invariant.test.ts`.
2. **`apps/mobile/App.tsx` + screens** — the typecheck-only glue that needs a device/QA pass.
3. **The committed `openapi.json`/`schema.ts` decision** — confirm you're happy tracking them.

## Remaining roadmap (specified in `docs/MOBILE-DEV-PLAN.md`)

207 catalog + enroll · 208 certificates + programs · 209 profile/settings (+ full sign-out wipe) ·
210 assessments · 211 discussions/DMs/reviews · 212 conferencing bridge · 213 workspace live data ·
214 notifications/support/consent. Plus the follow-ups above (native binding, RN video, Metro check).
