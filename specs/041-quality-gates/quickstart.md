# Quickstart: Continuous Quality & Trust Verification Gates (041)

How to run feature 041's gates locally and see each one catch a real violation. 041 ships **no
runtime feature** — there is no module, endpoint, DTO, schema, or migration ([data-model.md](./data-model.md))
— so this walkthrough exercises **test files and one repo script**, not HTTP routes. References
[research.md](./research.md), [contracts/README.md](./contracts/), and the [plan](./plan.md).

## Prerequisites

- From repo root: `pnpm install` (pulls `axe-core ^4.10.3` into `apps/web`; it has no native
  postinstall so `pnpm allowBuilds` is unaffected).
- For the API gates (isolation matrix + PII spec), the dev Postgres must be up
  (`postgresql://videomeet:videomeet@localhost:5434/videomeet`). The matrix and PII spec **seed fresh
  orgs (`randomUUID`) per run** — the dev DB is never reset between runs.
  - `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`

## 1. Run the whole thing (the merge gate)

```bash
pnpm gate          # typecheck && lint && test && build && gate:security
```
`pnpm gate` is the full chain that must be green before any merge. `pnpm test` runs every package
suite, which includes the three a11y gates (apps/web), the isolation matrix, and the PII spec
(apps/api). `gate:security` then runs the security script (below).

## 2. Accessibility gate (US1) — participant entry surfaces

```bash
pnpm --filter @repo/web test -- a11y
```
Runs the three `*.a11y.test.tsx` gates. Each reuses `renderPage` + the existing `openapi-msw`
handlers (no new mock layer), awaits the settled DOM, then calls
`expectNoA11yViolations(container)` (`apps/web/src/test/a11y.ts`):

- `apps/web/src/pages/join/join.a11y.test.tsx` — OPEN join form (awaits `findByLabelText('Your
  display name')`) + ENDED refusal (awaits `findByRole('alert')`).
- `apps/web/src/pages/session/consent-dialog.a11y.test.tsx` — the role=dialog/aria-modal consent
  modal (awaits `findByTestId('consent-dialog')`).
- `apps/web/src/pages/lobby/waiting.a11y.test.tsx` — WAITING (live region) + ADMITTED states.

The matcher runs the WCAG 2.2 AA structural tags (`wcag2a/2aa/21a/21aa/22aa`) with
`color-contrast` disabled (jsdom has no layout engine — real-browser contrast is a Playwright
follow-up) and throws listing the failing rule id + node target.

**See it fail (red proof).** Temporarily remove the `<label htmlFor>` on the join display-name
input (or an `img alt`) and re-run — the gate throws `[label]` / `[image-alt]` with the node
target. Revert.

## 3. Tenant-isolation matrix (US2)

```bash
pnpm --filter @repo/api exec vitest run test/tenant-isolation-matrix.spec.ts --no-file-parallelism
```
Seeds two fresh orgs (`createOrgWithOwner`) and iterates the declarative `ISOLATION_MATRIX` (21
rows — admin, billing, integrations, members, audit, analytics, files, recordings, consent,
notifications, attendance, meetings, branding, matters, courses, interop, booking, clinical, rights,
breach, legal):

- **Cross-org:** `GET path(orgB)` with **orgA's** owner token → `404` + `body.code === 'NOT_FOUND'`
  (the `@OrgScoped` guard's foreign-org behavior — indistinguishable from nonexistent).
- **Positive control:** `GET path(orgB)` with **orgB's** own owner token → `200` — so the matrix
  cannot pass by `404`-ing everything.

**Add a new org-scoped surface:** add ONE row to `ISOLATION_MATRIX`
(`{ label, method: 'GET', path: (orgId) => '/orgs/${orgId}/…' }`) — no new spec file. The row's path
must be a plain list/read an org owner can call immediately after org creation (returns 200, possibly
empty).

**See it fail (red proof).** Add a deliberately mis-scoped/leaky probe row (a path that does NOT
enforce `@OrgScoped`) — the cross-org loop fails because it returns 200/the foreign row instead of
404. Remove it.

## 4. Audit PII-free generalized spec (US3)

```bash
pnpm --filter @repo/api exec vitest run test/audit-pii-free-generalized.spec.ts --no-file-parallelism
```
For one representative action per registered `*_ACTIONS` catalog (the `REPRESENTATIVE` table — 35
catalogs from `@repo/shared`), it calls `AuditRecorder.record()` with a `newValue` poisoned with
every forbidden key (`password`, `secret`, `token`, `sessionId`, `credential`, `recovery`, `cookie`,
plus a nested `token`) carrying PII-shaped values, reads the stored `AuditEvent` row, and recursively
asserts **no forbidden key survived** — while the safe scalar `outcome:'OK'` DOES survive (keys are
stripped, not the whole payload). A coverage guard asserts `REPRESENTATIVE.length === 35` so the
count drifts loudly if a catalog is added without a row.

**See it fail (red proof).** Bypass the recorder with a direct `repository.create()` of the poisoned
payload — the forbidden key leaks into the stored row and the assertion fails, proving the scrub (not
the test) is doing the work. Ship only the through-recorder green path.

## 5. Security regression gate (US3)

```bash
pnpm gate:security        # node scripts/security-gate.mjs
```
Three checks, one PASS/FAIL summary, non-zero exit on any hard failure:

1. **Dependency audit** — `pnpm audit --audit-level=high --json`; surfaces all high/critical
   advisories, hard-fails ONLY on a high/critical id NOT in the curated `KNOWN_ADVISORIES` allowlist
   (the five pre-existing transitives: `ws`, `multer`, three `undici`). A NEW id → fail.
2. **Secret scan** — over `git diff HEAD`, `git diff --cached`, and untracked file contents, matching
   the `SECRET_PATTERNS` set (AWS keys, Razorpay secrets, `RECORDING_ENC_KEY` assignment, PEM private
   keys, generic `secret = "…"` assignments). A line containing a literal from
   `scripts/secret-scan-allow.txt` is exempt. Any non-allowlisted match → fail.
3. **PII backstop** — shells the generalized audit-PII spec, so the gate fails if the scrub regresses.

**See it fail (red proof).** Plant a Razorpay-shaped (`rzp_live_…`) or `AKIA…`-shaped string in a
tracked or untracked file and run `pnpm gate:security` → non-zero exit, the matching line printed
under `secret scan`. Remove the line → exit 0. (Note: `AKIAIOSFODNN7EXAMPLE` itself is allowlisted in
`secret-scan-allow.txt` because it is the canonical AWS docs example used as a poison value in the
PII spec — use a different fake string to see the scanner fire.)

## 6. Admin a11y gate — not shipped (deferred)

There is intentionally **no** `apps/admin` a11y gate in this slice: no `apps/admin/src/test/a11y.ts`,
no admin `*.a11y.test.tsx`, and `axe-core` is not in `apps/admin/package.json`. Admin-surface a11y is
a flagged follow-up (spec Out of Scope). The shipped a11y coverage is the three **participant** entry
surfaces in `apps/web`.

## 7. Where the gates are wired

- Root `package.json`: `"gate:security": "node scripts/security-gate.mjs"` and
  `"gate": "pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build && pnpm gate:security"`.
- `CLAUDE.md` documents `pnpm gate`/`pnpm gate:security`, the a11y gate surfaces, and that the
  isolation matrix is where to add a row for a new org-scoped surface.
