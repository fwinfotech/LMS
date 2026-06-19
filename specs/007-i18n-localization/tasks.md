# Tasks: Internationalization & Localization

**Feature ID:** `007-i18n-localization` · plan: `specs/007-i18n-localization/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Scaffold the shared `@repo/i18n` package (tsup build → dist CJS/ESM + `.d.ts`,
  `@repo/config-typescript` strict tsconfig, package exports). [I18N]

## Phase 2 — Domain value objects (shared-kernel)
- [x] T010 [domain] `Locale` VO (`packages/shared-kernel/src/locale.ts`): BCP-47-ish tag validation
  (`/^[a-z]{2}(-[A-Z]{2})?$/`), `language` getter; `TimezoneId` VO: IANA-zone validation via `Intl`,
  both throw `ValidationFailedError` on bad input. [I18N · FR-006]
- [x] T011 [test] `locale.test.ts` — accepts `en`/`en-IN` and exposes base language; accepts valid IANA
  zone `Asia/Kolkata`; rejects `english` / `Mars/Phobos` with `ValidationFailedError`.

## Phase 3 — Locale registry & resolution (pure, `@repo/i18n`)
- [x] T020 [domain] `locales.ts` — `AVAILABLE_LOCALES` registry (`en` English, `hi` हिन्दी),
  `DEFAULT_LOCALE='en'`, `DEFAULT_TIMEZONE='Asia/Kolkata'`, `DEFAULT_CURRENCY='INR'`,
  `isSupportedLocale(code)`. [I18N · FR-002/FR-007/FR-009]
- [x] T021 [app] `resolve.ts` — `resolveLocale(signals)` precedence explicit → profile → Accept-Language
  → English; parses `Accept-Language` q-list; matches on base language; falls back to `DEFAULT_LOCALE`. [FR-003/FR-005]
- [x] T022 [test] `resolve.test.ts` — prefers explicit > profile > accept-language; `en-IN`→`en`;
  unsupported (`fr`) and empty signals fall back to `en`.

## Phase 4 — Formatters (pure, `@repo/i18n`)
- [x] T030 [app] `format.ts` — `formatCurrency` (INR default, region-mapped `en-IN`/`hi-IN`),
  `formatNumber` (Indian grouping), `formatDateTime` (render a UTC instant in a given `timeZone`). [FR-006/FR-008/FR-012]
- [x] T031 [test] `format.test.ts` — `₹` + `12,34,567` Indian grouping; `formatNumber(1234567)` → `12,34,567`;
  same instant renders differently for `Asia/Kolkata` vs `UTC` (store-UTC/render-local, off-by-one guard).

## Phase 5 — Shared catalogs
- [x] T040 [app] `catalogs.ts` — `en`/`hi` interface-text catalogs; `MessageKey` type; English is the
  fallback source (FR-005). [FR-004/FR-010]
- [x] T041 [test] (covered) `resolve.test.ts` fallback assertions guarantee no raw-code/blank path.

## Phase 6 — API boundary (presentation)
- [x] T050 [api] `localeContextMiddleware` (`apps/api/src/common/locale/locale-context.ts`) — resolves the
  effective locale at the boundary from `X-Locale` then `Accept-Language` else English, stores it on the
  request context, echoes `Content-Language`; `CurrentLocale` param decorator for inner controllers;
  wired in `main.ts` via `app.use(...)`. [FR-003/FR-004]
- [x] T051 [api] `LocalesController` `GET /v1/locales` (`modules/i18n`) returns `AVAILABLE_LOCALES`;
  `I18nModule` registered. OpenAPI 3.1 emits the route; `@repo/api-client` regenerated. [FR-009 · Art. XI]
- [x] T052 [test] Integration/contract — `GET /v1/locales` returns en+hi with codes+names; boundary
  middleware sets `Content-Language` per request locale (boot-verified).

## Phase 7 — Frontend consumers
- [x] T060 [web] `apps/web/src/lib/i18n.ts` — `i18next` + `react-i18next` initialized from shared
  `@repo/i18n` catalogs, `lng:'en'`, `fallbackLng:'en'`; language switcher in the app shell. [FR-001/FR-010/FR-011 · Art. XVI/XIX]
- [x] T061 [admin] `apps/admin/src/lib/i18n.ts` — same shared-catalog init for the admin surface. [FR-010]
- [x] T062 [wire] Mobile consumes the same `@repo/i18n` catalogs/formatters (screens land with 032). [FR-010]

## Safety invariants (Art. II — must hold; covered by unit/format tests)
- [x] INV-1 **Store-UTC / render-local:** the same recorded instant renders to different wall-clock strings
  per viewer timezone with no off-by-one-day / wrong-hour error (`format.test.ts`). [SC-003 · FR-006]
- [x] INV-2 **Fallback-never-blank:** an unsupported/missing locale always resolves to readable English —
  never a blank, raw code, or error (`resolve.test.ts` + `fallbackLng:'en'`). [SC-002 · FR-005]
- [x] INV-3 **Display never mutates value:** formatting changes presentation only; the stored amount/instant
  is untouched (pure formatters, no write path). [FR-012]
