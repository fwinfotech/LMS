# Research: Internationalization & Localization

**Feature ID:** `007-i18n-localization`

Brief record of the key decisions taken while realizing Article XV as a shared, cross-cutting capability.

## Decisions

- **Locale resolved at the boundary, passed explicitly inward (Art. XV/III).**
  `localeContextMiddleware` computes the effective locale once per request (`X-Locale` → `Accept-Language`
  → `en`) and stores it on the request context; inner layers read it via `CurrentLocale` rather than
  re-inferring it. *Alternative rejected:* resolving locale ad-hoc in each controller (duplicated, drifts,
  no single source of truth).

- **Store-UTC / render-local (Art. XV).** All instants are stored in UTC; `formatDateTime` renders them in
  the viewer's `timeZone` via `Intl`. *Alternative rejected:* storing local wall-clock times (off-by-one /
  DST bugs, breaks SC-003 and the "same instant for two timezones" acceptance).

- **`Intl` / ECMA-402 for currency, number, and date formatting; INR default (Art. XV).** Native platform
  formatting gives Indian digit grouping (`12,34,567`) and `₹` for free, region-mapped to `en-IN`/`hi-IN`.
  *Alternative rejected:* a hand-rolled grouping/decimal formatter (error-prone, no locale coverage).

- **Available languages as an in-process static registry, not a DB table.** `AVAILABLE_LOCALES` lives in
  `@repo/i18n`; adding a language is one array entry with 0 schema/screen changes (SC-006). *Alternative
  rejected:* a DB-backed registry (a hot read + migration with no benefit at 2 launch languages). Redis
  caching + a paginated envelope are documented follow-ups if it ever becomes DB-backed.

- **No new persistence; reference 010's profile columns.** The user's `locale`/`timezone`/`region` are
  columns on the existing profile (feature 010); this feature references them rather than duplicating
  server state (Art. IV/XIX). Org-level defaults (feature 006) plug in later without schema change.

- **Fallback to English, never blank (FR-005).** `resolveLocale` falls back to `DEFAULT_LOCALE` for
  unsupported/missing signals; `react-i18next` is configured `fallbackLng: 'en'`. *Alternative rejected:*
  showing the raw key or a placeholder code (fails SC-002).

- **Shared `@repo/i18n` consumed by every surface (FR-010).** One catalog + one set of formatters used by
  apps/web, apps/admin, and apps/mobile (and the API for the listing) keeps language/timezone/region
  consistent. *Alternative rejected:* per-app catalogs (drift, inconsistent choices).

- **Value objects in `@repo/shared-kernel`.** `Locale` and `TimezoneId` validate language tags and IANA
  zones once, throwing `ValidationFailedError` (→ 422), so bad values are rejected at the edge.

## Open questions (tracked, non-blocking)

- FR-002: which regional languages, and in what order, after Hindi?
- FR-007: platform default timezone — implemented as `Asia/Kolkata`; org-configured default deferred to 006.
- FR-013: any right-to-left language in an early release? None at launch; `@repo/i18n` structured to add one.
