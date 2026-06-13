# Frontend Stack (reference)

Every `/speckit.plan` says "frontend per `references/frontend-stack.md`." This is that contract.
Governed by Articles XVI (a11y/design-system), XVII (strict TS), XIX (frontend), XI (contract-first).

## Apps
- **`apps/web`** (owner/learner + instructor) and **`apps/admin`** (internal) — **React 19 + Vite**
  SPAs. TypeScript 5.9 strict, no `any`.
- **`apps/mobile`** — **bare React Native CLI** (New Architecture). Metro monorepo config +
  `node-linker=hoisted`. Ship via **Fastlane** (no EAS/Expo).

## Routing & state
- Web: **React Router v7** (data router). Mobile: **React Navigation v7**.
- Server state: **TanStack Query v5** wrapping the generated client — owns caching, retries,
  invalidation. **No bespoke fetch layer; server state is never duplicated into a client store.**
- Client state: minimal — React Context or light **Zustand** only where genuinely needed.

## API access (contract-first — Art. XI & XIX)
- Consume **`@repo/api-client`** only (generated from OpenAPI). **Never hand-write request/response
  types.**
- TanStack Query hooks wrap the generated client. Typed errors surface explicitly: **403** (missing
  consent), **409** (invalid state transition), **422** (validation) — each handled in the UI.
- Honor `/v1` + the min-supported-client check (mobile release lag).

## Design system & a11y (Art. XVI)
- Consume **`@repo/design-tokens`** + **`@repo/ui-web`** (web/admin) / **`@repo/ui-native`** (mobile).
  Do not fork styles. See `references/design-system.md`.
- Light/dark theme; honor `prefers-reduced-motion`; WCAG 2.1 AA / GIGW.

## i18n (Art. XV)
- `react-i18next` + shared `@repo/i18n` catalogs (English + Hindi to start). Store UTC / render in the
  user's timezone; locale-aware currency/number formatting (INR default).

## Mobile specifics
- FCM/APNs push; offline content download + offline progress capture with sync-on-reconnect and
  idempotent replay (Idempotency-Key) — see feature 032.

## Testing (Art. XX)
- Web: Vitest + Testing Library; **Playwright + axe** e2e. Mobile: **Detox/Maestro** e2e. Contract
  tests against `@repo/api-client`.
