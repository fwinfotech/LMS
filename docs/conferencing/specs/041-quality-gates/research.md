# Phase 0 Research: Continuous Quality & Trust Verification Gates (041)

This feature is **test + repo-script infrastructure**, so the "research" is the set of design
decisions actually taken to make three constitutional guarantees — accessibility (Article IX),
tenant isolation (Article VII), audit PII-freeness (Article XIV) — **continuously enforced** rather
than per-feature-rediscovered, plus a security regression script. Each decision below is grounded in
the merged code ([plan.md](./plan.md) + the shipped files) with its rationale and the rejected
alternative. There is no runtime/module/schema decision to make (no module, controller, DTO, port,
cron, migration, or audit action — confirmed in [data-model.md](./data-model.md)).

Conventions reused from the existing harness (so they are not rediscovered):

- The repo's quality gate today is the documented chain `pnpm -r typecheck && lint && test && build`
  (root `package.json`). There is **no `turbo.json`, no `.github` CI, no husky**. 041 extends the
  chain in-place (adds `pnpm gate` + `pnpm gate:security`) and does NOT introduce CI (a flagged
  follow-up).
- The frontend test stack is Vitest 4 (jsdom) + `@testing-library/react` + the typed `openapi-msw`
  server (`apps/web/src/test/msw`) + `renderPage` (`apps/web/src/test/render`). The API stack is
  Vitest (node/swc) + the NestJS harness in `apps/api/test/helpers.ts` (`createHarness`,
  `createOrgWithOwner`, `api`).
- Audit emission is a typed `*-events.ts` constructor → a `*_ACTIONS` registry in
  `@repo/shared/src/audit.ts` → `AuditRecorder.KNOWN_ACTIONS` allowlist; the recorder scrubs a
  `FORBIDDEN_KEY` set before hashing/writing the row (`apps/api/src/audit/audit-recorder.service.ts`).
- The `@OrgScoped` guard (`apps/api/src/.../permissions.guard.ts`) returns **404 `NOT_FOUND`** (not
  403) for a foreign org id — indistinguishable from nonexistent (Article VII / FR-010).

---

## R1 — Reuse the existing test harnesses; do NOT add a module — resolves "no runtime feature"

**Decision.** Every gate is a `*.test.{ts,tsx}` (web) / `*.spec.ts` (api) plus one Node script
(`scripts/security-gate.mjs`). They piggyback the existing Vitest include globs and helpers —
`renderPage` + the `openapi-msw` server for a11y, `createHarness`/`createOrgWithOwner`/`api` for the
isolation matrix, and `AuditRecorder` + the `@repo/shared` catalogs for the PII spec. No NestJS
module, controller, DTO, schema, migration, audit action, RBAC permission, env flag, cron, or
api-client regen is introduced.

**Rationale.** The guarantees being verified already exist in the product; 041's job is to make
them *continuously* checked, not to add behavior. Building on the existing harness keeps the gates
zero-surface and means they run inside the standard `pnpm -r test` with no new wiring.

**Alternative rejected.** A dedicated "quality" module / service / DB-backed gate registry — rejected:
it would add runtime surface (and its own tenant/audit obligations) for what is purely CI-time
verification, and would itself need a gate.

---

## R2 — axe-core directly, NOT jest-axe — resolves the a11y matcher choice

**Decision.** A thin, vitest-native `expectNoA11yViolations(container)` in `apps/web/src/test/a11y.ts`
wraps `axe.run(container, …)` and **throws** an `Error` listing each failing rule id + the offending
node target on any violation; a clean surface returns silently. It is imported and called directly
in each `*.a11y.test.tsx` (no custom matcher registration).

**Rationale.** `jest-axe` couples to jest's `expect.extend` and pulls a jest dependency into a Vitest
project (Article XX — keep one mock/test layer in our control). A plain throwing async helper keeps
the matcher in our own code, integrates with any `it()`, and produces a readable rule-id + target
report.

**Alternative rejected.** `jest-axe` / `@axe-core/react` runtime overlay — rejected: the former adds
a jest coupling, the latter is a dev-runtime console reporter, not a hard test gate.

---

## R3 — WCAG 2.2 AA structural ruleset; color-contrast disabled in jsdom — resolves the a11y scope

**Decision.** `expectNoA11yViolations` runs `runOnly: { type: 'tag', values:
['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] }` with `rules: { 'color-contrast': { enabled:
false } }` and `resultTypes: ['violations']`. So labels, alt text, roles/names, landmark/heading
structure, and aria validity ARE enforced; color contrast is NOT.

**Rationale.** jsdom has no layout engine, so it cannot compute rendered color contrast — leaving
the rule on would produce false negatives/positives. Disabling exactly one rule keeps every
structurally-computable WCAG 2.2 AA check live. Real-browser contrast is a flagged follow-up
(Playwright + axe), explicit in the spec Out of Scope.

**Alternative rejected.** Running the full default ruleset in jsdom (contrast included) — rejected:
unreliable in a layout-less DOM. Dropping contrast entirely from scope rather than flagging it —
rejected: it is real coverage, just owed to a browser runtime.

---

## R4 — A11y on participant ENTRY surfaces, reusing the existing MSW handlers — resolves a11y coverage

**Decision.** Gate the three surfaces a participant actually lands on before media: **JoinPage**
(OPEN join form + ENDED refusal alert), **ConsentDialog** (role=dialog/aria-modal), **WaitingPage**
(WAITING live region + ADMITTED state). Each test reuses the existing `openapi-msw` handlers from the
matching feature test (`resolveAs('PARTICIPANT','OPEN')`, the consent `item()`/required handler, the
lobby `testArrivalSelf` arrivals handlers) and `renderPage` — no new mock layer (Article XX). Each
test **awaits the settled DOM** (e.g. `await screen.findByLabelText(…)`) before scanning so axe sees
the resolved surface, not a loading skeleton.

**Rationale.** Participant entry is the highest-stakes, assistive-tech-critical path (a person with
AT needs joining a meeting). Reusing the per-feature MSW handlers means the gate scans the SAME
rendered output the feature tests exercise, with zero duplicated mock state.

**Alternative rejected.** A11y over admin/host surfaces in this slice — deferred (spec Out of Scope);
synthetic fixture DOM instead of the real components — rejected: would not catch a regression in the
actual rendered page.

---

## R5 — The tenant-isolation MATRIX is DATA, not code — resolves the cross-cutting isolation backstop

**Decision.** `apps/api/test/tenant-isolation-matrix.spec.ts` exports a declarative
`ISOLATION_MATRIX` — one representative org-scoped `GET` per domain (21 rows: admin, billing,
integrations, members, audit, analytics, files, recordings, consent, notifications, attendance,
meetings, branding, matters, courses, interop, booking, clinical, rights, breach, legal). Two
`it.each` loops over the table: (a) org A's token on org B's path → `404` + `body.code ===
'NOT_FOUND'`; (b) a **positive control** — org B's token on its own path → `200` — so the matrix can
never pass by `404`-ing everything. Adding a new org-scoped surface is **one row**, not a new spec
file. This matrix is the cross-cutting backstop ON TOP of the 22 per-feature
`*-tenant-isolation.spec.ts` suites (which stay).

**Rationale.** Encoding coverage as a table makes it trivially extensible and self-documenting, and
the positive control closes the "vacuously green" hole (a guard mis-wired to always-404 would still
fail the own-org check). The 22 per-feature suites cover depth; this matrix proves the guarantee
holds *uniformly* across the whole org-scoped surface.

**Alternative rejected.** A new per-feature isolation spec for each domain (and nothing cross-cutting)
— rejected: it already exists (the 22 suites) and rediscovers the same property; a single matrix is
the missing uniform backstop. A cross-org check without a positive control — rejected: could pass by
404-ing everything.

---

## R6 — Generalize the audit PII-free scrub to EVERY catalog — resolves the audit-XIV backstop

**Decision.** `apps/api/test/audit-pii-free-generalized.spec.ts` declares a `REPRESENTATIVE` table —
one representative action (the first in each catalog, `*_ACTIONS[0]`) for **all 35** registered
`*_ACTIONS` catalogs imported from `@repo/shared`. For each, it `record()`s a `newValue` deliberately
**poisoned** with every forbidden key (`password`/`secret`/`token`/`sessionId`/`credential`/
`recovery`/`cookie`, plus a nested `token`) carrying PII-shaped values, reads the stored
`AuditEvent` row, and recursively asserts no forbidden key survived — while a safe scalar
(`outcome:'OK'`) DOES survive (proving keys are stripped, not the whole payload). A **coverage
guard** (`expect(REPRESENTATIVE.length).toBe(35)`) makes the count drift loudly if a catalog is
added without a representative row.

**Rationale.** The existing `audit-taxonomy-and-scrub.spec` proves the scrub for ONE action; this
generalizes the Article XIV guarantee so every catalog has at least one action proven to scrub
forbidden keys *through the live recorder*. Driving it through `AuditRecorder.record()` (not a direct
repository write) means it tests the real scrub path the app uses.

**Alternative rejected.** Asserting the scrub against a synthetic payload bypassing the recorder —
rejected: would not exercise the live `FORBIDDEN_KEY` path (the red proof for exactly that bypass is
recorded in the implementation evidence). Proving the value side (free-text PII, not keys) — deferred
(spec Out of Scope: by-construction in the typed builders; a static-read follow-up).

---

## R7 — The security gate is "advisory where it must be, hard where it can be" — resolves the regression check posture

**Decision.** `scripts/security-gate.mjs` runs three checks with one PASS/FAIL summary and a
non-zero exit on any hard failure:
- **(a) Dependency audit** — `pnpm audit --audit-level=high --json`, parsed for high/critical
  advisories. ALL are surfaced (logged), but the gate hard-fails ONLY on a high/critical advisory id
  NOT in the curated `KNOWN_ADVISORIES` set (the five pre-existing transitive/upstream-unfixable ids
  — `ws`, `multer`, three `undici` — present before this gate). A **new** id → hard fail.
- **(b) Secret scan** — over the working-tree diff vs `HEAD`, the staged diff, AND untracked file
  contents, matching a curated `SECRET_PATTERNS` set (AWS access-key id / secret, Razorpay
  live/test + `RAZORPAY*_SECRET` assignment, `RECORDING_ENC_KEY` assignment, PEM private keys, a
  generic `api_key/secret/client_secret/access_token = "…"` assignment). A line containing a literal
  from `scripts/secret-scan-allow.txt` (known fixtures/docs) is exempt. Any non-allowlisted match →
  hard fail.
- **(c) PII backstop** — shells the generalized audit-PII spec (`vitest run
  test/audit-pii-free-generalized.spec.ts --no-file-parallelism`) so the gate fails if the audit
  scrub regresses.

**Rationale.** A transitive advisory with no upstream fix must not block every merge forever, but a
*newly introduced* one must — hence the curated allowlist + "new = fail". Secrets are a hard stop
with a tight, line-literal escape hatch (the only fixture exemption is the canonical AWS docs
example used as a poison value in the PII spec). Re-running the PII spec inside the security gate
ties the Article XIV backstop into the security posture.

**Alternative rejected.** Hard-failing on ALL advisories — rejected: would block on unfixable
upstream transitives. A free-form regex allowlist for secrets — rejected: the line-literal allowlist
is tighter and auditable. A third-party secret scanner (gitleaks/trufflehog) as a hard dependency —
rejected: a small curated regex set keeps the gate dependency-free and in our control.

---

## R8 — Every gate is proven RED — resolves "the gate must fail on a real violation" (FR-008)

**Decision.** Each gate ships with a documented red-fixture proof (a real violation that made the
gate fail, captured as evidence, then removed or kept as a skipped documentation marker):
- **a11y:** stripping the input `<label htmlFor>` / `img alt` made axe throw (`label` / `image-alt`).
- **isolation:** a deliberately mis-scoped/leaky probe row made the matrix FAIL, then removed.
- **audit PII:** a direct `repository.create()` bypassing the scrub leaked the forbidden key, then
  only the through-recorder green path shipped.
- **secret scan:** a planted `AKIA…` / Razorpay-shaped string in a tracked/untracked file made
  `security-gate.mjs` exit non-zero; removing it returned exit 0.

The shipped tree keeps only the GREEN paths; the red evidence lives in the 041 implementation
report.

**Rationale.** A gate that has never been observed to fail on a real violation is potentially
vacuous (a no-op that is always green). Proving each one red once guarantees it is a real guard, not
decoration (Article XV).

**Alternative rejected.** Trusting the gates are correct by inspection — rejected: a mis-wired
matcher/selector silently passes; only an observed failure proves non-vacuity. Keeping the red
fixtures checked in — rejected: they would themselves fail the gate (that is the point), so they are
removed after the evidence is recorded.

---

## R9 — No request-scope / cycle traps; CI deferred — resolves the wiring posture

**Decision.** No request-scoped providers (`TenantPrismaService`/`RequestActor`) are introduced; the
matrix uses the public `api()` helper with real owner tokens, hitting the existing request-scoped
stack unchanged. No `@Global` registry, no `onModuleInit` self-registration, no new providers at
all → no dependency cycle risk. `pnpm gate` runs the full chain (`typecheck && lint && test && build
&& gate:security`) locally; a GitHub Actions workflow / pre-commit hook is explicitly deferred (no
`.github` or husky exists).

**Rationale.** The gates are verification, not new wiring; keeping them out of the DI graph means
zero risk to the running app. Local `pnpm gate` is sufficient for the slice; CI is an orthogonal
follow-up that wraps the same script.

**Alternative rejected.** Adding a CI workflow in this slice — rejected (spec Out of Scope: no
`.github`/husky exists; flagged follow-up). A pre-commit hook running the full gate — rejected:
too slow for every commit; the gate is a pre-merge/CI concern.
