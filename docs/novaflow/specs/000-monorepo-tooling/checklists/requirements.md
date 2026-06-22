# Requirements Quality Checklist: Monorepo Toolchain — Turborepo + pnpm + Strict TS + Vitest Gate

**Purpose**: Unit-test the REQUIREMENTS for feature 000-monorepo-tooling — are they complete, clear, consistent, measurable, and do they cover the scenarios/edge cases — independent of whether the code already exists (as-built).
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

**Note**: This checklist evaluates the quality of the requirements themselves (spec.md, supported by plan.md/tasks.md), not the behavior of the implementation. A checked item means the spec already satisfies the quality question; an unchecked item flags a genuine gap/ambiguity/conflict to resolve.

## Requirement Completeness

- [x] CHK001 Are all four toolchain pillars (pnpm workspace, Turbo task graph, strict TS, Vitest gate) each backed by at least one functional requirement? [Completeness, Spec FR-001/FR-003/FR-005/FR-007]
- [x] CHK002 Is the root package's identity fully specified (private, ESM type, pinned package manager, Node engine)? [Completeness, Spec FR-002]
- [x] CHK003 Are the exact root scripts the workspace must expose enumerated (typecheck, lint, lint:fix, build, test, test:unit, test:integration, test:invariants:gate, gate)? [Completeness, Spec FR-004/FR-010/FR-011]
- [x] CHK004 Is the empty-workspace acceptance condition (full gate green with zero packages) stated as a requirement, not only as narrative? [Completeness, Spec FR-016]
- [x] CHK005 Is the source-resolving alias requirement (`@novaflow/*` → `packages/*/src/index.ts`) defined for both type-check and test runtimes? [Completeness, Spec FR-006/FR-008]
- [ ] CHK006 Are requirements defined for the CI environment that runs the gate (which CI runner, OS matrix, caching of `.turbo`/pnpm store), or is "CI" left as an unscoped actor? [Gap]
- [ ] CHK007 Is there a requirement governing how the pinned tool versions are kept current and what triggers a version bump (renovate policy, lockfile drift detection), or is version maintenance unspecified? [Gap]
- [ ] CHK008 Are requirements stated for the Turbo `test` task and its relationship to the `gate` script, given `turbo.json` declares `test` but the gate invokes Vitest directly (is `turbo run test` ever used)? [Gap, Spec FR-003/FR-011]
- [ ] CHK009 Is the expected behavior of `pnpm format`/Prettier-as-a-gate-stage specified — is formatting checked in the gate, or only available via lint:fix? [Gap, Spec FR-013]

## Requirement Clarity

- [x] CHK010 Is "the gate is hard" given a precise, mechanical definition (exact command sequence and fail-fast non-zero semantics) rather than left qualitative? [Clarity, Spec FR-011]
- [x] CHK011 Are the three Vitest suites disambiguated by an explicit, quantifiable rule (filename-convention globs `*.unit.test.ts`/`*.integration.test.ts`/`*.invariant.test.ts` under `{packages,apps}/*/src/**`)? [Clarity, Spec FR-007]
- [x] CHK012 Is "strict TypeScript" expanded into the concrete enumerated compiler flags rather than the vague word "strict"? [Clarity, Spec FR-005]
- [x] CHK013 Is the `^build` ordering guarantee phrased unambiguously (dependencies build before dependents) with the dependency edge named? [Clarity, Spec FR-003]
- [ ] CHK014 Is "every command exits 0" for the empty workspace defined precisely enough to distinguish a true clean run from a misconfigured pass (e.g., does `passWithNoTests` masking a missing-glob bug count as green)? [Ambiguity, Spec FR-016]
- [ ] CHK015 Is the invariant-suffix convention unambiguous about the singular `*.invariant.test.ts` vs the plural project name `invariants` so authors do not mis-name files (`*.invariants.test.ts`)? [Ambiguity, Spec FR-009]
- [ ] CHK016 Is "the root dev-toolchain" exhaustively bounded, or could "etc." style phrasing leave the required dependency set open to interpretation across spec vs plan vs tasks? [Ambiguity, Spec FR-015]

## Requirement Consistency

- [x] CHK017 Does the gate sequence in FR-011 match the Development Workflow gate the constitution names (typecheck + lint + build, then unit + integration + invariants)? [Consistency, Spec FR-011]
- [x] CHK018 Do the Vitest project globs in FR-007 and the alias mapping in FR-006/FR-008 agree on resolving to `src` (no compiled artifact), with no contradiction between type-check and test resolution? [Consistency, Spec FR-006/FR-007/FR-008]
- [x] CHK019 Are the `--no-file-parallelism` flags applied consistently across the gate stages and the standalone scripts (FR-010 vs FR-011) so behavior does not silently differ? [Consistency, Spec FR-010/FR-011]
- [ ] CHK020 Is the scope boundary consistent across spec/plan/tasks regarding what is explicitly OUT of scope (the `@novaflow/database/testing` alias, jsdom, RTL cleanup added later), so a reader does not conflate as-built with current `main`? [Consistency, Spec Assumptions]
- [ ] CHK021 Do FR-005's flag list and the plan/tasks flag lists agree exactly (e.g., `lib`, `moduleDetection`, `skipLibCheck`, `types: []` appear in tasks T007 but are not all enumerated in FR-005)? [Conflict, Spec FR-005]

## Acceptance Criteria Quality

- [x] CHK022 Is each P1 story given an Independent Test that is concrete and runnable (explicit commands and expected exit behavior)? [Acceptance, Spec US1/US2/US3]
- [x] CHK023 Are the Success Criteria measurable with explicit targets (exit 0, 100% of packages, 100% of runs) rather than subjective adjectives? [Acceptance, Spec SC-001..SC-006]
- [x] CHK024 Does at least one acceptance criterion assert the NEGATIVE/failure path (a failing `*.invariant.test.ts` or a type/lint/build error makes `pnpm gate` exit non-zero), not only the happy path? [Acceptance, Spec SC-004 / US3 scenario 5]
- [ ] CHK025 Are the Success Criteria free of implementation leakage, or do they bake in tool names (Turbo, `vite-tsconfig-paths`) such that a measurable outcome can only be read as an implementation check? [Ambiguity, Spec SC-003/SC-005]
- [ ] CHK026 Is there a measurable acceptance criterion for caching effectiveness (e.g., a second `turbo run build` on unchanged inputs restores `dist/**` from cache / reports FULL TURBO), or is cache-restore only asserted qualitatively? [Gap, Spec SC-005]

## Scenario Coverage

- [x] CHK027 Is the multi-package ordering scenario (B depends on A) covered as an explicit acceptance scenario, not just an edge case? [Coverage, Spec US1 scenario 3]
- [x] CHK028 Is the source-resolving-test scenario (a test importing a not-yet-built `@novaflow/<pkg>`) covered? [Coverage, Spec US3 scenario 3 / Edge Cases]
- [x] CHK029 Is the lint auto-fix scenario (unsorted imports auto-sorted by `lint:fix`) covered with its expected outcome? [Coverage, Spec US4 scenario 2]
- [ ] CHK030 Is the "fresh clone on a new machine / cold cache" scenario covered as a requirement (first-ever `pnpm install` + `pnpm gate` succeeds with no warm `.turbo` or pnpm store)? [Gap]

## Edge Case Coverage

- [x] CHK031 Is the zero-package empty-workspace edge case (clean 0-package Turbo run + `passWithNoTests`) explicitly enumerated? [Edge Case, Spec Edge Cases / FR-016]
- [x] CHK032 Is the `esbuild` native postinstall edge case (pnpm deny-by-default build scripts) addressed with an explicit allow-list requirement? [Edge Case, Spec FR-014]
- [x] CHK033 Is the config-files-using-`console`/`process` edge case handled by a stated requirement (ESLint override for `**/*.config.{js,ts}`)? [Edge Case, Spec Edge Cases]
- [x] CHK034 Is the "lint must never touch build artifacts" edge case covered by an explicit ignore set (`dist`, `node_modules`, `.turbo`, `coverage`, `*.tsbuildinfo`)? [Edge Case, Spec FR-012]
- [ ] CHK035 Are edge cases defined for an offline / registry-unreachable `pnpm install`, or a corrupted/out-of-date lockfile (`--frozen-lockfile` mismatch in CI), since the lockfile is a named artifact? [Gap]
- [ ] CHK036 Is the Node-version-mismatch edge case specified (what happens when a dev/CI runs Node < 20 despite `engines.node >=20` — warning vs hard failure)? [Gap, Spec FR-002]

## Non-Functional Requirements

- [x] CHK037 Are determinism/reproducibility requirements captured (pinned package manager `pnpm@11.5.2` + committed lockfile + single strict tsconfig baseline) so builds are repeatable across machines/CI? [NFR, Spec FR-002/SC-002]
- [ ] CHK038 Given the constitution mandates structured logging and a metrics surface for shippable services, is it explicitly stated as a non-requirement here (this feature ships no service), or is the N/A left implicit? [NFR, Constitution Observability]
- [ ] CHK039 Are constitution NFRs that this feature ENFORCES rather than implements (tenancy isolation, authz RBAC, idempotency, append-only, `{data,meta}` error envelope) documented as "checked by the gate, not implemented here" so later features cannot assume 000 covered them? [Gap, Constitution Articles II/III/VI/V/IX]
- [ ] CHK040 Is there a performance/ergonomics NFR with a measurable bound for gate runtime (e.g., empty-workspace gate completes within N seconds), or is "ergonomics" left unquantified? [Ambiguity, Plan Performance Goals]

## Dependencies & Assumptions

- [x] CHK041 Is the assumption that this feature ships NO invariant test of its own (it creates the `invariants` project + gate wiring as the trust spine) stated explicitly and reconciled with the constitution's "every feature ships an invariant test" rule? [Assumption, Spec Assumptions / FR-009]
- [x] CHK042 Are the inherited-from-constitution decisions (locked stack: strict TS, pnpm+Turbo, the three Vitest projects) called out as inherited rather than re-decided here? [Assumption, Spec Assumptions]
- [x] CHK043 Is the assumption that the first product packages arrive later and inherit this config unchanged stated, so out-of-scope additions are not expected in 000? [Assumption, Spec Assumptions]
- [ ] CHK044 Is the assumption "Node >=20 is available in dev and CI" backed by any enforcement requirement, or is it an unverified environmental assumption? [Assumption, Spec Assumptions / FR-002]

## Ambiguities & Conflicts

- [x] CHK045 Is the as-built/current-`main` divergence (single alias + `*.test.ts`-only globs here vs the extra alias/jsdom/RTL on `main`) explicitly flagged so the spec is not read against the wrong code? [Ambiguity resolved, Spec Assumptions]
- [ ] CHK046 Does the spec leave any conflict between FR-007's node-only `environment: 'node'` requirement and the later-added browser/jsdom needs, or is the node-only boundary unambiguously scoped to this feature? [Conflict, Spec FR-007/Assumptions]
- [ ] CHK047 Is it unambiguous whether `lint` truly has no ordering dependency (`turbo.json` `lint: {}`) versus `typecheck`/`build` needing `^build`, so a reader does not assume lint also needs upstream declarations? [Ambiguity, Spec FR-003]

## Notes

- Check items off as the spec is amended to satisfy each quality question.
- Unchecked items are candidate inputs for a clarify/verify pass; most are scope or environmental gaps that are arguably acceptable for an as-built foundation feature but are documented here so they are explicit, not assumed.
