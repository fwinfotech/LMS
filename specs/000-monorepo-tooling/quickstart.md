# Quickstart: Monorepo & Tooling

**Feature ID:** `000-monorepo-tooling`

How to run and verify this foundation. Everything here is green on the empty skeleton.

## Prerequisites

- Node.js 24 (`.nvmrc` → `nvm use`).
- pnpm (the version pinned in root `package.json` `packageManager`).

## Install & run the gate

```bash
pnpm install
# the single command CI runs (and your local gate):
pnpm turbo run typecheck lint build && pnpm test && pnpm test:integration && pnpm test:invariants:gate
# or the shorthand:
pnpm gate
```

Expected on the empty skeleton:

- `typecheck` / `lint` / `build` — green (no type errors; ESLint passes; Turbo caches warm runs).
- `pnpm test` — runs the `unit` project; the config self-tests pass.
- `pnpm test:integration` — green (no integration tests yet; `--passWithNoTests`).
- `pnpm test:invariants:gate` — green-and-empty; the `invariants` project is discoverable so Art-II
  suites (011/015/018/020/009) fail closed once added.

## Verify the foundation

| Check | Command / file |
|---|---|
| Workspace resolves | `pnpm install` succeeds; `pnpm -r exec true` runs in every package |
| Strict TS is on | `packages/config-typescript/base.json` has `strict` + all Art. XVII flags |
| `any` is forbidden | ESLint self-test: `pnpm vitest run packages/config-eslint/index.test.ts` |
| Vitest preset wired | Vitest self-test: `pnpm vitest run packages/config-vitest/index.test.ts` |
| Turbo task graph | `turbo.json` tasks have `dependsOn: ^build` + correct `outputs` |
| Gate ordering | `.github/workflows/ci.yml` runs typecheck/lint/build → unit → integration → invariants |
| Secrets out of repo | `.env` / `.env.*` gitignored; only `.env.example` tracked |

## Formatting & hooks

```bash
pnpm format        # prettier --write .
pnpm format:check  # CI-safe check
# pre-commit hook (simple-git-hooks) runs `pnpm lint-staged` on staged files; installed by `prepare`.
```

## Adding a new workspace (so later slices drop in cleanly)

1. Create `apps/<name>` or `packages/<name>` (it is matched by the `pnpm-workspace.yaml` globs).
2. Add a `package.json`: name `@repo/<name>` (packages) or `@lumen/<name>` app name, `private: true`,
   `type: module`, and `typecheck` / `lint` / `build` / `test` scripts so Turbo picks it up.
3. Add a `tsconfig.json` extending the right base: `@repo/config-typescript/base.json` (libs),
   `node.json` (api/worker), or `react.json` (web/admin).
4. Extend `@repo/config-eslint` in an `eslint.config.js` and spread `@repo/config-vitest`'s preset.
5. Re-run `pnpm gate` — the new workspace is now part of the graph and the gate.
