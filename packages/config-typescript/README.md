# @repo/config-typescript

Shared strict TypeScript configs (Article XVII). Extend one from a workspace `tsconfig.json`:

- `base.json` — strict base with every mandated flag (`noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
  `verbatimModuleSyntax`, `isolatedModules`). `noEmit` for typecheck.
- `node.json` — api/worker (NodeNext + decorators for NestJS).
- `react.json` — web/admin (react-jsx + DOM libs).

```json
{ "extends": "@repo/config-typescript/base.json", "include": ["src"] }
```
