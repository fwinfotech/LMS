# Quickstart — Admin Console (014)

How to exercise feature 014 locally and how to verify its acceptance criteria. This
is a **validation/run guide**; endpoint/DTO/model details live in
[contracts/](./contracts/) and [data-model.md](./data-model.md).

## Prerequisites

- Postgres 17 dev DB up (Docker container `videomeet-pg` on `localhost:5434`):
  `postgresql://videomeet:videomeet@localhost:5434/videomeet`. Set
  `$env:DATABASE_URL` to it before any DB-hitting command.
- Dependencies installed: `pnpm install` (repo root).
- Apply the additive migration after the schema is updated:
  `pnpm --filter @repo/database migrate:dev -- --name admin_console`
  (adds `OrgMeetingDefaults`, `RetentionPolicy`, `LegalHold` + enums; alters no
  existing model).
- Regenerate the API contract + client after the API is built:
  `pnpm --filter @repo/api-client generate` (emits `apps/api/openapi.json`, then
  regenerates `packages/api-client/src/schema.ts`).

## Run the stack

```powershell
# API (NestJS) — http://localhost:3000 ; OpenAPI at /docs
pnpm --filter @repo/api dev

# Admin SPA (Vite) — http://localhost:5174 (admin app)
pnpm --filter @repo/admin dev
```

In dev/test the external adapters are mocked (no SFU/storage/email live), and the
retention @Cron sweepers are gated by their `*_RETENTION_SWEEP_ENABLED` env flags
(tests invoke `sweepDue*()` directly). The admin SPA mocks HTTP via **MSW** per
section, so the console renders before the endpoints exist (Article XX).

## Exercise the owned capabilities

Sign in as an **Owner/Admin** (with MFA enrolled — the config writes are
privileged). All routes are under `/orgs/:orgId/admin/...`.

1. **Org meeting defaults (US1)** — open *Settings → Meeting defaults*.
   - `GET /orgs/:orgId/admin/meeting-defaults` shows the safe baseline
     (`source: DEFAULT`).
   - `PUT` it (e.g. waiting room **on**, recording **off**); confirm `source: ORG`
     and an `admin.org_defaults.updated` event in *Audit*.
   - Create a meeting (`apps/web` or the meetings API) with **no template / no
     override** → it inherits the org defaults; from a **template** that differs →
     the template wins; with a **per-meeting** value → it wins over both. An already
     created meeting is unchanged after a later defaults change.

2. **Retention (US4)** — open *Settings → Retention*.
   - `GET /orgs/:orgId/admin/retention` shows all five classes with safe defaults +
     bounds.
   - `PUT /orgs/:orgId/admin/retention/RECORDING { mode: DAYS, retentionDays: 30 }`;
     finalize a recording whose meeting has ended → its `retentionDueAt` =
     `meetingEndedAt + 30d` (the org value flows through the **unchanged** port);
     an out-of-bounds value → `400 RETENTION_OUT_OF_BOUNDS` (nothing saved).
   - Confirm an `admin.retention.updated` event.

3. **Legal hold (US5)** — open *Settings → Legal holds*.
   - `POST /orgs/:orgId/admin/legal-holds { dataClass: RECORDING, scopeType:
     SESSION, scopeId: <mediaSessionId> }`; the in-scope recording's `legalHold`
     column flips `true`.
   - Run the recording retention sweep (test invokes `sweepDueRecordings()`) on a
     recording past retention → **not deleted** (hold wins). `POST
     /legal-holds/:id/lift` → re-run the sweep → **deleted** (retention resumes).
   - Confirm `admin.legal_hold.placed` / `admin.legal_hold.lifted` events.

4. **Support diagnostics (US3)** — open *Diagnostics* (or call with
   `diagnostics:read`).
   - `GET /orgs/:orgId/admin/diagnostics/health` → operational health, no content.
   - `GET /orgs/:orgId/admin/diagnostics/sessions/:sessionRef/timeline` → the
     session sequence with **bodies/files/media redacted** (SUPPORT profile). A
     crafted request for a content field still does not return it.

5. **Dashboard + compliance (US2/US6)** — open the **dashboard**.
   - `GET /orgs/:orgId/admin/dashboard` → counts + recent activity + health band +
     checklist summary, org-scoped, read-only.
   - `GET /orgs/:orgId/admin/compliance` → per-check PASS/ATTENTION with
     explanations + remediation links. Degrade a signal (unset a retention class, or
     remove MFA from a privileged member) → the relevant check flips to ATTENTION
     and the score drops.

## Negative / isolation checks (the P1 guarantees)

- As a **read-only Auditor**, every config `PUT`/`POST` → **403 PERMISSION_DENIED**
  (recorded); reads succeed.
- As an Owner/Admin **without MFA**, a privileged write → **403
  MFA_ENROLLMENT_REQUIRED**.
- As a viewer of **org A**, any `/orgs/<orgB>/admin/...` → **404** (tenant
  isolation), on **every** surface (defaults, retention, holds, diagnostics,
  dashboard, compliance).

## Quality gates (must be green before the stage reports success)

From the repo root (set `$env:DATABASE_URL` first for DB-hitting tests):

```powershell
pnpm -r typecheck
pnpm -r lint
pnpm -r build
# Run package test suites SEQUENTIALLY (jsdom admin/web + the api/DB suite):
pnpm -r --workspace-concurrency=1 test
```

Targeted suites while developing:

```powershell
pnpm --filter @repo/api test         # AdminModule + the five retention-adapter seam tests + legal-hold sweep tests
pnpm --filter @repo/admin test       # the new console pages/hooks (re-run in isolation if a UI test flakes under load)
pnpm --filter @repo/shared test      # the RBAC matrix (Auditor holds none of the new mutating permissions)
```

If `@repo/api` fails **only** with "Worker exited unexpectedly" (no `× test name`),
re-run it (up to 3×) — that is a Windows vitest/tinypool infra crash, not a test
failure. If the only failure is DB connectivity, restore `videomeet-pg`
(`docker start videomeet-pg`) and retry.
