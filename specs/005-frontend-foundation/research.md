# Research: Frontend foundation (005)

Bootstrap / TECH slice — key setup decisions and rationale. No persistence; the "data model" here is a
set of **frontend conventions** other UI features reuse.

## Decisions

- **Three Vite/RN app shells, shared plumbing.** `apps/web` (learner + instructor), `apps/admin`
  (internal console), `apps/mobile` (bare RN New Architecture). Shells, providers, and conventions
  only — real dashboards/screens belong to 030/031/032. No domain logic.

- **TanStack Query owns server state (Art. XIX).** A configured `QueryClient` per app
  (`lib/query-client.ts`); server data is never duplicated into a store. Zustand was reserved for
  genuine client-only state and not introduced at the foundation level.

- **Auth-agnostic typed transport, not a per-call fetch.** `createApiFetch(baseUrl, AuthBridge)`
  attaches the bearer token, performs **401 → refresh → single retry**, calls `onUnauthorized` on
  refresh failure, and surfaces non-OK responses as `ApiError(status, code, message)` parsed from the
  001 `{ error: { code, message } }` envelope. This is the seam every feature hook builds on, and the
  reason 403 (consent) / 409 (transition) / 422 (validation) reach the UI distinctly via `code`.

- **Session shape (consumed from 001/008).** Access token held **in memory** (`useRef`), refresh token
  + org + email in `localStorage`. `role` / `accountId` / `tenantId` are decoded from the JWT **for
  display-only role-aware UI** (`decodeClaims`) and **never trusted for authorization** — the server
  enforces authz. This is a deliberate, documented convention.

- **i18n at the boundary (Art. XV).** `@repo/i18n` (extracted as a package, 007) provides en/hi
  catalogs, locale resolution precedence, and INR/timezone-aware Intl formatters; each app wires it in
  `lib/i18n.ts`. UI strings go through i18n from day one.

- **Design system only (Art. XVI).** Apps consume `@repo/design-tokens` + `@repo/ui-web` /
  `@repo/ui-native`; light/dark + `prefers-reduced-motion` are acceptance criteria; no forked styles.

- **Mobile = bare RN CLI + New Architecture** (not Expo). React Navigation v7, Metro monorepo config
  with hoisted node-linker so workspace packages resolve. (inferred) NativeWind, Fastlane, and secure
  token storage were deferred to a dev machine / 032; the native baseline (runnable iOS/Android
  projects) landed later in 033.

## Deviations from the input plan (grounded in the actual tree)

- **No standalone `@repo/query-client` / `@repo/auth-web` packages.** The plan named them; as built,
  query/auth/transport live **per app** under `apps/{web,admin}/src/lib` (+ `src/components/guard.tsx`)
  and were ported by copy into admin. Only `@repo/i18n` became a package. Rationale: keep the
  foundation lean before 030/031 proved the shape; extracting packages is a documented follow-up.

- **`@repo/api-client` not yet a direct dependency.** Transport is a hand-wired typed `fetch` honoring
  the contract envelope rather than the generated client; binding the generated client (and a
  fail-on-drift CI check) is a documented follow-up as the OpenAPI surface grows.

- **`react-router-dom` v7** is used (the plan's "React Router v7 data router" — same library family).

- **Concrete auth bridge + login screens shipped in 030**, not 007 as an early in-file comment guessed;
  the 005 slice ships the `AuthBridge` *seam* and the transport. (inferred from code + build-progress.)

## Open questions / follow-ups

- Extract shared web plumbing into packages when a third consumer appears.
- Bind generated `@repo/api-client` + add client-drift CI check.
- Playwright + axe (web/admin) and Detox/Maestro (mobile) smoke suites.
- Live Sentry init + correlation-id propagation (shared with 001 observability follow-up).
