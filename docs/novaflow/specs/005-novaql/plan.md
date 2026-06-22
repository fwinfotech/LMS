# Implementation Plan: NovaQL — Declarative Query Language over the Graph

**Branch**: `005-novaql` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-novaql/spec.md`

## Summary

Build `@novaflow/novaql`: a declarative, text-based query language over the NovaFlow graph (PRD §6.1),
implemented as a clean four-stage pipeline inside a single new package, with no infrastructure dependency
in the language core:

1. **Lexer** (`lexer.ts`) — tokenizes a query string with 1-based line/column tracking. Every lexical
   failure (unexpected character, unterminated string) throws a `ParseError` carrying the precise position.
2. **Parser** (`parser.ts`) — a recursive-descent parser producing a typed `Query` AST (`ast.ts`): a source
   type, filter predicates over eight operators (`eq`/`ne`/`gt`/`gte`/`lt`/`lte`/`in`/`contains`), `sort`,
   `limit`, `aggregate` (`count`/`sum`, optional `by`), `render`, single-hop traversal `->edge->[type]`, and
   the `me()`/`now()` context calls. Every parse failure is a `ParseError` with a precise line/column.
3. **Planner** (`planner.ts`) — compiles the AST to a single fully parameterized SQL string over the `nodes`
   table. **Field names AND values are both bound as parameters** (`properties->>$k`, `$n`) — never
   string-interpolated — so NovaQL is injection-safe even though field names come from user input. Numeric
   property comparisons cast to `numeric`; `in` → `ANY`; `contains` → `ILIKE`; `me()`/`now()` resolve from
   the query context; the query is always scoped to `workspace_id`/`type`/`deleted IS NULL`.
4. **Executor** (`executor.ts`) — runs the planned SQL against Postgres in one round trip and maps rows to
   typed `GraphNode`s (or returns aggregate rows). Single-hop traversals are resolved after the base query
   via the existing graph-core `PgEdgeRepository.outgoing` / `PgNodeRepository.findById` (multi-hop recursive
   planning is a noted follow-up).

**Technical approach**: one new leaf package `packages/novaql`. The lexer, parser, planner, and AST are
**pure** (depend only on `@novaflow/shared-kernel` for `ParseError`/`Clock`); only the executor touches
infrastructure, reusing `@novaflow/database` (`Pool`) and `@novaflow/graph-core` repositories — no new
persistence logic and no migration. The named safety invariant — **NEVER-500** — is proven by a dedicated
invariant test (`parser-errors.invariant.test.ts`) that feeds 20 malformed queries through `parse` and
asserts each yields a `ParseError` with `httpStatus === 422` and a 1-based line/column, while a valid query
does not throw.

## Technical Context

**Language/Version**: TypeScript (strict) targeting Node 20 (`tsup` `target: 'node20'`), per the locked
stack. The language core (lexer/parser/planner/AST) is environment-agnostic; only the executor binds to a
Postgres `Pool`.

**Primary Dependencies**: `@novaflow/shared-kernel` (`ParseError` → `PARSE_ERROR`/`httpStatus 422` carrying
`line`/`column`; `Clock`/`systemClock` for `now()`); `@novaflow/graph-core` (`GraphNode`, `PgNodeRepository`,
`PgEdgeRepository` for traversal resolution — reused unchanged); `@novaflow/database` (`Pool` type for the
executor). No third-party parser/lexer library — the lexer and recursive-descent parser are hand-written.
Build via `tsup` (ESM, dts, sourcemaps).

**Storage**: PostgreSQL via raw `pg`. Queries compile to `SELECT ... FROM nodes WHERE workspace_id = $1 AND
deleted IS NULL AND type = $n [...]` against the existing `nodes` table (`workspace_id`, `type`, `properties`
jsonb, `created`, `updated`, `deleted`) and its `(workspace_id, type)` + GIN indexes from the database
foundation. **No migration, no schema change, no new persistence logic.** Traversal reads reuse graph-core's
`edges`/`nodes` repositories.

**Testing**: Vitest projects — `unit` (`lexer.unit.test.ts`: tokenization + positions + lexical errors;
`parser.unit.test.ts`: AST shapes for the PRD example, operators/arrays, traversal+aggregate, sort/limit
defaults; `planner.unit.test.ts`: parameterized SQL, `me()`/`now()` resolution, numeric casts, injection
stays bound, grouped count), `integration` (`executor.integration.test.ts`: filter equality, sort+limit,
grouped count, `me()` resolution, single-hop traversal — against `TEST_DATABASE_URL`, skipped cleanly when
unset via `describe.skipIf(!hasTestDb)`), and `invariants` (`parser-errors.invariant.test.ts`: the NEVER-500
named invariant). The commit reports 75 tests green total.

**Target Platform**: Node (the executor runs in the sync-server process); the pure language core is
portable. No browser/mobile surface in this package.

**Project Type**: Library package in the NovaFlow monorepo (`packages/novaql`) — a domain/language package
consumed in-process by higher layers (views, render blocks, a future query route), not an app.

**Performance Goals**: Each base filter/sort/limit/aggregate query is a single indexed SQL round trip; the
planner emits a deterministic `ORDER BY created ASC, id ASC` default and binds a `LIMIT` when given. No
per-feature latency target beyond using the existing `(workspace_id, type)` + GIN indexes. Single-hop
traversal is N edge-repo lookups per source node (an explicitly bounded, single-hop scope; multi-hop is a
noted follow-up).

**Constraints**: NEVER a 500 for bad input — every lexer/parser failure is a typed `ParseError` (422) with a
precise 1-based line/column (Principle IX). Injection-safe — every user-supplied field name and value is a
bound parameter, never interpolated (the core invariant the planner protects). Workspace-scoped — the
planner always emits `workspace_id = $1` from the caller-supplied id and the executor threads the same id
through every traversal call (Principle II). Domain core has no infrastructure dependency (Principle X).

**Scale/Scope**: One new package, four pipeline stages, ~1,000 LOC added across source + tests. No new
package dependency beyond the three internal workspace packages; no migration; no HTTP route.

## Constitution Check

*GATE: re-checked after the design below. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. NovaQL queries the node/edge model directly
  and denormalizes nothing: filters/sort/limit/aggregate read `nodes`, and traversal walks real `edges` via
  the graph-core repository rather than any cached/duplicated relationship. The feature ships a named safety
  invariant — **NEVER-500** — proving a malformed query always degrades to a precise `ParseError`, in
  `packages/novaql/src/parser-errors.invariant.test.ts`. (This is the feature's own named invariant test.)
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. The planner unconditionally prepends
  `workspace_id = ${params.add(workspaceId)}` (bound as `$1`) and `type = $n` to every query's `WHERE`, and
  the executor passes the same caller-supplied `workspaceId` into every `edges.outgoing(...)` and
  `nodes.findById(...)` during traversal. The workspace id comes from the caller, never inferred from the
  query text; soft-deleted nodes are excluded via `deleted IS NULL`. No query can reach another workspace's
  nodes.
- **IX. API & error discipline** — PASS. This is the feature's headline property. Every lexical and syntactic
  failure throws `ParseError` from `@novaflow/shared-kernel`, which carries `code = 'PARSE_ERROR'`,
  `httpStatus = 422`, and the precise 1-based `line`/`column` — the "precise parser errors (line/col), never
  a 500 for bad input" clause of Principle IX, verbatim. The NEVER-500 invariant test asserts this across 20
  malformed inputs and confirms `httpStatus === 422` with positive integer line/column on each.
- **X. Clean / hexagonal architecture** — PASS. The lexer, parser, planner, and AST are pure and
  framework-agnostic — they depend only on `@novaflow/shared-kernel` (`ParseError`, `Clock`). Only the
  executor binds to infrastructure (`Pool`, graph-core repositories), and it does so over the existing
  repository ports rather than reaching into SQL or persistence itself. Strict TypeScript throughout; the
  public surface is a single `index.ts` barrel. NovaQL is a reusable shared package, consumed in-process by
  web/mobile-facing layers, not duplicated per platform.

Not touched by this feature (no gate impact): III Authorization (NovaQL is the language layer; the
authenticated-principal/role gate is enforced by the consuming route, and `me()` simply resolves the
principal already supplied in the query context), IV CRDT correctness, V Temporal/append-only (read-only —
NovaQL issues no writes), VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE — this feature adds no
collaborative ops, no history mutation, no untrusted code execution, and no E2EE-sensitive data path.

## Project Structure

### Documentation (this feature)

```text
specs/005-novaql/
├── spec.md              # Feature spec (this as-built backfill)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ were needed: the grammar is defined inline in `parser.ts`'s
header comment, the AST is the data model in `ast.ts`, and the only storage contract — the `nodes` table —
already exists from the database foundation.)

### Source Code (repository root) — real files from the feature diff

```text
packages/novaql/
├── package.json                              # @novaflow/novaql; deps: database, graph-core, shared-kernel
├── tsconfig.json                             # extends tsconfig.base.json; node types
├── tsup.config.ts                            # ESM build, dts, sourcemaps, target node20
└── src/
    ├── token.ts                              # TokenType union + Token { type, value, line, column }
    ├── ast.ts                                # Query AST: Operator, Literal, Predicate, SortClause,
    │                                          #   Traversal, Aggregate, RenderClause, Query
    ├── context.ts                            # QueryContext { me, now } + makeContext(me, clock)
    ├── lexer.ts                              # tokenize(): 1-based line/col; ParseError on bad input
    ├── parser.ts                             # recursive-descent parse() → Query; type-alias map;
    │                                          #   every failure a precise ParseError
    ├── planner.ts                            # plan(query, workspaceId, ctx) → PlannedQuery;
    │                                          #   ParamList binds field names AND values; numeric casts;
    │                                          #   ANY / ILIKE / IS NULL; aggregate GROUP BY
    ├── executor.ts                           # NovaqlExecutor: run() → NodesResult | AggregateResult;
    │                                          #   single-hop traverse() via graph-core repos
    ├── index.ts                              # public barrel: tokenize, parse, plan, NovaqlExecutor,
    │                                          #   makeContext + AST/result types
    ├── lexer.unit.test.ts                    # tokenization, positions across newlines, lexical errors
    ├── parser.unit.test.ts                   # AST shapes: operators, arrays, traversal, aggregate, sort
    ├── planner.unit.test.ts                  # parameterized SQL, me()/now(), numeric cast, injection bound
    ├── parser-errors.invariant.test.ts       # ★ NEVER-500 named invariant (20 malformed inputs → 422)
    └── executor.integration.test.ts          # DB-backed: filter, sort+limit, count-by, me(), single hop
```

Reused unchanged (no edits in this feature):

```text
packages/shared-kernel/src/errors.ts          # ParseError (PARSE_ERROR / 422 / line / column)
packages/shared-kernel/src/clock.ts            # Clock / systemClock (now())
packages/graph-core/src/...                    # GraphNode, PgNodeRepository, PgEdgeRepository (traversal)
packages/database/src/...                      # Pool type + testing helpers (createTestPool, hasTestDb)
```

**Structure Decision**: A single new leaf package `packages/novaql`. The language core (token / ast /
context / lexer / parser / planner) is pure and depends only on `@novaflow/shared-kernel`; the executor is
the one infrastructure-aware module and reuses `@novaflow/graph-core` repositories and the
`@novaflow/database` `Pool` — adding no new persistence and no migration. This keeps the domain free of
infrastructure (Principle X) and places the injection-safety and NEVER-500 guarantees where they belong: in
the planner and lexer/parser respectively, each backed by tests.

## Complexity Tracking

No constitutional deviations. The feature is a self-contained language pipeline in one new leaf package; it
introduces no new architectural pattern, no migration, no new write path, and no new infrastructure
dependency beyond reusing existing graph-core repositories in the executor. The one deliberate, security-
relevant design choice — binding **field names** as parameters, not just values — is the safe choice (the
unsafe alternative, interpolating identifiers, is the standard injection vector) and is asserted by a planner
unit test; it adds no complexity warranting a Complexity Tracking entry. Complexity Tracking is therefore not
applicable.
