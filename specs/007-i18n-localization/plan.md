# Implementation Plan: Internationalization & Localization

**Feature ID:** `007-i18n-localization`
**Inputs:** `speckit-prompts/007-i18n-localization/plan.md` · spec: `specs/007-i18n-localization/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

This feature realizes I18N (Article XV) as a shared, cross-cutting localization capability: locale
resolution at the boundary, store-UTC/render-local timezone policy, shared message catalogs, and a
shared currency/number formatter (INR default) consumed by every app.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 (apps/web, apps/admin) +
  React Native New Arch (apps/mobile) for UI consumers.
- **Primary Dependencies:** NestJS 11 + `@nestjs/swagger` (the available-locales route); `@repo/shared-kernel`
  (timezone-aware temporal VO base + `Result` + `ValidationFailedError`); shared `@repo/i18n` package
  wrapping `react-i18next`/`i18next` (web/mobile) with the message catalogs; `Intl` (ECMA-402) for
  currency/number/date formatting (INR default); TanStack Query v5 over `@repo/api-client`; React Router v7 /
  React Navigation v7 in consumers.
- **Storage:** PostgreSQL — **no new aggregate tables** for launch. The user's `locale`, `timezone`, and
  `region` are columns on the existing profile/preferences owned by 010 (referenced, not duplicated).
  Available-locales is a small static/config-backed registry (`AVAILABLE_LOCALES` in `@repo/i18n`), not a
  hot table; no raw SQL.
- **Testing:** Vitest — unit (locale-resolution precedence in `resolve.test.ts`, fallback-to-English,
  Locale/TimezoneId VO validation in `locale.test.ts`, INR/number/timezone formatting in `format.test.ts`);
  integration (available-locales route + boundary middleware); contract (OpenAPI output + generated-client
  compatibility for the listing).
- **Target Platform:** api (boundary locale resolution + listing) + web SPA + admin SPA + RN mobile
  (catalog consumption, switcher, formatters).
- **Project Type:** SpecKit "Web application" (frontend + backend) — extended to the 4-app monorepo
  (apps/api + apps/web + apps/admin + apps/mobile) with the shared `@repo/i18n` package; no worker/queue
  surface.
- **Performance Goals:** locale resolution adds < 2 ms p95 per request; switching language re-renders the
  next screen in < 200 ms p95 client-side; available-locales listing p95 < 50 ms (cacheable, rarely changes).
- **Constraints:** tenant isolation (IV) — preference resolution carries no cross-tenant path; locale
  resolved at the boundary then passed explicitly inward (XV/III); UTC stored / local rendered everywhere
  (XV); INR + Indian number conventions default (XV); `/v1` + min-supported-client (X); strict TS, no `any`
  (XVII); contract-first listing (XI). No personal-data write introduced here beyond what 010 consent-gates.
- **Scale/Scope:** 2 launch languages (English, Hindi), structured for N regional languages; all timezones;
  applies platform-wide to every authenticated and public surface.

## Constitution Check

- [x] **Gate 1 (pre-research):** Article XV is the primary mandate (locale resolved at the boundary, UTC
  stored / local rendered, INR-default currency/number formatting). Art. XI: the available-locales listing is
  an OpenAPI-3.1 route regenerated into `@repo/api-client`. Art. XVII: strict TS, no `any`, on `@repo/i18n`
  and all consumers. Art. XIX: TanStack Query owns the available-locales server state; locale/timezone
  preference held in light Context. Art. XVI: switcher/locale UI consume `@repo/design-tokens` + `@repo/ui-*`,
  WCAG 2.1 AA, honor `prefers-reduced-motion`. Art. IV: no new tenant-scoped persistence (resolution is
  per-request/per-user). Art. X: `/v1`, correlation on the listing. **No anticipated deviations.**
- [x] **Gate 2 (post-design):** `GET /v1/locales` is in OpenAPI and `@repo/api-client` regenerated (XI);
  `@repo/i18n`, the VOs, and consumers compile strict with no `any` (XVII); locale resolved at the boundary
  and passed explicitly inward, UTC-stored/local-rendered, INR default (XV); switcher/formatters consume the
  design system (XVI); no cross-tenant path and no un-consented PII write (IV/VI). **No deviation recorded.**

## Design notes

- **data-model.md:** no new aggregate. Define `Locale` and `TimezoneId` as VOs in `@repo/shared-kernel`
  (validated BCP-47-ish language tags + IANA zone ids); document the resolution precedence (explicit request
  signal → user profile preference (010) → device/connection Accept-Language → platform default English /
  timezone `Asia/Kolkata`). Reference the existing profile `locale`/`timezone`/`region` columns rather than
  adding tables; note that org-level defaults (006) plug in later without schema change.
- **contracts/:** `GET /v1/locales` (available languages with codes + display names, cacheable) in OpenAPI
  3.1; document the request locale signal (`X-Locale` then `Accept-Language`) and the response `Content-Language`
  echo; regenerate `@repo/api-client`. No state-changing route, so no 403/409 mapping; **422 only for an
  invalid requested locale value** (VO validation).
- **application:** a pure `resolveLocale(signals)` use case (takes boundary signals + profile preference,
  returns the effective locale with documented fallbacks) and a `ListAvailableLocales` query (returns the
  static registry). Precedence rules live here; no transport/SQL inside.
- **infrastructure:** the `AVAILABLE_LOCALES` registry backed by config (the catalog manifest); a
  `localeContextMiddleware` at the API boundary populating the request locale context for inner layers
  (`Content-Language` echoed on the response). Optional Redis cache for the listing is a documented follow-up
  (cache is not source of truth, VIII) — the registry is in-process today.
- **presentation:** a thin `LocalesController` for `GET /v1/locales`; a boundary middleware that resolves the
  request locale and attaches it to the request context (never inferred from the DB); a `CurrentLocale` param
  decorator for inner controllers.
- **frontend:** shared `@repo/i18n` exposing the `react-i18next` provider + catalogs (en, hi) and `Intl`-based
  `formatCurrency` (INR default) / `formatNumber` / `formatDateTime` helpers keyed to the resolved timezone;
  a language switcher and timezone/region display wired into the app shells of apps/web and apps/admin via
  `@repo/design-tokens` + `@repo/ui-web`; available-locales fetched via TanStack Query over `@repo/api-client`;
  preference held in Context and persisted to the 010 profile; honor `prefers-reduced-motion`, WCAG 2.1 AA.
- **observability:** span/log fields for the resolved locale on each request (correlation-id linked, never
  PII); a counter for translation-fallback hits and for unknown/invalid requested locales (follow-up).
- **quickstart.md:** run apps/api + apps/web, toggle English↔Hindi, set a non-IST timezone and confirm a
  seeded deadline renders correctly, and confirm an amount renders as INR with Indian digit grouping.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Available-locales served from an in-process static registry rather than a DB table | The set changes rarely and is platform-wide; a config registry meets SC-006 (add a language with 0 schema/screen changes) | A DB table adds a hot read + migration with no benefit at 2 launch languages; the registry is structured for N |
| Redis cache for the listing deferred | The registry is already in-process and the route is trivially cacheable client-side via TanStack Query | Adding Redis now would be premature; documented as a follow-up if the registry ever becomes DB-backed |
