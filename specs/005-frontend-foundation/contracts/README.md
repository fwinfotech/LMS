# Contracts — Frontend foundation (005)

**This slice ships no API routes.** It *consumes* the OpenAPI 3.1 contract owned by 001.

- Apps talk to the API through the shared typed transport (`apps/web/src/lib/api.ts`), which honors the
  001 response envelope: success `{ data: ... }`, error `{ error: { code, message } }`. Non-OK
  responses become `ApiError(status, code, message)`, so 403 (consent) / 409 (invalid transition) /
  422 (validation) reach the UI distinctly via `code`.
- All requests target the `/v1` prefix and are intended to send the **min-supported-client** header.
- (inferred) The generated `@repo/api-client` is **not yet a direct app dependency** — transport is a
  hand-wired typed `fetch` against the envelope. Binding the generated client, plus a CI check that the
  shells type-check against the current client and **fail on client drift**, is a documented follow-up
  to add as the OpenAPI surface grows.
