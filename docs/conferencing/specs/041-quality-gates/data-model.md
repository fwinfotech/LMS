# Data Model: Continuous Quality & Trust Verification Gates (041)

**No data model.** This is a **test + CI/repo-script infrastructure feature**, not a runtime
feature. It ships **no Prisma model, no enum, no migration, no `@@map`, no append-only trigger,
no tenant-scoping column, no audit action, no RBAC permission, no port, and no cron**. Nothing in
`packages/database/prisma/schema.prisma` or `packages/database/prisma/migrations-extra/append_only.sql`
is owned, extended, or altered by 041, and `packages/api-client/src/schema.ts` is NOT regenerated
(there is no contract change). A grep of the schema for any 041-owned model returns nothing.

What 041 adds instead are three always-on **verification gates** plus a **security regression
script**, all built from existing test harnesses and shared registries — see
[research.md](./research.md) for the design decisions, [contracts/README.md](./contracts/) for the
"surface" each gate verifies, and [quickstart.md](./quickstart.md) for how to run them.

## Data the gates READ (they own none of it)

Although 041 owns no model, its gates assert against existing data shapes. For traceability, the
read-only inputs each gate exercises:

| Gate | Reads | Owned by | What it asserts |
| --- | --- | --- | --- |
| Accessibility (`*.a11y.test.tsx`) | The rendered DOM of JoinPage / ConsentDialog / WaitingPage, fed by the existing `openapi-msw` typed mock server (`apps/web/src/test/msw`) | features 003 (join), 012 (consent), 003/005 (lobby) | Zero WCAG 2.2 AA **structural** violations (axe-core), color-contrast disabled (jsdom has no layout engine) |
| Tenant-isolation matrix (`tenant-isolation-matrix.spec.ts`) | `AuditEvent` and the org-scoped list endpoints of 21 domains, via the NestJS test harness + two freshly-seeded orgs (`createOrgWithOwner`) | each domain feature; the `@OrgScoped` guard (001 / `permissions.guard.ts`) | Cross-org GET → `404` + `code: 'NOT_FOUND'`; own-org GET → `200` (positive control) |
| Audit PII-freeness (`audit-pii-free-generalized.spec.ts`) | The `AuditEvent` row written by `AuditRecorder.record()` for one representative action per `*_ACTIONS` catalog | 009 audit backbone; the `FORBIDDEN_KEY` scrub in `audit-recorder.service.ts`; the catalogs in `@repo/shared` | The stored `newValue` JSON carries **no** forbidden key (`password`/`secret`/`token`/`sessionId`/`credential`/`recovery`/`cookie`), while a safe scalar survives |

The only **new file artifacts** (none of them schema) are:

- `apps/web/src/test/a11y.ts` — the `expectNoA11yViolations(container)` matcher.
- `apps/web/src/pages/{join/join, session/consent-dialog, lobby/waiting}.a11y.test.tsx` — the three a11y gates.
- `apps/api/test/tenant-isolation-matrix.spec.ts` — the declarative `ISOLATION_MATRIX` (21 rows) + positive control.
- `apps/api/test/audit-pii-free-generalized.spec.ts` — the `REPRESENTATIVE` table (35 catalogs) + a coverage guard.
- `scripts/security-gate.mjs` — the dependency-audit + secret-scan + PII-backstop runner.
- `scripts/secret-scan-allow.txt` — the curated secret-scan fixture allowlist.
- Root `package.json` `gate` + `gate:security` scripts (additive); a `devDependency` `axe-core ^4.10.3` in `apps/web`.

## Invariants enforced (without a schema)

Each gate is a **declarative table** so coverage is data, not code, and each is proven
**non-vacuous** by a red fixture (a real violation that made the gate fail, recorded as evidence
then removed):

- **`ISOLATION_MATRIX`** (one row per org-scoped domain) — adding a new org-scoped surface is **one
  row**, not a new spec file. The positive control means the matrix can never pass by `404`-ing
  everything.
- **`REPRESENTATIVE`** (one row per registered `*_ACTIONS` catalog) — a coverage guard
  (`expect(REPRESENTATIVE.length).toBe(35)`) makes the count drift loudly if a new catalog is added
  to `@repo/shared` without a representative row, so no catalog's scrub goes unproven.
- **`SECRET_PATTERNS` + `KNOWN_ADVISORIES`** (in `security-gate.mjs`) — the secret-scan hard-fails on
  any non-allowlisted match; the audit hard-fails only on a **new** high/critical advisory id (the
  pre-existing transitive ids are an explicit curated allowlist).

## Admin a11y gate — deferred (honest status)

The CLAUDE.md note mentions `apps/admin/src/test/a11y.ts`; as shipped that file does **not** exist,
`apps/admin` has **no** `*.a11y.test.tsx`, and `axe-core` is **not** in `apps/admin/package.json`.
The admin a11y gate is the deferred T003 ("only if admin gate built this slice; else defer") and
is a flagged follow-up (spec Out of Scope: "A11y coverage of admin surfaces beyond participant
entry"). The shipped a11y surface is the three **participant** entry surfaces in `apps/web`.
