# Requirements Checklist: Continuous Quality & Trust Verification Gates (041)

**Purpose**: Confirm every functional requirement (FR) and success criterion (SC) in
[spec.md](../spec.md) is shipped, and cite the real merged artifact / safety-invariant test that
proves it. **Status: all DONE (merged to `main`).**
**Feature**: [spec.md](../spec.md) · **Plan**: [plan.md](../plan.md) · **Contracts**: [contracts/](../contracts/)

## Specification Quality

- [x] No implementation details leak into the spec (behavior + gate intent only)
- [x] Focused on the trust/quality value (continuously-enforced constitutional guarantees)
- [x] All mandatory sections completed (Overview, User Stories, FR, SC, Out of Scope, Assumptions)
- [x] Requirements are testable and unambiguous — each FR IS a test/script
- [x] Success criteria are measurable (zero violations / 404+NOT_FOUND / scrubbed / exit code)
- [x] Scope is clearly bounded (no module/schema/CI; participant a11y only)
- [x] Dependencies and assumptions identified (axe-core devDep; dev DB never reset)

## Functional Requirements → proof

- [x] **FR-001** axe-core matcher runs the WCAG 2.2 AA structural ruleset
  (`wcag2a/2aa/21a/21aa/22aa`), color-contrast disabled, throws rule id + node target.
  → **`apps/web/src/test/a11y.ts`** (`expectNoA11yViolations` — `RUN_OPTIONS.runOnly` tags +
  `rules: { 'color-contrast': { enabled: false } }` + `formatViolation`).
- [x] **FR-002** A11y gates exist for JoinPage, ConsentDialog, WaitingPage reusing `renderPage` +
  the existing `openapi-msw` handlers.
  → **`apps/web/src/pages/join/join.a11y.test.tsx`**, **`session/consent-dialog.a11y.test.tsx`**,
  **`lobby/waiting.a11y.test.tsx`** (each awaits the settled DOM then
  `await expectNoA11yViolations(container)`).
- [x] **FR-003** A reusable `ISOLATION_MATRIX` enumerates one representative org-scoped GET per
  domain and asserts cross-org → 404 + `code NOT_FOUND`.
  → **`apps/api/test/tenant-isolation-matrix.spec.ts`** — `ISOLATION_MATRIX` (21 rows); the
  `it.each` *"org A token on org B's path → 404 NOT_FOUND"* asserts `status === 404` &&
  `body['code'] === 'NOT_FOUND'`.
- [x] **FR-004** The matrix includes a positive control (own-org → 200) so it cannot pass by
  404-ing everything.
  → same file — the `it.each` *"positive control — org B token on its own path → 200 (matrix is not
  trivially-404)"*.
- [x] **FR-005** A generalized audit-PII spec records one representative action per `*_ACTIONS`
  catalog with forbidden-key payloads and asserts the stored row carries none.
  → **`apps/api/test/audit-pii-free-generalized.spec.ts`** — `REPRESENTATIVE` (35 catalogs),
  `poisonedNewValue()`, `assertNoForbiddenKey()` recursive check via the live `AuditRecorder.record`.
- [x] **FR-006** `scripts/security-gate.mjs` runs `pnpm audit` (advisory + allowlist, hard-fail
  only on new high/critical), a diff secret-scan (curated regex + fixture allowlist), and the PII
  backstop spec.
  → **`scripts/security-gate.mjs`** (`checkAudit` + `KNOWN_ADVISORIES`, `checkSecrets` +
  `SECRET_PATTERNS` + `scripts/secret-scan-allow.txt`, `checkPiiSpec`) — single PASS/FAIL,
  `process.exit(ok ? 0 : 1)`.
- [x] **FR-007** Root `package.json` exposes `gate:security` and `gate`; CLAUDE.md documents the
  gates.
  → root **`package.json`** (`"gate:security": "node scripts/security-gate.mjs"`,
  `"gate": "pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build && pnpm gate:security"`)
  + the **CLAUDE.md** "Continuous quality/trust gates (041)" section.
- [x] **FR-008** Each gate is accompanied by evidence it fails on a real violation (red fixture
  proven then removed/skipped).
  → red-fixture proofs recorded in the 041 implementation evidence and referenced in each gate's
  header comment (a11y: stripped label/alt → `label`/`image-alt`; matrix: leaky probe row → fail;
  PII: direct `repository.create` bypass → leak; secret scan: planted `AKIA`/`rzp_` → non-zero exit).

## Success Criteria → proof

- [x] **SC-001** (FR-001/002) The three participant surfaces produce zero WCAG-AA structural
  violations; the gate fails when a label/alt is removed.
  → the three `*.a11y.test.tsx` (green) + the strip-label/alt red proof (FR-008).
- [x] **SC-002** (FR-003/004) Every matrix row: cross-org 404+NOT_FOUND; own-org 200; a leaky probe
  row fails.
  → **`tenant-isolation-matrix.spec.ts`** (`describe('tenant-isolation matrix (041, SC-002)')`,
  both `it.each` loops) + the leaky-probe red proof.
- [x] **SC-003** (FR-005) Every registered audit catalog has at least one action proven to scrub
  forbidden keys.
  → **`audit-pii-free-generalized.spec.ts`** (`describe('audit PII-free generalized (041, SC-003)')`)
  + the coverage guard `expect(REPRESENTATIVE.length).toBe(35)`.
- [x] **SC-004** (FR-006) A planted secret fails `security-gate.mjs`; a clean tree passes;
  dependency advisories are surfaced.
  → **`scripts/security-gate.mjs`** (`checkSecrets` non-zero on a non-allowlisted match; `checkAudit`
  prints every high/critical with `[known/allowlisted]`/`[NEW]`) + the planted-secret red proof.
- [x] **SC-005** (FR-007) `pnpm gate` runs the full chain incl. security gate; docs reflect it.
  → root **`package.json`** `gate` script + **CLAUDE.md** Commands/gates sections.

## Cross-cutting safety invariants (the loudly-named tests)

| Invariant | Test (real file) | Loudly-named assertion |
| --- | --- | --- |
| A11y zero-violations, fails on a real break | `apps/web/src/pages/join/join.a11y.test.tsx` (+ consent-dialog, waiting) | *"the OPEN participant join form has no WCAG 2.2 AA structural violations"* |
| Uniform tenant isolation (cross-org 404), non-trivial | `apps/api/test/tenant-isolation-matrix.spec.ts` | *"%s: org A token on org B's path → 404 NOT_FOUND"* + *"positive control … → 200 (matrix is not trivially-404)"* |
| Audit PII-free across every catalog, with drift guard | `apps/api/test/audit-pii-free-generalized.spec.ts` | *"%s: a poisoned payload is scrubbed of every forbidden key through the recorder"* + *"every registered catalog has a representative row (coverage guard)"* |
| Security regression (new advisory / secret / PII) | `scripts/security-gate.mjs` | `security-gate PASS` / `security-gate FAIL` + `process.exit(ok ? 0 : 1)` |

These sit ON TOP of, and do not replace, the 22 per-feature `*-tenant-isolation.spec.ts` suites and
the per-feature audit-catalog/coverage specs.

## Out-of-scope confirmations (shipped as deferred, per spec)

- [x] Real-browser / color-contrast a11y — deferred (jsdom limitation; `color-contrast` disabled in
  `a11y.ts`; Playwright + axe follow-up).
- [x] Admin-surface a11y — deferred. **As shipped:** `apps/admin/src/test/a11y.ts` does NOT exist,
  no admin `*.a11y.test.tsx`, `axe-core` not in `apps/admin/package.json` (T003 "else defer"). The
  shipped a11y coverage is the three `apps/web` participant surfaces only.
- [x] GitHub Actions CI / pre-commit hook — deferred (no `.github` or husky exists; `pnpm gate` is
  the local merge chain).
- [x] Value-side PII proof (free-text, not keys) — deferred (by-construction in typed builders;
  static-read follow-up). The shipped spec proves the **key** scrub.

## Notes / discrepancies (spec vs shipped)

- **Matrix breadth:** spec FR-003 and tasks T009 list ~13 representative domains; the shipped
  `ISOLATION_MATRIX` is broader — **21 rows** (adds matters, courses, interop, booking, clinical,
  rights, breach, legal). The `members` row resolves to `/orgs/{orgId}/members` (the spec's generic
  "members" domain). Shipped > spec; documented as the real surface.
- **PII catalog count:** the generalized spec covers **35** catalogs with a hard coverage guard
  (`REPRESENTATIVE.length === 35`) — the concrete count is fixed in code, not the spec.
- **CLAUDE.md mention of `apps/admin/src/test/a11y.ts`:** the project-instructions snippet references
  an admin a11y helper, but it is not present in the merged tree (the admin a11y gate is the deferred
  T003). Recorded here for accuracy; the shipped gates are web-only for a11y.
