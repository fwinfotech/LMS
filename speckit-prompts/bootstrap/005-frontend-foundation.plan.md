# 005 — Frontend foundation · `/speckit.plan` (BOOTSTRAP / TECH setup)

> Foundation slice — TECH setup governed by the constitution. There is **no** `/speckit.specify` for
> this slice; paste the prompt below into `/speckit.plan`. Depends on **001** (API platform → OpenAPI
> doc + `@repo/api-client` generation + typed error model + `/v1` & min-supported-client) and **004**
> (design system → `@repo/design-tokens` + `@repo/ui-web`/`@repo/ui-native` + theme provider).
> Implements **UX**; satisfies Articles **XV** (i18n), **XVI** (a11y/design system), **XIX** (frontend).

---

```
Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

GOAL: scaffold the three frontend application shells — apps/web (owner/learner + instructor),
apps/admin (internal console), apps/mobile (bare React Native) — and the cross-cutting frontend
machinery every later UI feature (007, 030, 031, 032 and all feature UIs) inherits. Scaffold the
shells, plumbing, and conventions only; assembling real dashboards/screens belongs to the experience
features. No domain logic here.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); React 19 (web/admin) / React Native New
  Architecture (mobile). All Article-XVII flags inherited from the base tsconfig (000): noUnchecked-
  IndexedAccess, exactOptionalPropertyTypes, noImplicitOverride, useUnknownInCatchVariables,
  verbatimModuleSyntax; no `any`.
- Primary Dependencies: Vite 6 + React 19, React Router v7 (data router), TanStack Query v5,
  @repo/api-client (generated, 001), @repo/design-tokens + @repo/ui-web (004), react-i18next +
  @repo/i18n, light Zustand (only where genuinely needed). Mobile: bare React Native CLI, React
  Navigation v7, NativeWind, @repo/ui-native, Metro monorepo config, Fastlane.
- Storage: none owned here. Browser localStorage/sessionStorage only for theme + locale + token
  persistence conventions; mobile secure storage for the same. No database, no server state in a store.
- Testing: Vitest 4 + Testing Library (component/unit); Playwright + axe (web/admin e2e + a11y);
  Detox or Maestro skeleton (mobile e2e); contract checks that the shells compile against the current
  @repo/api-client. Smoke tests: app boots, route guard redirects, theme toggle, locale switch.
- Target Platform: web SPA (apps/web), admin SPA (apps/admin), React Native mobile (apps/mobile).
- Project Type: SpecKit "Web application (frontend + backend)" option, extended to the 4-app monorepo
  (apps/api, apps/web, apps/admin, apps/mobile) established by 000; this slice adds the three frontend
  apps + shared frontend packages. No backend module is added here.
- Performance Goals: web/admin initial route interactive in < 2.5s on a mid-tier laptop (dev build
  acceptable); route-level code-splitting so the shell bundle stays < 250KB gzip; TanStack Query
  default staleTime/gcTime conventions documented; mobile cold start < 4s on a mid-range device.
- Constraints: contract-first (XI) — consume @repo/api-client only, no hand-written request/response
  types; TanStack Query owns server state (XIX), never duplicated into a store; typed-error plumbing
  surfaces 403 (consent) / 409 (invalid transition) / 422 (validation) distinctly; design system only
  (XVI) — no forked styles, light/dark + prefers-reduced-motion; i18n at the boundary (XV) — store
  UTC / render local timezone, INR-aware number/currency formatting; honor /v1 + min-supported-client.
- Scale/Scope: three app shells + shared auth/query/i18n/theme/error plumbing; ~6–10 placeholder
  routes per web app proving guards, layouts, error/loading/empty states, and locale/theme switching.

Design notes:
- data-model.md: n/a (no persistence). Instead document the FRONTEND CONVENTIONS: the auth/session
  shape consumed from 001/008 (access + refresh tokens, current-user/role/tenant context), the
  TanStack Query key conventions (feature-scoped key factories), the typed-error → UI mapping table
  (403/409/422 + network/timeout → toast/inline/redirect), and the route-guard contract (public vs
  authenticated vs role-scoped). These are conventions other features reuse, not database models.
- contracts/: n/a (this slice ships no API routes). It CONSUMES the OpenAPI 3.1 contract from 001 via
  @repo/api-client; add a CI check that the shells type-check against the generated client and fail if
  the client drifts. Document the min-supported-client header the apps send.
- application: n/a (no NestJS use cases). The web "application" layer here is the shared frontend
  packages — see frontend below.
- infrastructure: shared frontend tooling — a @repo/query-client package (configured QueryClient,
  default retry/staleTime, a generated-client-backed fetcher wired with the auth/refresh interceptor),
  a @repo/auth-web package (auth-agnostic fetch wrapper performing access-token attach + transparent
  refresh-on-401 with single-flight de-dup + logout-on-refresh-failure, plus route-guard components),
  and a @repo/i18n package (react-i18next config, English + Hindi catalogs, namespaces, locale
  detection, timezone + INR formatters). All wired to @repo/design-tokens / ui-* from 004.
- presentation: n/a (no controllers). The presentation surface is the three app shells: app root,
  providers stack (QueryClientProvider → ThemeProvider → I18nProvider → Router/Navigation → Auth
  guard), an app layout/shell (nav placeholder, top bar with org chip + theme toggle + locale switch),
  and shared error-boundary / suspense-fallback / 404 / unauthorized screens. Real dashboards are
  deferred to 030/031/032.
- frontend:
  - apps/web (React 19 + Vite): React Router v7 data router with public + authenticated + role-scoped
    route groups; TanStack Query provider over @repo/api-client; auth/refresh interceptor + route
    guards from @repo/auth-web; typed-error plumbing (403/409/422 → consistent UI); theme toggle
    (light/dark, persisted, prefers-reduced-motion honored); locale switch (en/hi) via react-i18next;
    placeholder learner & instructor routes proving the shell, layouts, and loading/error/empty states.
  - apps/admin (React 19 + Vite): same plumbing as web; role-gated admin route group; admin shell with
    nav placeholder; placeholder overview route. Shares the auth/query/i18n/theme packages with web.
  - apps/mobile (bare RN CLI, New Architecture): React Navigation v7; Metro monorepo config +
    node-linker=hoisted; NativeWind + @repo/ui-native + @repo/design-tokens; TanStack Query +
    @repo/api-client; auth-agnostic fetch/refresh + secure token storage; i18n; theme; placeholder
    stack with a guarded screen; Fastlane skeleton (no EAS/Expo). Offline machinery itself is 032 —
    here only leave the seams (query persistence/​idempotent-replay hooks documented, not built).
  - Each app reads design tokens, never forks styles; light/dark + reduced-motion are acceptance
    criteria; all UI strings go through i18n from day one (no hard-coded copy).
- observability: wire the frontend error boundary + Sentry browser/RN SDK init (errors only, no PII);
  attach the correlation-id header from 001 on outbound requests so client + server traces correlate;
  log route + query errors structurally in dev. Document the minimal client-side signals.
- quickstart.md: pnpm install at the root, generate @repo/api-client from the 001 OpenAPI doc, then
  `pnpm --filter @repo/web dev` / `--filter @repo/admin dev` and the RN run command; demonstrate:
  boot each app, hit a public route, get redirected by the auth guard, toggle theme, switch en↔hi,
  observe a typed 403/409/422 surfaced correctly with a mocked response.

Tests this feature ships (Art. XX): shell-boot smoke tests (each app mounts the provider stack);
route-guard tests (public allowed, authenticated redirected when unauthenticated, role-scoped denied);
auth-refresh tests (401 → single-flight refresh → retry; refresh-failure → logout; no token in logs);
typed-error mapping tests (403/409/422/network each render the right UI); i18n tests (en/hi switch,
missing-key fallback, timezone + INR formatting); theme tests (light/dark persist, reduced-motion
disables animation per Art. XVI); contract test (shells type-check against current @repo/api-client);
Playwright + axe a11y smoke on the web/admin shells; Detox/Maestro mobile boot smoke. No Article-II
domain safety invariants are owned by this foundation slice (no domain logic), but a11y (XVI) and the
contract-client (XI) checks run in the gate.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per
references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI),
clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate
the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance
check at both gates.
```
