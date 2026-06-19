# Quickstart: Internationalization & Localization

**Feature ID:** `007-i18n-localization`

Run and demo the localization slice end-to-end (language switch, timezone-correct rendering, INR formatting).

## Prerequisites

- Repo bootstrapped (000–005); local Postgres running (see `local-postgres-db-tests` memory).
- From the repo root: `pnpm install`.

## 1. Run the unit tests (fastest proof)

```bash
pnpm --filter @repo/i18n test            # resolve.test.ts + format.test.ts
pnpm --filter @repo/shared-kernel test   # locale.test.ts (Locale + TimezoneId VOs)
```

Expect: precedence (explicit > profile > Accept-Language > `en`), `en-IN`→`en`, unsupported→`en`;
`₹` + `12,34,567` Indian grouping; the same instant rendering differently for `Asia/Kolkata` vs `UTC`.

## 2. Boot the API and hit the listing

```bash
pnpm --filter @repo/api build && pnpm --filter @repo/api start   # tsc + node dist/main.js
```

```bash
# Available languages (FR-009)
curl -s http://localhost:3000/v1/locales
# -> [{"code":"en","name":"English"},{"code":"hi","name":"हिन्दी"}]

# Boundary locale resolution echoes Content-Language (FR-003)
curl -si http://localhost:3000/v1/locales -H 'X-Locale: hi'        | grep -i content-language   # hi
curl -si http://localhost:3000/v1/locales -H 'Accept-Language: hi' | grep -i content-language   # hi
curl -si http://localhost:3000/v1/locales                          | grep -i content-language   # en (default)
```

## 3. Toggle language in the web app

```bash
pnpm --filter @repo/web dev
```

- Use the language switcher in the app shell to switch English ↔ Hindi (≤ 2 steps, SC-001).
- All shared interface text (`appName`, `welcome`, `signIn`, `organizations`, …) updates to Hindi; a key
  with no Hindi translation falls back to English — never a blank or raw code (SC-002).

## 4. Confirm timezone + currency rendering

- Render a seeded UTC deadline with `formatDateTime(instant, { timeZone: 'Asia/Kolkata' })` and again with
  `{ timeZone: 'UTC' }` — the same instant shows the correct local date/time per zone, no off-by-one (SC-003).
- Render an amount with `formatCurrency(1234567.5)` → `₹12,34,567.50` (INR + Indian grouping, SC-004).

## 5. Add a language (SC-006 demo)

Append an entry to `AVAILABLE_LOCALES` in `packages/i18n/src/locales.ts` and a catalog in `catalogs.ts` —
no schema migration and no existing-screen edits are required for it to become selectable end-to-end.
