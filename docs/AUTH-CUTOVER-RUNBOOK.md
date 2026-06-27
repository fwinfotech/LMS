# Auth cutover runbook (075) — retiring native auth in favor of the LMS token

This is the operational runbook for the **final** step of the cross-product auth unification: making the
LMS access token the **only** human credential for the conferencing (VideoMeet) and workspace (NovaFlow)
surfaces, and retiring each product's native human-session auth.

It is deliberately separated from the code change. Feature **086** shipped the reversible *mechanism* (a
per-product env switch, default = native ON). This document is the checklist + sequence for actually
turning that switch off in production — which must **not** happen until the prerequisites below are met.

> ⚠️ A hard flip before the prerequisites are met is a **critical, multi-tenant lockout**. The decision was
> validated by an 8-agent investigation (4 readers + synthesis + 3 adversarial skeptics); every claim below
> is grounded in code. See the run summary in `integration-roadmap-status` memory.

## ⚡ 095 update — the default is now flipped

As of feature **095** (pre-release, the user-approved "Default LMS-only, keep code" cutover), the native
fallback now **defaults OFF in production** (the LMS token is the only human auth for the product surfaces)
and **ON in dev/test** (so the suite + local dev keep working) — exactly the `devHeadersEnabled()` pattern.
Native login/signup code + endpoints are **kept** (dormant), so the cutover is reversible by one env var.
The escape hatch: set `AUTH_<PRODUCT>_NATIVE_FALLBACK=1` in production to re-enable native auth (e.g. until
the product frontends are folded to send the LMS token). `=0` forces it off anywhere. The prerequisites
below still gate a *clean* production rollout — until the frontends send the LMS token, set the flag to `1`.

## The mechanism (shipped in 086, default flipped in 095)

Two independent env flags. Resolution order: explicit `=1` → on; explicit `=0` → off; otherwise OFF in
production, ON in dev/test.

| Flag | Surface | When `=0` |
|------|---------|-----------|
| `AUTH_WORKSPACE_NATIVE_FALLBACK` | NovaFlow / workspace | the native **session + SSO** path in `resolve-principal.ts` is skipped; only the LMS bridge resolves a human principal |
| `AUTH_CONFERENCING_NATIVE_FALLBACK` | VideoMeet / conferencing | the native **vmSession** path in `auth.guard.ts` is skipped; only the LMS bridge resolves a human actor |

Helpers: `workspaceNativeFallbackEnabled()` (resolve-principal.ts), `conferencingNativeFallbackEnabled()`
(conferencing/auth/lms-bridge.ts). The guards already return a uniform 401 on a null principal, so no
error/guard change is needed when a flag is off.

**Why this is safe to ship with the flag ON (verified):** LMS tokens and native tokens are cryptographically
disjoint — LMS uses `JWT_ACCESS_SECRET` (jsonwebtoken) with no `purpose` claim; VideoMeet vmSession uses
`jwtSecret` (jose) with per-purpose claims; NovaFlow api-keys carry the `nfk_` prefix. An LMS token can never
false-positive on a native path and vice-versa.

### Carve-outs — these are NOT gated by the flags (no LMS successor exists yet)

- **`nfk_` workspace api-keys** and **`vmk_` / OAuth client-credentials** (conferencing) — machine
  credentials. The flag gates only the **human session** path. Machine integrations keep working.
- **SCIM** (workspace + conferencing) — inbound IdP provisioning (Okta/Azure) on a **separate guard**.
  Untouched by the flags. Retiring it would stop all inbound provisioning.
- **dev-headers** — separately gated by `devHeadersEnabled()` (off in production already).

Retiring machine credentials or SCIM is a **separate workstream** (build an LMS machine-credential path
first). Do not fold them into this flip.

## Prerequisites for a hard flip (all mandatory, per product)

1. **Link backfill (no tool exists yet).** Links are created only on-demand via `POST /v1/identity/links`
   / `/auto-link`. Every active `VmAccount` (conferencing) and `novaflow.accounts` row (workspace) needs a
   `product_account_link` row, or the bridge returns null → 401. Build an **idempotent** backfill
   (find-or-create LMS `Account` by email → create link, honoring the NO-HIJACK invariant). Produce a
   coverage report.
2. **Orphan / email-mismatch reconciliation.** Auto-link requires a case-insensitive email match **and** an
   existing LMS Account. Product accounts whose email has no matching LMS Account (or differs) cannot link
   and cannot call the link endpoint (no LMS auth) → **permanently locked out** by a hard flip. Audit and
   resolve each (create the LMS Account, correct the email, or explicitly accept retirement) first.
3. **Membership coverage.** A link is necessary but not sufficient — both bridges re-resolve the product
   role from the product's own membership (`workspace_members` / conferencing `Membership` where
   `status=ACTIVE`). A linked account with no ACTIVE membership still gets 401. Verify membership for every
   user expected to retain access.
4. **Frontends send the LMS token.** Verified: all 5 frontends (conferencing-web/mobile, admin,
   novaflow-web/mobile) currently send only native tokens; **zero** send an LMS token. The frontend fold-in
   (`D1` provider-bridge, see `FRONTEND-FOLDIN-PLAN.md`) is not done. At least the relevant product's folded
   surface must obtain + send an LMS access token before its flag goes to `0`, or every human caller is
   orphaned.

## The sequence

1. ✅ **Ship the gated mechanism** (086) — done. Flags default ON; zero behavior change.
2. **Build + run the link backfill** to ~100% link + ACTIVE-membership coverage; reconcile orphans.
3. **Fold the frontend(s)** so each surface obtains + sends an LMS token (D1 → per-surface).
4. **Canary in staging:** set the product's flag to `0` in staging. Verify (a) native callers get 401,
   (b) LMS callers succeed end-to-end, (c) api-key/OAuth/SCIM unaffected.
5. **Flip per product in production:** set `AUTH_<PRODUCT>_NATIVE_FALLBACK=0`. Keep the native code paths +
   the `product_account_link` table in place.
6. **Rollback** (instant, no deploy): set the flag back to `1` (or unset). Native auth resumes immediately.
7. **(Later, separate)** Once a flag has been `0` in production and stable, optionally disable the native
   login mint (e.g. NovaFlow `/v1/auth/login`) so it stops issuing sessions that would 401 — a cutover
   cleanup step, not part of the flip itself.

## Residual risks to watch

- A native login endpoint still minting sessions while the flag is `0` produces a "logged in but every call
  401s" UX. Stop the frontend from calling it (step 3) before/with the flip.
- Erased accounts (`VmAccount.erasedAt` / deleted novaflow accounts) are intentionally inaccessible via the
  bridge even with a stale link row — the backfill must skip them.
