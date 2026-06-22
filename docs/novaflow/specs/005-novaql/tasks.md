# Tasks: NovaQL — Declarative Query Language over the Graph

**Feature Branch**: `005-novaql`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — feature is built and merged to `main`; every task below
reflects work that was performed. All checkboxes are marked complete.

**Input**: Design documents from `/specs/005-novaql/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit/integration
coverage (Vitest projects `unit` / `integration` / `invariants`). The named safety invariant guarding this
feature is **NEVER-500** — a malformed query always yields a precise `ParseError` (line/column, HTTP 422),
never an unhandled crash (constitution Principles I & IX), proven by
`packages/novaql/src/parser-errors.invariant.test.ts`. DB-backed integration tests skip cleanly when
`TEST_DATABASE_URL` is unset.

**Organization**: Tasks are grouped by user story so each story can be implemented, tested, and shipped
independently. US1 (run a query, get nodes back) is the MVP and the foundation; US2 (NEVER-500) is the trust
spine that ships with it; US3 (aggregate + single-hop traversal) layers on top.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffold)

**Purpose**: Stand up the new `@novaflow/novaql` leaf package and confirm the reuse surfaces it depends on.
No migration and no new third-party dependency are introduced.

- [x] T001 Scaffold `packages/novaql` with `package.json` (`@novaflow/novaql`; workspace deps
  `@novaflow/database`, `@novaflow/graph-core`, `@novaflow/shared-kernel`; `typecheck`/`lint`/`build`
  scripts), `tsconfig.json` (extends `tsconfig.base.json`, node types), and `tsup.config.ts` (ESM, dts,
  sourcemaps, `target: 'node20'`).
- [x] T002 [P] Confirm the shared-kernel reuse surface (no edits): `ParseError`
  (`code = 'PARSE_ERROR'`, `httpStatus = 422`, `line`, `column`) and `Clock`/`systemClock` in
  `packages/shared-kernel/src/errors.ts` and `packages/shared-kernel/src/clock.ts`.
- [x] T003 [P] Confirm the graph-core / database reuse surfaces (no edits): `GraphNode`,
  `PgNodeRepository.findById`, `PgEdgeRepository.outgoing` in `packages/graph-core/src`, and the `Pool` type
  + `createTestPool`/`hasTestDb`/`applyMigrations`/`resetDatabase` test helpers in `@novaflow/database`.

---

## Phase 2: Foundational (Token & AST Contracts)

**Purpose**: Define the data contracts that every later stage shares — the token shape (lexer→parser) and the
AST (parser→planner→executor) — plus the context-resolution type. No stage logic begins until these exist.

**⚠️ CRITICAL**: The parser cannot emit, and the planner cannot consume, an AST that does not yet exist.
These types are the shared foundation for all three user stories.

- [x] T004 [P] Define the token contract in `packages/novaql/src/token.ts`: the `TokenType` union
  (`IDENT`, `STRING`, `NUMBER`, `LPAREN`/`RPAREN`/`LBRACE`/`RBRACE`/`LBRACKET`/`RBRACKET`, `COLON`, `COMMA`,
  `ARROW`, `EOF`) and `Token { type, value, line, column }`.
- [x] T005 [P] Define the AST in `packages/novaql/src/ast.ts`: `Operator` (the eight operators), `Literal`
  (string/number/boolean/null/call), `Predicate`, `SortClause`, `Traversal`, `Aggregate`, `RenderClause`,
  and the top-level `Query` (`type`, `filters`, `traversals`, optional `sort`/`limit`/`aggregate`/`render`).
- [x] T006 [P] Define the query context in `packages/novaql/src/context.ts`: `QueryContext { me, now }` and
  `makeContext(me, clock = systemClock)` resolving `now` to the clock's ISO timestamp (Principle X — context
  resolution is pure, clock-injected). (FR-005 partial, FR-014 input.)

**Checkpoint**: Token, AST, and context contracts compile. Lexer, parser, planner, and executor can be built
against them.

---

## Phase 3: User Story 1 - Run a query, get nodes back (Priority: P1) 🎯 MVP

**Goal**: A NovaQL string with filter (eight operators) + sort + limit + `me()`/`now()` parses to an AST,
compiles to a single injection-safe parameterized SQL query scoped to the caller's workspace/type, executes
against Postgres, and returns typed `GraphNode`s.

**Independent Test**: Seed `Task` nodes, run `tasks(filter: {status: "open"}) sort: title asc limit: 2`, and
confirm exactly the matching nodes come back in order and count, scoped to the workspace.

### Implementation for User Story 1

- [x] T007 [US1] Implement the lexer in `packages/novaql/src/lexer.ts`: `tokenize(input)` with 1-based
  line/column tracking, recognizing identifiers, single/double-quoted strings (with `\n`/`\t`/escape
  handling), numbers (negatives + decimals), the `( ) { } [ ] : ,` punctuation, and the `->` arrow; emits a
  trailing `EOF`. (FR-001.)
- [x] T008 [US1] Implement the recursive-descent parser core in `packages/novaql/src/parser.ts`:
  `parse(input)` → `Query` — source identifier (normalized via the `TYPE_ALIASES` map, FR-009), optional
  `(filter: { .. })` object with `field: value` / `field: {op: value}` / `field: [..]` shorthand over the
  eight operators (FR-004), value literals including `me()`/`now()`/`true`/`false`/`null` (FR-005), and the
  `sort`/`limit` clauses with `asc` default and non-negative-integer limit (FR-006). (FR-003.)
- [x] T009 [US1] Implement the planner core in `packages/novaql/src/planner.ts`:
  `plan(query, workspaceId, ctx)` → `PlannedQuery` — a `ParamList` that binds field names AND values as
  positional parameters (`properties->>$k`, `$n`), reserved-column resolution for `id`/`type`/`created`/
  `updated` (FR-012), numeric `::numeric` casts for property comparisons (FR-013), `in` → `ANY`,
  `contains` → `ILIKE`, `null` → `IS NULL`/`IS NOT NULL`, `me()`/`now()` resolution from context (FR-014),
  the mandatory `workspace_id = $1 AND deleted IS NULL AND type = $n` scope, default
  `ORDER BY created ASC, id ASC` and `LIMIT $n`. (FR-010, FR-011, FR-015.)
- [x] T010 [US1] Implement the executor base path in `packages/novaql/src/executor.ts`: `NovaqlExecutor`
  built over a `Pool` (constructing `PgNodeRepository`/`PgEdgeRepository`), `run(workspaceId, source, ctx)`
  parsing → planning → a single `pool.query`, mapping rows to `GraphNode` via `rowToNode` (ISO timestamp
  normalization, `properties ?? {}`), returning a `NodesResult`. (FR-017, FR-019.)
- [x] T011 [US1] Export the public surface from `packages/novaql/src/index.ts`: `tokenize`, `parse`, `plan`
  (+ `PlannedQuery`), `NovaqlExecutor` (+ result types), `makeContext` (+ `QueryContext`), and the AST/token
  types. (FR-020.)

### Tests for User Story 1

- [x] T012 [P] [US1] Lexer unit tests in `packages/novaql/src/lexer.unit.test.ts`: tokenizes a query with
  correct positions, lexes the `->` arrow, tracks line/column across newlines, and throws `ParseError` on an
  unterminated string. (FR-001, FR-002.)
- [x] T013 [P] [US1] Parser unit tests in `packages/novaql/src/parser.unit.test.ts`: parses the PRD example
  (`me()` + string filter, sort, render), comparison operators + `in` arrays, traversal + aggregate, and
  sort-direction-default + limit. (FR-003, FR-004, FR-005, FR-006.)
- [x] T014 [P] [US1] Planner unit tests in `packages/novaql/src/planner.unit.test.ts`: builds a
  parameterized node query with the expected `$n` bindings for filter/sort/limit, resolves `me()`/`now()`
  from context, casts numeric property comparisons, and **keeps an injected SQL string as a bound parameter**
  (`'; DROP TABLE nodes; --` appears in `params`, never in `sql`). (FR-011, FR-013, FR-014; SC-003, SC-005.)
- [x] T015 [P] [US1] Executor integration tests (DB-backed, `describe.skipIf(!hasTestDb)`) in
  `packages/novaql/src/executor.integration.test.ts`: filters by property equality, sorts and limits, and
  resolves `me()` to the principal — each seeded via `GraphService` against `TEST_DATABASE_URL`. (FR-017;
  SC-004.)

**Checkpoint**: A NovaQL filter/sort/limit query parses, plans to injection-safe parameterized SQL, executes,
and returns typed nodes scoped to the workspace — the MVP.

---

## Phase 4: User Story 2 - Malformed queries fail precisely, never 500 (Priority: P1)

**Goal**: Every malformed NovaQL string degrades to a `ParseError` carrying a precise 1-based line/column and
`httpStatus === 422` — never an unhandled exception (NEVER-500). This is the feature's named safety
invariant and ships inseparably from US1.

**Independent Test**: Feed a corpus of 20 malformed queries to `parse(...)` and confirm each throws a
`ParseError` with `httpStatus === 422` and positive integer `line`/`column`, while a valid query does not
throw.

### Implementation for User Story 2

- [x] T016 [US2] Make the lexer total: in `packages/novaql/src/lexer.ts`, throw `ParseError(message, line,
  column)` (from `@novaflow/shared-kernel`) on any unexpected character and on an unterminated string literal,
  with no other untyped throw path. (FR-002, FR-008.)
- [x] T017 [US2] Make the parser total: in `packages/novaql/src/parser.ts`, route every failure through a
  `ParseError` with the offending token's 1-based line/column — `expect()` mismatches, unknown clause
  (`Unknown clause '<x>'`), unknown operator, unknown aggregate (`Unknown aggregate '<x>' (count|sum)`),
  missing/invalid value, non-numeric or negative `limit`, dangling traversal (`->` with no edge type), and
  an unexpected leading token. (FR-008.)

### Tests for User Story 2 — NAMED SAFETY INVARIANT

- [x] T018 [US2] **NAMED SAFETY INVARIANT — "NEVER-500"**: author
  `packages/novaql/src/parser-errors.invariant.test.ts` with a corpus of 20 malformed inputs (empty/blank
  input, `tasks(`, missing/empty filter value, unterminated string, dangling `sort:`/`->`, non-numeric and
  negative `limit`, bogus clause, unknown aggregate, illegal characters, etc.). Assert each `parse(input)`
  throws a `ParseError` with `httpStatus === 422` and `line`/`column` that are integers ≥ 1, and assert a
  valid query does NOT throw. (FR-008; SC-001; Principles I & IX.)

**Checkpoint**: 20/20 malformed queries yield a precise 422 `ParseError`; 0 crash. The NEVER-500 invariant is
green — the trust spine is in place.

---

## Phase 5: User Story 3 - Aggregate and traverse the graph (Priority: P2)

**Goal**: Support `aggregate: count` / `aggregate: sum <field>` with optional `by <field>` grouping
(compiling to `GROUP BY`), and single-hop traversal `-> <edge_type> -> [<target_type>]` resolved after the
base query via the graph-core edge/node repositories. Multi-hop is a noted follow-up (out of scope).

**Independent Test**: Run `tasks() aggregate: count by status` over mixed-status tasks and confirm the
grouped counts; link A→B with `depends_on` and run `tasks(filter: {title: "A"}) ->depends_on-> tasks`,
confirming B is returned.

### Implementation for User Story 3

- [x] T019 [US3] Add the aggregate clause to the parser in `packages/novaql/src/parser.ts`
  (`parseAggregate`): `count` or `sum <field>`, with an optional `by <field>`; reject any other function with
  `ParseError "Unknown aggregate '<x>' (count|sum)"`. Add traversal parsing (`parseTraversal`):
  `-> <edge_type> -> [<target_type>]`, normalizing the target type via `TYPE_ALIASES` and not consuming a
  trailing clause keyword as a target. (FR-006, FR-007.)
- [x] T020 [US3] Add aggregate planning to `packages/novaql/src/planner.ts` (`planAggregate`):
  `count(*)::int AS count` or `COALESCE(SUM((..)::numeric), 0)::float AS sum`, an optional grouped
  `"group"` projection + `GROUP BY` + stable `ORDER BY` when `by` is present — all field accessors still
  bound as parameters. (FR-016.)
- [x] T021 [US3] Add the executor aggregate + single-hop traversal paths to
  `packages/novaql/src/executor.ts`: return an `AggregateResult` for an aggregate plan; otherwise, for each
  declared traversal, resolve outgoing edges of the named type via `PgEdgeRepository.outgoing(workspaceId,
  node.id, edgeType)`, load each target via `PgNodeRepository.findById(workspaceId, edge.to)`, filter by
  `targetType` when present, and de-duplicate by node id. (FR-018.)

### Tests for User Story 3

- [x] T022 [P] [US3] Extend `packages/novaql/src/parser.unit.test.ts` (covered alongside US1's T013) to
  assert traversal + aggregate AST shapes (`{ edgeType: 'depends_on', targetType: 'Task' }`,
  `{ fn: 'count', by: 'status' }`). (FR-006, FR-007.)
- [x] T023 [P] [US3] Extend `packages/novaql/src/planner.unit.test.ts` (covered alongside US1's T014) to
  assert a grouped count plan (`count(*)::int AS count`, `GROUP BY`, `kind: 'aggregate'`). (FR-016.)
- [x] T024 [P] [US3] Extend `packages/novaql/src/executor.integration.test.ts` (DB-backed): aggregates
  `count by status` to `{ open: 2, done: 1 }`, and executes a single-hop traversal
  `tasks(filter: {title: "A"}) ->depends_on-> tasks` returning B. (FR-016, FR-018; SC-002.)

**Checkpoint**: Grouped aggregates and single-hop traversal work end-to-end against Postgres, reusing
graph-core repositories with no new persistence.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final verification and gate-green confirmation across all three stories.

- [x] T025 [P] Confirm the `render` clause is parsed and carried on the AST (presentation hint only; this
  package does not render) and that an unknown identifier source/target passes through as a literal type
  rather than being rejected (alias-map fallthrough), in `packages/novaql/src/parser.ts`. (FR-009; spec
  Assumptions.)
- [x] T026 [P] Confirm injection-safety holds across every clause: field names from filter, sort, aggregate,
  and `by` are all routed through `fieldExpr`/`ParamList` and never interpolated — re-verified by the planner
  unit test's injection case. (FR-011; SC-003.)
- [x] T027 Run the full gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `integration` +
  `invariants` projects; confirm 75 tests green total (the NEVER-500 invariant included) and that DB-backed
  integration tests skip cleanly when `TEST_DATABASE_URL` is unset.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. Token + AST + context contracts BLOCK every stage.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational. The lexer → parser → planner → executor
  pipeline; each stage depends on the previous one's contract.
- **User Story 2 (Phase 4, P1)**: Depends on the US1 lexer/parser existing (it hardens their error paths and
  proves NEVER-500). Inseparable from US1 in delivery.
- **User Story 3 (Phase 5, P2)**: Depends on the US1 parser/planner/executor; it adds the aggregate and
  traversal branches to each. No new backend persistence — reuses graph-core repos.
- **Polish (Phase 6)**: Depends on all stories complete.

### Within Each User Story

- US1: token/AST (Phase 2) → lexer (T007) → parser (T008) → planner (T009) → executor (T010) → barrel (T011),
  then unit/integration tests (T012–T015).
- US2: lexer/parser totality (T016/T017) → the NEVER-500 invariant (T018).
- US3: parser branches (T019) → planner aggregate (T020) → executor aggregate/traversal (T021) → tests
  (T022–T024).

### Parallel Opportunities

- **Setup**: T002 and T003 (different reuse surfaces) run in parallel ([P]).
- **Foundational**: T004 (`token.ts`), T005 (`ast.ts`), and T006 (`context.ts`) touch different files — run
  in parallel ([P]).
- **US1 tests**: T012 (`lexer.unit.test.ts`), T013 (`parser.unit.test.ts`), T014 (`planner.unit.test.ts`),
  and T015 (`executor.integration.test.ts`) each touch a different file — run all four in parallel ([P]).
- **US3 tests**: T022/T023/T024 extend the already-existing test files alongside their US1 counterparts —
  parallelizable where files differ.

---

## Implementation Strategy

### MVP First (User Stories 1 + 2)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1 → Phase 4 US2 (NEVER-500 ships with the MVP).
2. STOP and VALIDATE: a filter/sort/limit query returns isolated, injection-safe typed nodes, and 20
   malformed queries each yield a precise 422 `ParseError`.
3. Ship — the declarative query surface is live and crash-safe.

### Incremental Delivery

1. Setup + Foundational → contracts ready.
2. US1 + US2 → test independently → ship (queryable + NEVER-500 MVP).
3. US3 → test independently → ship (aggregates + single-hop traversal).

### Named Safety Invariant

**NEVER-500** — a malformed NovaQL query always produces a precise `ParseError` (1-based line/column, HTTP
422), never an unhandled crash; injected SQL strings stay bound parameters. Proven by
`packages/novaql/src/parser-errors.invariant.test.ts` (T018) across a 20-input corpus, reinforced by the
planner injection unit test (T014). (Constitution Principles I & IX.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates ONE new leaf package (`packages/novaql`), NO migration, NO schema change, NO new write
  endpoint, and NO new third-party dependency.
- The language core (token/ast/context/lexer/parser/planner) is pure — only the executor touches
  infrastructure, reusing graph-core repositories and the database `Pool` (Principle X).
- DB-backed integration tests skip cleanly when `TEST_DATABASE_URL` is unset (`describe.skipIf(!hasTestDb)`).
- Commit: `005-novaql: query language — lexer, parser, planner, executor (Art. I, IX)` — 17 files, 75 tests
  green total.
