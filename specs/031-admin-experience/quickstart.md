# Quickstart: Admin Experience

**Feature ID:** `031-admin-experience` · App: `apps/admin`

Frontend-only slice. Run the admin console against the seeded backends and walk the admin journey.

## Prerequisites

- Backends running and seeded: `apps/api` (NestJS) against local Postgres (see
  [[run-full-stack-locally]] / [[local-postgres-db-tests]] in memory). Features 008/025/026/027/028 must
  be available.
- An organization-admin account exists in the seed (e.g. an `org_admin`/`org_owner` for a demo tenant).

## Run

```bash
pnpm --filter @repo/admin dev      # Vite dev server for apps/admin
```

The dev server proxies `/v1/*` to the API. Open the printed local URL.

## Demo (admin journey)

1. **Sign in** as an organization admin → land on **Overview** (platform/operational health KPIs +
   role-distribution donut), scoped to your organization.
2. **Reports** → completion-by-course report.
3. **Audit** → redacted, read-only sensitive-action trail; confirm the **chain-verify badge** (record
   intact) and that no entry offers edit/delete.
4. **Integrations** → webhook endpoints and API keys; confirm key secrets show a **prefix only** (never a
   full secret).
5. **Retention** → policy showing purgeable data classes (with windows) and never-purged classes.
6. **Organizations** → organization list over the authed transport.

## Negative / safety checks

- Open any admin URL **without a session** → redirected to `/login` (no admin data shown).
- Theme toggle switches **light/dark**; navigation is fully **keyboard-operable**; motion is reduced when
  the OS prefers it.

## Tests

```bash
pnpm --filter @repo/admin test     # decodeClaims (auth) + transport units
```

> Playwright + axe e2e (non-admin-denied, cross-org-isolation, redaction renders) is a documented
> follow-up.
