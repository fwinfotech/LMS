# Tasks: Frontend foundation

**Feature ID:** `005-frontend-foundation` · plan: `specs/005-frontend-foundation/plan.md`

> Bootstrap / TECH setup — no domain, no schema, no API routes. Tasks reflect what was actually set up.
> One test task per testable code task (Art. XX). `[P]` = parallelizable (independent files). No Art-II
> safety invariants are owned here. Built in layer order: shared plumbing → web shell → admin shell →
> mobile scaffold → cross-cutting checks.

## Phase 1 — Setup (workspace + app scaffolds)
- [x] T001 [setup] Scaffold `apps/web` (React 19 + Vite 6, strict TS, `@repo/config-typescript`,
  `lint`/`typecheck`/`dev`/`build` scripts); workspace deps on `@repo/design-tokens`, `@repo/ui-web`,
  `@repo/i18n`.
- [x] T002 [setup] Scaffold `apps/admin` (same toolchain/deps as web).
- [x] T003 [setup] Scaffold `apps/mobile` (bare React Native CLI, New Architecture; React Navigation
  v7 + `@repo/ui-native` + `@repo/design-tokens` + TanStack Query deps).
- [x] T004 [setup] Mobile Metro monorepo config (`metro.config.js`) + hoisted node-linker so RN
  resolves workspace packages.

## Phase 2 — Shared frontend conventions (no persistence — replaces schema)
- [x] T010 [infra] Auth-agnostic API transport `apps/web/src/lib/api.ts`: `createApiFetch(baseUrl,
  AuthBridge)` — attaches `Authorization`/`Accept`, on 401 calls `refresh()` then retries once, surfaces
  failures as `ApiError(status, code, message)` from the `{ error: { code, message } }` envelope.
- [x] T011 [test] Transport unit test `apps/web/src/lib/api.test.ts` — token attach; 401→refresh→retry;
  refresh-failure → `onUnauthorized`; non-OK → typed `ApiError`.
- [x] T012 [infra] Configured QueryClient `apps/web/src/lib/query-client.ts` (TanStack Query owns
  server state; default retry/stale/gc conventions).
- [x] T013 [infra] i18n config `apps/web/src/lib/i18n.ts` over `@repo/i18n` (en/hi catalogs,
  detection, namespaces, INR/timezone formatters). [P]

## Phase 3 — Web shell (presentation)
- [x] T020 [presentation] `AuthProvider`/`useAuth` `apps/web/src/lib/auth.tsx` — in-memory access
  token + localStorage refresh/org/email; `AuthBridge` (getAccessToken / refresh-on-401 / logout);
  `decodeClaims` (role/sub/tenant for display-only role-aware UI, never trusted for authz).
- [x] T021 [test] Auth test `apps/web/src/lib/auth.test.ts` — `decodeClaims` parses/falls back safely.
- [x] T022 [presentation] App root + provider stack `apps/web/src/app.tsx`,`main.tsx`
  (QueryClientProvider → ThemeProvider → I18n → Router → Auth) and router `router.tsx` with public /
  authenticated / role-scoped route groups.
- [x] T023 [presentation] Route guard `apps/web/src/components/guard.tsx` (public allowed;
  unauthenticated → redirect; role-scoped → denied) + nav/icons placeholders (`components/nav.tsx`,
  `components/icons.tsx`).
- [x] T024 [presentation] Placeholder routes proving the shell, layouts and loading/error/empty states
  (`features/*.tsx`); theme toggle (light/dark persisted, reduced-motion honored) + locale switch
  (en/hi).
- [x] T025 [infra] Typed API hooks `apps/web/src/lib/api-hooks.ts` (TanStack Query over the transport).

## Phase 4 — Admin shell (presentation)
- [x] T030 [presentation] Admin port of the web plumbing under `apps/admin/src/lib` (`api.ts`,
  `auth.tsx`, `query-client.ts`, `i18n.ts`, `api-hooks.ts`) + role-gated admin route group, admin
  shell, placeholder overview/organizations route (`organizations.tsx`, `router.tsx`).
- [x] T031 [test] Admin transport + auth tests (`apps/admin/src/lib/api.test.ts`, `auth.test.ts`).

## Phase 5 — Mobile scaffold (presentation seams only)
- [x] T040 [presentation] Mobile app root `apps/mobile/App.tsx` + React Navigation v7 native-stack
  `src/navigation.tsx` with a guarded placeholder screen (`src/screens`).
- [x] T041 [infra] Mobile transport + QueryClient `apps/mobile/src/lib/{api.ts,query-client.ts}`.
- [x] T042 [infra] Offline seams documented (not built here) — `src/offline/*` placeholders for
  query-persistence / idempotent-replay; full offline core lands in 032.

## Phase 6 — Cross-cutting checks (gate)
- [x] T050 [check] Each app `typecheck` + `lint` + (web/admin) `build` green under `pnpm gate`.
- [x] T051 [check] Contract intent: apps consume the 001 `{data}`/`{error}` envelope and send `/v1`;
  binding `@repo/api-client` directly as the contract grows is a documented follow-up.

## Deferred / follow-ups (documented, not in 005)
- [ ] Extract shared `@repo/query-client` / `@repo/auth-web` packages if a third web consumer appears.
- [ ] Bind generated `@repo/api-client` as the OpenAPI surface grows; CI fail-on-client-drift check.
- [ ] Playwright + axe a11y smoke (web/admin); Detox/Maestro mobile boot smoke.
- [ ] Mobile NativeWind + Fastlane + secure token storage + native init/Metro run (32 / dev machine;
  native baseline landed in 033).
- [ ] Live Sentry browser/RN init + correlation-id propagation (shared with 001 follow-up).

## Safety invariants (Art. II)
- None owned by this slice (no domain logic). a11y (XVI) and contract-client (XI) checks run in the gate.
