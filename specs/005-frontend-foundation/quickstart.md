# Quickstart: Frontend foundation (005)

How to run and verify the three frontend shells and the shared plumbing. Bootstrap slice — no DB, no
new API routes.

## Prerequisites

- Node.js 24 LTS, pnpm, repo installed: `pnpm install` at `/Users/fwinfotech/LMS`.
- The API (001/008) running for live auth/refresh + typed-error demos; otherwise the shells still boot
  and the transport/i18n/theme demos work against mocked responses.

## Run the web app

```bash
pnpm --filter @repo/web dev      # Vite dev server
```

## Run the admin app

```bash
pnpm --filter @repo/admin dev    # Vite dev server (separate port)
```

The dev API base comes from `VITE_API_URL` (the web app also has a `/v1` dev proxy added in the UI
build slices). Demo creds used during verification: `learner@demo.test` / `password1234`, org =
`demo-tenant-uuid`.

## Mobile

```bash
pnpm --filter @repo/mobile typecheck
pnpm --filter @repo/mobile lint
# native run (Metro + iOS/Android) requires a configured dev machine:
pnpm --filter @repo/mobile start      # Metro
pnpm --filter @repo/mobile ios        # or android
```

Native init / Metro run was deferred to a dev machine at 005; the runnable iOS/Android projects landed
in 033. NativeWind + screens land with 032.

## Verify the foundation

1. **Shell boots** — each app mounts the provider stack (QueryClientProvider → ThemeProvider → I18n →
   Router → Auth) without error.
2. **Public route** is reachable unauthenticated.
3. **Auth guard** redirects an unauthenticated user away from an authenticated route; a role-scoped
   route denies an under-privileged role.
4. **Theme toggle** flips light/dark and persists; `prefers-reduced-motion` disables animation.
5. **Locale switch** flips en ↔ hi; missing keys fall back; numbers/currency render INR-aware,
   timestamps render in the local timezone.
6. **Typed errors** — a 403 / 409 / 422 from the API surfaces distinctly via `ApiError.code`
   (consent / invalid-transition / validation); a 401 triggers refresh-then-retry, and a failed
   refresh logs the user out.

## Run the tests

```bash
pnpm --filter @repo/web test       # transport + auth (decodeClaims) unit tests
pnpm --filter @repo/admin test     # ported transport + auth tests
pnpm --filter @repo/i18n test      # format + resolve tests
pnpm gate                          # turbo typecheck + lint + build + tests (whole repo)
```
