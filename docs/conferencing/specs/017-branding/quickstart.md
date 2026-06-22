# Quickstart — Feature 017: Branding & White-Labeling

How to exercise branding locally and confirm the acceptance criteria. References the
[contracts](./contracts/) and [data-model](./data-model.md); does not duplicate them.

## Prerequisites

- Dev Postgres up: container `videomeet-pg` on `localhost:5434`
  (`postgresql://videomeet:videomeet@localhost:5434/videomeet`). Start if needed:
  `docker start videomeet-pg`.
- `pnpm install` at the repo root (postinstall regenerates the Prisma client).
- `$env:DATABASE_URL` set to the dev DB for any DB-hitting command/test.
- No live external services are needed: brand assets use the **filesystem-fallback**
  storage adapter (`BRAND_ASSET_STORAGE_DIR`, default `.branding`, gitignored); emails
  use 016's NO-LIVE-SEND render; no S3, no DNS/SSL.

## One-time setup

```powershell
# Apply the additive branding migration (creates BrandingSettings + BrandAsset).
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/database migrate:dev -- --name branding

# Regenerate the API contract + typed client after the API surface lands.
pnpm --filter @repo/api-client generate
```

## Run the stack

```powershell
pnpm --filter @repo/api dev      # NestJS API
pnpm --filter @repo/admin dev    # admin console (branding editor)
pnpm --filter @repo/web dev      # web app (branded join page)
```

## Scenario A — Owner applies logo + colors; surfaces reflect it (US1)

1. Sign in to the admin console as an Owner/Admin (with MFA enrolled — branding writes
   are privileged) and open **Branding** in the nav (the section that was a stub from
   014, now the real editor).
2. Upload a logo → `POST /orgs/:orgId/admin/branding/logo` (a png/jpeg/svg/webp ≤ 2 MiB).
3. Pick brand colors + a starter theme, set the room-name pattern + email branding +
   join-page config, **Save** → `PUT /orgs/:orgId/admin/branding`.
4. `GET /orgs/:orgId/admin/branding` returns the saved settings + the derived
   `appliedTheme.tokens` + `effectiveWhiteLabel`. **Expect**: the logo URL, the palette,
   and the AA-validated tokens.
5. Open the org's join link in the web app → `POST /branding/join/resolve` returns the
   org's logo + applied theme. **Expect**: the join page shows the org's logo/colors
   (US1-AS2). Trigger a notification render (016) → the email shell carries the org's
   logo/colors (US1-AS3, via the rebound `NOTIFICATION_BRANDING_PORT`).
6. Repeat for a **second** org → its surfaces show only its own branding (US1-AS4,
   tenant isolation).
7. As an **Auditor**, open Branding → the settings are **viewable** but Save is denied
   (US1-AS5; `branding:read` only).

## Scenario B — The theme engine guarantees AA contrast (US2)

1. In the editor, enter a **deliberately failing** palette (e.g. pale primary behind
   light text). The live preview calls `POST .../branding/preview` (and runs the same
   `@repo/shared` engine client-side).
2. **Expect**: the preview shows `adjustments` (which color was clamped, from→to) and
   the rendered tokens meet AA (US2-AS2/AS3); the editor tells you an adjustment was
   made (FR-006/SC-003).
3. Save → `PUT` stores the brand *intent*; the returned `appliedTheme` is the AA result.
4. Enter a pathological palette with **no** AA derivation → preview reports `safe:false`;
   a Save attempt returns **422 BRANDING_PALETTE_UNSAFE** and nothing is stored.
5. Adopt a starter theme (Clinic/Firm/School/Studio) → it is AA out of the box
   (zero adjustments, US2-AS4).

Engine unit proof (no DB):
```powershell
pnpm --filter @repo/shared test   # theme-engine.test.ts: every (incl. sub-AA) palette → AA tokens
```

## Scenario C — Editor + live preview fills 014's seam (US3)

1. Confirm the **Branding** nav/route exists and the page body is the real editor
   (no longer the placeholder) — the console **shell is unchanged** (SC-009).
2. Change logo/palette/pattern/email/join-page config → the **live preview** reflects
   each change before save, including any contrast clamp (US3-AS2).
3. A non-admin (e.g. Host/Participant) attempting to open/save branding is **denied**
   (US3-AS4, default-deny).

Component tests (MSW, no live API):
```powershell
pnpm --filter @repo/admin test    # branding.test.tsx: editor, preview, clamp display, denial
pnpm --filter @repo/web test      # join.test.tsx: branded vs safe-default render
```

## Scenario D — Branding flows to certificates + notifications (US4)

1. With branding configured, issue a certificate (013) → the certificate presentation
   carries the org **name + logo** (via the new `CERTIFICATE_BRANDING_PORT` bound by
   BrandingModule). Render a notification (016) → the email shell is branded.
2. With branding **absent**, both fall back to the **safe default** (org name only,
   no logo) (US4-AS3).
3. Confirm 013 issuance/verification + 016 delivery are **unchanged** (US4-AS4 — this
   feature supplied branding values only).

## Scenario E — White-label is entitlement-gated; base is not (US5)

1. For an org **entitled** (`branding.whiteLabel` in its plan/add-on features), enable
   the `whiteLabel` toggle → `PUT` persists it, it is audited, and the public resolve's
   `whiteLabel` is `true` (US5-AS1).
2. For an org **not entitled**, enabling `whiteLabel` returns **403
   BRANDING_NOT_ENTITLED** while the rest of the body (logo/colors) still saves
   (US5-AS2).
3. Simulate a plan downgrade that removes the entitlement → next `GET`/resolve shows
   `effectiveWhiteLabel: false` (default marks return) with base branding retained, no
   data loss (US5-AS3).
4. Confirm the org is served on the **default domain** regardless (custom domain is V2,
   not provisioned) (US5-AS4).

## Audit + tenant-isolation checks

- Every Save/upload/toggle appears in the 009 audit trail (`branding.settings.updated`,
  `branding.logo.uploaded`, `branding.starter_theme.adopted`,
  `branding.white_label.toggled`) with actor + changed fields + timestamp (SC-006).
- A request for org B's asset id or join token never returns org A's branding (SC-004);
  a foreign org id on an admin route is 404.

## Full gate (run before reporting success)

```powershell
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck
pnpm -r lint
pnpm -r build
pnpm -r --workspace-concurrency=1 test    # run package suites SEQUENTIALLY
```
The apps/api suite is a single large DB-integration fork; if it dies only with
"Worker exited unexpectedly" (no real assertion failure), re-run
`pnpm --filter @repo/api test` (up to 3 attempts) — that is a Windows tinypool infra
crash, not a code failure.
