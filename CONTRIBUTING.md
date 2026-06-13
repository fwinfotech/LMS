# Contributing to Lumen LMS

Development is **spec-driven** (GitHub Spec Kit) and governed by `.specify/memory/constitution.md`.
The constitution supersedes all other practices (Art. I).

## One PR per feature
- Each roadmap slice (`docs/lumen-feature-roadmap.md`) is **one branch and one PR**, titled/tagged
  with its feature ID (e.g. `008-auth-identity-authorization`). **Do not batch features.**
- Branch from the default branch: `git checkout -b <feature-id>`.

## The SpecKit loop (per feature)
1. `/speckit.specify` — paste `speckit-prompts/<id>/specify.md` (tech-agnostic).
2. `/speckit.clarify` — answer (skip only where the roadmap marks **Path: fast**).
3. `/speckit.plan` — paste `speckit-prompts/<id>/plan.md` (tech).
4. `/speckit.tasks` — "one test task per code task (Art. XX); tag tasks with capability IDs."
5. `/speckit.analyze` — always review (pre-code checkpoint).
6. `/speckit.implement` — each code task ships with its test; not done until it passes.
7. **Gate + ship** (below) → open the PR → merge when CI is green.

Foundation slices 000–005 use `/speckit.plan` only (no `/speckit.specify`).

## The gate (must pass locally and in CI)
```bash
pnpm turbo run typecheck lint build && pnpm test && pnpm test:integration && pnpm test:invariants:gate
```
- Strict TypeScript, no `any` (Art. XVII). ESLint + Prettier clean.
- `test:invariants:gate` runs the Article-II safety invariants (see `references/capability-ids.md`).

## Hard gates
Do not start these until their named invariant suites are green:
- **019 grading** — invariants for 015–018.
- **020 certificates** — completion + grading invariants.
- **029 billing** — entitlement port (015) + Idempotency-Key.

## Definition of Done
Every PR satisfies the inherited DoD (`scaffold/spec-template-dod-block.md`) in addition to its own
acceptance scenarios. The PR template restates it.

## Secrets
Never commit secrets. Configure via `.env` (copy from `.env.example`); 001 validates env at boot.
