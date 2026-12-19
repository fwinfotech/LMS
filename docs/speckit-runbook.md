# Lumen LMS — SpecKit Runbook

How to build the whole product in auto mode, driven by `docs/lumen-feature-roadmap.md`.

## 0. Prerequisites (do once)
```bash
cd LMS   # the repository root
git init                      # (already done)
specify version               # confirm the /speckit.* command set is current
specify init                  # scaffolds .specify/ (templates, scripts) for the Claude agent
```
Then:
1. Keep `.specify/memory/constitution.md` (already authored, v1.0.0) — or paste it via
   `/speckit.constitution` if you prefer regeneration.
2. Append `scaffold/spec-template-dod-block.md` to `.specify/templates/spec-template.md` so the
   **Definition of Done** (tests, contract, frontend, a11y, tenancy, consent, …) is inherited by
   every spec. This is why the per-feature prompts stay short.
3. Skim `references/*` — `/plan` prompts point to `backend-stack.md`, `frontend-stack.md`,
   `design-system.md`; `architecture.md` and `capability-ids.md` are the deep references.

## 1. Bootstrap (000–005, once, in order)
Foundation slices are **tech**, so they use `/speckit.plan`-style setup only — **no `/speckit.specify`**.
For each `speckit-prompts/bootstrap/00N-*.plan.md`:
```bash
git checkout -b 00N-<name>
```
`/speckit.plan "<paste the bootstrap plan>"` → `/speckit.tasks` → `/speckit.analyze` →
`/speckit.implement` → gate + PR. Order: 000 → 001/002 → 003 → 004 → 005.

## 2. Features (006–032, in roadmap order)
For each feature folder `speckit-prompts/<id>/`:
```bash
git checkout -b <id>
```
1. `/speckit.specify "$(cat speckit-prompts/<id>/specify.md)"`
2. `/speckit.clarify` — answer (skip only where the table says **Path: fast**; fold answers in)
3. `/speckit.plan "$(cat speckit-prompts/<id>/plan.md)"`
4. `/speckit.tasks "One test task per code task (Art. XX); tag tasks with the capability IDs."`
5. `/speckit.analyze` — always review (pre-code checkpoint)
6. `/speckit.implement "Each code task ships with its test; not done until its test passes. Obey the constitution."`
7. **Gate + ship:**
   ```bash
   pnpm turbo run typecheck lint build && pnpm turbo run test:integration && pnpm test:invariants:gate
   ```
   → open one PR titled with the feature ID → merge when `ci.yml` is green → next feature.

## 3. Order, gates & parallelism
- Follow the **Order at a glance** table in the roadmap. Respect `depends on`.
- **Hard gates:** 019 grading, 020 certificates, 029 billing do not start until their named invariant
  suites are green.
- **Critical path:** 015→016/017→018→019→020. **Parallel branches** once Stage 0 is done: 007, 013,
  014, 021, 025, 027, 028 (and 017-authoring). Experience features 030–032 come last.

## 4. Rules to hold to
- One PR per feature, tagged with its ID. Don't batch.
- `test:invariants:gate` (Art. II) runs on every PR.
- CI is the unattended gate; keep the `/speckit.clarify` + `/speckit.analyze` human checkpoints.
- If a `/plan` is too large to review, split the feature and renumber (e.g. 030 → learner-web +
  teacher-web; 019 → auto-grading + manual-grading).
- After each feature: regenerate `@repo/api-client`; tick the §27 production-readiness checklist.
