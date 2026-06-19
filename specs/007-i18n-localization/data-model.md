# Data Model: Internationalization & Localization

**Feature ID:** `007-i18n-localization`

> **No new aggregate or table.** Localization is a cross-cutting, per-request/per-user capability. The
> user's `locale`/`timezone`/`region` live as columns on the existing profile owned by feature 010
> (referenced, not duplicated). Available languages are an in-process static registry.

## Value objects (in `@repo/shared-kernel`)

- **`Locale`** (`packages/shared-kernel/src/locale.ts`)
  - A BCP-47-ish language tag. Validation: `/^[a-z]{2}(-[A-Z]{2})?$/` (e.g. `en`, `en-IN`).
  - `value: string` (immutable, private constructor via `Locale.create`).
  - `language` getter → base language (`en-IN` → `en`).
  - Invalid input throws `ValidationFailedError` (→ 422 at the boundary).

- **`TimezoneId`** (`packages/shared-kernel/src/locale.ts`)
  - An IANA timezone id (e.g. `Asia/Kolkata`). Validation: constructs `Intl.DateTimeFormat(..,{timeZone})`,
    which throws `RangeError` for an invalid zone.
  - `value: string` (immutable, `TimezoneId.create`).
  - Invalid input throws `ValidationFailedError` (→ 422).

## Registry & constants (in `@repo/i18n`)

- **`AVAILABLE_LOCALES`** (`packages/i18n/src/locales.ts`): `readonly AvailableLocale[]` where
  `AvailableLocale = { readonly code: string; readonly name: string }`.
  - Launch set: `{ code: 'en', name: 'English' }`, `{ code: 'hi', name: 'हिन्दी' }`.
  - Structured for N regional languages (add an entry — 0 schema/screen changes, SC-006).
- **`DEFAULT_LOCALE = 'en'`**, **`DEFAULT_TIMEZONE = 'Asia/Kolkata'`** (inferred from code; the FR-007
  clarification), **`DEFAULT_CURRENCY = 'INR'`**.
- **`isSupportedLocale(code)`** → membership check against the registry.

## Translation catalogs (in `@repo/i18n`)

- **`catalogs`** (`packages/i18n/src/catalogs.ts`): `{ en: {...}, hi: {...} } as const`; English is the
  fallback source (FR-005). `MessageKey = keyof catalogs['en']` (compile-time key safety).

## Resolution & formatting (pure functions, in `@repo/i18n`)

- **`resolveLocale(signals)`** (`resolve.ts`): `signals = { explicit?, profile?, acceptLanguage? }` →
  effective language code. Precedence: explicit → profile → parsed Accept-Language q-list → `DEFAULT_LOCALE`.
  Matches on base language; skips unsupported candidates.
- **`formatCurrency(amount, {locale?, currency?})`**, **`formatNumber(value, locale?)`**,
  **`formatDateTime(instant, {timeZone, locale?})`** (`format.ts`): `Intl`/ECMA-402, region-mapped to
  `en-IN`/`hi-IN`, INR default; `formatDateTime` renders a UTC instant in the viewer's `timeZone`.

## Request-context field (apps/api)

- The boundary stores the resolved locale on the per-request context (`getRequestContext(req).locale`,
  see `common/correlation/correlation.ts` `locale?: string`); exposed to controllers via `CurrentLocale`.

## Invariants

- **INV-1 (store-UTC / render-local):** instants are stored in UTC and only rendered in the viewer's
  timezone; the value never changes, only its presentation (FR-006/FR-012, SC-003).
- **INV-2 (fallback-never-blank):** an unsupported/missing locale resolves to readable English — never a
  blank, raw code, or error (FR-005, SC-002).
- **INV-3 (display ≠ mutation):** formatters are pure; no write path; switching language/region cannot
  alter a stored deadline/amount/record (FR-012).

## Domain events

- None. This feature emits no events and owns no outbox subscriber.

## Prisma models / indexes / migrations

- **None added.** No new tables, indexes, or migrations. Profile `locale`/`timezone`/`region` columns are
  owned by feature 010. Org-level defaults (feature 006) plug in later with no schema change.
