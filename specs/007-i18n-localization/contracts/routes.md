# API Contracts: Internationalization & Localization

**Feature ID:** `007-i18n-localization`
**Base:** all routes under `/v1` (Art. X). OpenAPI 3.1; `@repo/api-client` regenerated (Art. XI).

> This feature adds **one read-only listing route** plus a **cross-cutting boundary behavior** (locale
> resolution) that applies to every request. No state-changing route → no 403/409 here; 422 only for an
> invalid requested locale value (VO validation).

## Boundary behavior (applies to every `/v1` request)

`localeContextMiddleware` (wired in `apps/api/src/main.ts`) resolves the effective locale at the boundary:

- **Request signals (precedence):** `X-Locale` header → `Accept-Language` header → platform default `en`.
- **Effect:** stores the resolved code on the request context (consumable via the `CurrentLocale` param
  decorator); echoes **`Content-Language: <code>`** on the response.
- **Errors:** an explicitly requested but malformed locale value validated against the `Locale` VO →
  **422 `validation_failed`** (machine-readable code + correlation ID). Unsupported-but-well-formed values
  silently fall back to English (never an error).

## `GET /v1/locales`

Publishes the platform's available languages so every surface offers a consistent set (FR-009).

- **Auth:** public; rate-limited by the platform layer.
- **Idempotency:** GET — safe/idempotent; no `Idempotency-Key`. Cacheable (rarely changes).
- **Request:** none (no path/query params at launch).
- **Response 200:**
  ```json
  [
    { "code": "en", "name": "English" },
    { "code": "hi", "name": "हिन्दी" }
  ]
  ```
  - `code` — language code; `name` — human-readable display name (FR-009).
  - `Content-Language` echoes the request's resolved locale (boundary behavior above).
- **Errors:** none specific to this route (no inputs to reject).

## Typed error summary

| Status | Code | When |
|---|---|---|
| 422 | `validation_failed` | an explicitly requested locale value is malformed (Locale/TimezoneId VO) |
| — | — | no 403 (no consent/authz gate) and no 409 (no state transition) in this feature |

## Notes

- Available-locales is served from the in-process `AVAILABLE_LOCALES` registry (`@repo/i18n`); a Redis
  cache + pagination envelope are documented follow-ups (the set is tiny and rarely changes).
- Frontend consumers fetch this listing via TanStack Query over `@repo/api-client` (Art. XIX).
