# Implementation Plan: Frontend foundation

**Feature ID:** `005-frontend-foundation`
**Inputs:** `speckit-prompts/bootstrap/005-frontend-foundation.plan.md` · spec: **n/a**
**Status:** Implemented (backfilled doc — documents what exists)

> **BOOTSTRAP / TECH setup.** This is a foundation slice governed by the constitution; there is **no
> `/speckit.specify` and no `spec.md`** for it. The "what & why" is the input plan prompt. Implement per
> `.specify/memory/constitution.md`; the Constitution Check was run before Phase 0 and re-checked after
> Phase 1 design.

## Goal

Scaffold the three frontend application shells — `apps/web` (owner/learner + instructor), `apps/admin`
(internal console), `apps/mobile` (bare React Native) — plus the cross-cutting frontend machinery every
later UI feature (030/031/032 and all feature UIs) inherits: provider stack, auth-agnostic API
transport with refresh + typed-error surfacing, TanStack Query server-state ownership, i18n (en/hi),
and design-system theming. Shells, plumbing, and conventions only — assembling real
dashboards/screens belongs to the experience features. No domain logic here.

## Technical Context (all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 (web/admin) / React Native
  New Architecture (mobile). Article-XVII flags inherited from the base tsconfig (000). The `apps/**`
  deviation recorded in 001 (`verbatimModuleSyntax` + `exactOptionalPropertyTypes` relaxed for
  framework DI metadata) applies to the app packages here too.
- **Primary Dependencies:** Vite 6 + React 19, `react-router-dom` v7, TanStack Query v5,
  `@repo/design-tokens` + `@repo/ui-web` (004), `@repo/i18n` + react-i18next/i18next (007 catalogs).
  Mobile: bare React Native CLI (New Architecture), React Navigation v7 (native-stack),
  `@repo/ui-native` + `@repo/design-tokens`, Metro monorepo config, TanStack Query v5.
- **Storage:** none owned. Browser `localStorage` for refresh-token + org + email + theme/locale
  persistence conventions; access token held **in memory** only. Mobile mirrors the same (secure
  storage device-side, deferred). No database, no server state in a store.
- **Testing:** Vitest 4 + Testing Library (component/unit). Shipped here: transport unit tests
  (`api.test.ts`), auth/claims-decode tests (`auth.test.ts`), i18n format/resolve tests (in
  `@repo/i18n`), mobile offline-sync seam tests. Playwright + axe e2e and Detox/Maestro mobile boot
  smoke are documented as follow-ups (not yet wired).
- **Target Platform:** web SPA (`apps/web`), admin SPA (`apps/admin`), React Native mobile
  (`apps/mobile`).
- **Project Type:** SpecKit "Web application (frontend + backend)", extended to the 4-app monorepo
  from 000 (`apps/api`, `apps/web`, `apps/admin`, `apps/mobile`). This slice adds the three frontend
  apps; no backend module is added.
- **Performance Goals:** web/admin initial route interactive < 2.5s on a mid-tier laptop (dev build
  acceptable); route-level code-splitting keeps the shell bundle small; TanStack Query default
  stale/gc conventions documented; mobile cold start < 4s on a mid-range device.
- **Constraints:** contract-first (XI) — consume the API only through the shared typed transport /
  `@repo/api-client` envelope, no hand-rolled response types per call site; TanStack Query owns server
  state (XIX), never duplicated into a store; typed-error plumbing surfaces 403 (consent) / 409
  (invalid transition) / 422 (validation) distinctly; design system only (XVI) — no forked styles,
  light/dark + prefers-reduced-motion; i18n at the boundary (XV) — UTC-store / local-render,
  INR-aware formatting; honor `/v1` + min-supported-client.
- **Scale/Scope:** three app shells + shared auth/query/i18n/theme plumbing; placeholder routes per
  web app proving guards, layouts, error/loading/empty states, and locale/theme switching.

## Constitution Check

- [x] Gate 1 (pre-research): no violations; foundation owns no domain logic, no Art-II safety
  invariants. a11y (XVI) and contract-client (XI) checks belong in the gate.
- [x] Gate 2 (post-design): re-checked. Deviations recorded in Complexity Tracking.

## Design notes

- **data-model.md:** n/a (no persistence). Frontend **conventions** instead (see `research.md`): the
  auth/session shape consumed from 001/008 (in-memory access token + localStorage refresh; role /
  accountId / tenantId decoded from the JWT **for display only**, never trusted for authz), the
  TanStack Query key conventions, the typed-error → UI mapping (403/409/422 + network/timeout), and
  the route-guard contract (public vs authenticated vs role-scoped).
- **contracts/:** n/a (this slice ships no API routes). It **consumes** the 001 OpenAPI 3.1 contract
  via the shared transport envelope (`{ data }` / `{ error: { code, message } }`); `contracts/` holds a
  note that the apps type-check against the generated client and send `/v1` + the min-supported-client
  header. (inferred) `@repo/api-client` is not yet a direct dependency of the apps — transport is a
  hand-wired typed `fetch` honoring the same envelope; binding the generated client is a documented
  follow-up as the contract grows.
- **application:** n/a (no NestJS use cases). The "application" layer here is the shared frontend
  plumbing.
- **infrastructure:** shared frontend tooling. **Plan named** standalone `@repo/query-client`,
  `@repo/auth-web`, `@repo/i18n` packages; **as built** only `@repo/i18n` was extracted as a package
  (007). The configured QueryClient, the auth-agnostic fetch wrapper (access-token attach +
  refresh-on-401 with single-flight retry + logout-on-failure), and the route-guard live **per app**
  under `apps/{web,admin}/src/lib` and `src/components` (shared by copy, not yet a package). See
  Complexity Tracking.
- **presentation:** the three app shells — app root, provider stack (QueryClientProvider →
  ThemeProvider → I18n → Router/Navigation → Auth guard), an app layout/shell (nav placeholder, top
  bar with org chip + theme toggle + locale switch), and shared error / suspense / 404 / unauthorized
  screens. Real dashboards deferred to 030/031/032.
- **frontend:**
  - `apps/web` (React 19 + Vite): `react-router-dom` v7 with public + authenticated + role-scoped
    route groups (`router.tsx`); TanStack Query provider (`lib/query-client.ts`); auth/refresh bridge
    + typed transport (`lib/auth.tsx`, `lib/api.ts`); typed-error plumbing (`ApiError` carrying
    status + code); route guard (`components/guard.tsx`); i18n (`lib/i18n.ts`); placeholder
    learner/instructor routes proving the shell.
  - `apps/admin` (React 19 + Vite): same plumbing (its own copy under `src/lib`), role-gated admin
    route group, admin shell, placeholder overview/organizations route.
  - `apps/mobile` (bare RN CLI, New Architecture): React Navigation v7 (`navigation.tsx`); Metro
    monorepo config (`metro.config.js`) + hoisted node-linker; `@repo/ui-native` +
    `@repo/design-tokens`; TanStack Query + transport (`src/lib`); placeholder stack with a guarded
    screen; offline seams documented (built out in 032). NativeWind, Fastlane, secure token storage,
    and native init/Metro run were **deferred to a dev machine / 032** (typecheck + lint only here).
  - Each app reads design tokens, never forks styles; light/dark + reduced-motion are acceptance
    criteria; UI strings go through i18n.
- **observability:** error-boundary + correlation-id-on-outbound seams documented; live Sentry
  browser/RN init is a documented follow-up (shared with 001 OpenTelemetry/Sentry wiring).
- **quickstart.md:** `pnpm install` at root, then `pnpm --filter @repo/web dev` /
  `--filter @repo/admin dev`; mobile typecheck/lint here, native run on a dev machine. Demonstrates:
  boot, public route, auth-guard redirect, theme toggle, en↔hi switch, typed 403/409/422.

## Tests this feature ships (Art. XX)

Transport unit tests (token attach, 401→refresh→retry, typed-error surfacing); auth claims-decode
tests; i18n format/resolve tests (`@repo/i18n`); mobile offline-sync seam tests. **No Art-II domain
safety invariants** are owned by this foundation slice (no domain logic). Playwright + axe a11y smoke
and Detox/Maestro mobile boot smoke are documented follow-ups.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Shared `@repo/query-client` + `@repo/auth-web` packages were **not** extracted; query/auth/transport live per-app in `src/lib` (only `@repo/i18n` is a package). | Two apps (web/admin) with near-identical, small plumbing; per-app copies kept the foundation slice lean and avoided premature package boundaries before 030/031 proved the shape. | Extracting packages up front adds workspace wiring and a stable public API to maintain before the consumers exist; revisit if a third web consumer appears. |
| `@repo/api-client` not yet a direct app dependency; transport is a hand-wired typed `fetch` honoring the 001 `{data}`/`{error}` envelope. | The OpenAPI surface was thin at 005; the envelope + `ApiError(status, code)` gives contract-faithful typing now, with the generated client bound as the contract grows. | Forcing generated-client binding against a near-empty contract added churn with little type payoff at this stage. |
| Mobile NativeWind, Fastlane, secure token storage, and native init/Metro run deferred (typecheck + lint only at 005). | These need a configured dev machine (Xcode/Android SDK) and land with the mobile experience; the scaffold + Metro monorepo config + nav are sufficient seams. | Wiring native toolchain in a headless build slice was not runnable; deferred to 032 + the 033 native baseline. |
| Concrete auth bridge + login screens landed in **030**, not 007 as an early code comment guessed. | The transport seam (`AuthBridge`) was shipped at 005; the concrete login UX naturally belonged to the web-experience slice. | n/a — code comment is stale, behavior is correct. (inferred) |
