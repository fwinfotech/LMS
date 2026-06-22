# Contracts — Continuous Quality & Trust Verification Gates (041)

**There is no API contract for 041.** This feature ships **no controller, DTO, route, port, schema,
or audit action** ([data-model.md](./data-model.md)), so nothing is added to the emitted
`apps/api/openapi.json` / `packages/api-client/src/schema.ts` — the api-client is NOT regenerated.

What 041 has instead is a **verification surface**: the gate scripts/specs, their invocation
commands, the declarative tables that define their coverage, and the PASS/FAIL semantics each
guarantees. This README is the human-readable description of that surface; the executable contract IS
the test files + the Node script themselves.

## Surfaces

| Surface | Artifact | Invocation | What it guarantees |
| --- | --- | --- | --- |
| Accessibility matcher | `apps/web/src/test/a11y.ts` | imported by `*.a11y.test.tsx` | `expectNoA11yViolations(container)` throws (rule id + node target) on any WCAG 2.2 AA structural violation |
| A11y gates (participant surfaces) | `apps/web/src/pages/{join/join, session/consent-dialog, lobby/waiting}.a11y.test.tsx` | `pnpm --filter @repo/web test -- a11y` (or `pnpm test`) | Zero structural violations on the OPEN/ENDED join, consent modal, WAITING/ADMITTED lobby |
| Tenant-isolation matrix | `apps/api/test/tenant-isolation-matrix.spec.ts` | `pnpm --filter @repo/api exec vitest run test/tenant-isolation-matrix.spec.ts --no-file-parallelism` | Cross-org GET → 404 NOT_FOUND across 21 domains + own-org → 200 positive control |
| Audit PII-free (generalized) | `apps/api/test/audit-pii-free-generalized.spec.ts` | `pnpm --filter @repo/api exec vitest run test/audit-pii-free-generalized.spec.ts --no-file-parallelism` | Every registered `*_ACTIONS` catalog has one action proven to scrub forbidden keys through the live recorder |
| Security regression gate | `scripts/security-gate.mjs` (+ `scripts/secret-scan-allow.txt`) | `pnpm gate:security` | Dependency audit (new high/crit), diff/untracked secret scan, PII-spec backstop — one PASS/FAIL, non-zero exit on failure |
| Gate chain wiring | root `package.json` `gate` / `gate:security` | `pnpm gate` | Full merge chain: `typecheck && lint && test && build && gate:security` |

## The a11y matcher "contract"

`expectNoA11yViolations(container: Element): Promise<void>` — `apps/web/src/test/a11y.ts`:

- **Ruleset:** `runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] }`.
- **Disabled rule:** `color-contrast` (jsdom has no layout engine; real-browser contrast is a
  Playwright follow-up).
- **Result types:** `['violations']`.
- **Outcome:** resolves silently on zero violations; **throws** `Error("Accessibility violations
  (N):\n …")` listing each `[ruleId] help (helpUrl)` + each offending node target on any violation.
- **Usage rule:** `await` the settled DOM (`await screen.findBy…`) BEFORE calling so axe scans the
  resolved surface, not a loading skeleton.

## The isolation-matrix "contract"

`ISOLATION_MATRIX: readonly IsolationRow[]` — `apps/api/test/tenant-isolation-matrix.spec.ts`. Row
shape: `{ label: string; method: 'GET'; path: (orgId: string) => string }`. The 21 shipped rows
(one representative org-scoped list/read per domain):

| Domain | Path |
| --- | --- |
| admin | `/orgs/{orgId}/admin/dashboard` |
| billing | `/orgs/{orgId}/billing/subscription` |
| integrations | `/orgs/{orgId}/integrations/credentials` |
| members | `/orgs/{orgId}/members` |
| audit | `/orgs/{orgId}/audit/events` |
| analytics | `/orgs/{orgId}/analytics/usage?preset=last7` |
| files | `/orgs/{orgId}/files` |
| recordings | `/orgs/{orgId}/recordings` |
| consent | `/orgs/{orgId}/consent-policies` |
| notifications | `/orgs/{orgId}/notifications/templates` |
| attendance | `/orgs/{orgId}/attendance` |
| meetings | `/orgs/{orgId}/meetings` |
| branding | `/orgs/{orgId}/admin/branding` |
| matters | `/orgs/{orgId}/matters` |
| courses | `/orgs/{orgId}/courses` |
| interop | `/orgs/{orgId}/interop/exports` |
| booking | `/orgs/{orgId}/booking/pages` |
| clinical | `/orgs/{orgId}/clinical-records` |
| rights | `/orgs/{orgId}/rights-requests` |
| breach | `/orgs/{orgId}/breach-incidents` |
| legal | `/orgs/{orgId}/legal-agreements` |

**Assertions per row:**

| Probe | Token | Expected |
| --- | --- | --- |
| `GET path(orgB)` | orgA owner | `404`, `body.code === 'NOT_FOUND'` |
| `GET path(orgB)` (positive control) | orgB owner | `200` |

**To extend:** add ONE row (a plain org-owner-callable list/read). No new spec file.

## The audit-PII "contract"

`REPRESENTATIVE: ReadonlyArray<[string, AuditEventInput['action']]>` —
`apps/api/test/audit-pii-free-generalized.spec.ts`. **35** rows, one per registered catalog
(`*_ACTIONS[0]`): IDENTITY_ACCESS, MEETING, LOBBY, MEDIA, SCREEN_SHARE, CHAT, BREAKOUT, RECORDING,
FILE, TEMPLATE, CONSENT, ATTENDANCE, ADMIN, BILLING, NOTIFICATION, ANALYTICS, BRANDING, INTEGRATION,
RIGHTS_REQUEST, BREACH, LEGAL_AGREEMENT, MODERATION, MEETING_ACCESS, IDENTITY_VERIFICATION,
PRIVILEGE, CRISIS, SSO_SCIM, TRANSCRIPTION, BOOKING, CLINICAL, MATTER, COURSE, ENGAGEMENT, INTEROP,
AUDIT_SYSTEM.

- **Poisoned payload:** `{ outcome:'OK', password, secret, token, sessionId, credential, recovery,
  cookie, nested:{ token, email, ok } }`.
- **Forbidden keys asserted absent (recursively):** `password`, `secret`, `token`, `sessionId`,
  `credential`, `recovery`, `cookie`.
- **Assertion:** the stored `AuditEvent.newValue` carries no forbidden key; `outcome === 'OK'`
  survives (keys stripped, not the whole payload).
- **Coverage guard:** `expect(REPRESENTATIVE.length).toBe(35)` — add a row when `@repo/shared` adds a
  catalog, else the count drifts.

## The security-gate "contract"

`scripts/security-gate.mjs` — exit `0` on all-pass, `1` on any hard failure. Three checks:

| Check | Source | Hard-fails on |
| --- | --- | --- |
| (a) dependency audit | `pnpm audit --audit-level=high --json` | a high/critical advisory id NOT in `KNOWN_ADVISORIES` (the 5 pre-existing transitives) |
| (b) secret scan | `git diff HEAD` + `git diff --cached` added lines + untracked file contents, vs `SECRET_PATTERNS`, minus `secret-scan-allow.txt` literals | any non-allowlisted secret-shaped match |
| (c) PII backstop | shells `vitest run test/audit-pii-free-generalized.spec.ts` | the generalized PII spec failing |

`SECRET_PATTERNS`: `aws-access-key-id` (`AKIA…`), `aws-secret-access-key`, `razorpay-key-secret`
(`rzp_live|test_…`), `razorpay-key-secret-assign` (`RAZORPAY*_SECRET = "…"`),
`recording-enc-key-assign` (`RECORDING_ENC_KEY = "…"`), `pem-private-key`
(`-----BEGIN … PRIVATE KEY-----`), `generic-secret-assign`
(`api_key|secret|client_secret|access_token = "…24+chars…"`).

## Conventions

- **No HTTP contract / no api-client regen** — 041 is verification, not a runtime surface.
- **No new mock layer** (Article XX) — a11y gates reuse the existing `openapi-msw` typed server and
  `renderPage`; the isolation matrix uses the existing NestJS harness (`createHarness`, `api`).
- **Coverage is data** — `ISOLATION_MATRIX` and `REPRESENTATIVE` are declarative tables; extension is
  one row, and a drift guard catches a forgotten one.
- **Every gate is proven non-vacuous** — each shipped with a red-fixture proof (recorded then
  removed), per FR-008 (see [research.md](./research.md) R8).
- **Error / failure surface** — there are no HTTP error codes; the failure surface is a thrown test
  error (a11y / specs) or a non-zero process exit + printed summary (`security-gate.mjs`). The one
  HTTP code the matrix asserts is the existing `404` + `code: 'NOT_FOUND'` from the `@OrgScoped`
  guard.
