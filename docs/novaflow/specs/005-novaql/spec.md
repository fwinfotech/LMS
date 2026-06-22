# Feature Specification: NovaQL — Declarative Query Language over the Graph

**Feature Branch**: `005-novaql`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "NovaQL query language — a declarative, text-based query language over the NovaFlow graph (PRD §6.1). Lexer with precise 1-based line/column error tracking; recursive-descent parser to an AST (source + filter with comparison/in/contains operators, sort, limit, aggregate, render, single-hop traversal, me()/now() context calls); a planner that compiles the AST to fully parameterized, injection-safe SQL over the nodes table; an executor that runs the plan against Postgres and resolves traversals via graph-core repositories. The headline safety property is NEVER-500: a malformed query yields a precise ParseError (line/column, HTTP 422), never an unhandled crash."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native: every entity is a node, every relationship an edge. NovaQL is the declarative
  surface that lets a product feature (a saved view, a dashboard tile, a render block) describe *what* it
  wants from the graph — "open tasks assigned to me, sorted by due date" — without hand-writing SQL or
  reaching into the persistence layer. This package is the language itself: lex → parse → plan → execute.
  It is consumed in-process by higher layers; it owns the grammar, the AST contract, the SQL compilation,
  and the trust spine that bad input never crashes the server.
-->

### User Story 1 - Run a declarative query against the graph and get nodes back (Priority: P1)

An internal client (a saved view, a render block, a future query endpoint) needs to ask the graph a
structured question — "tasks where status is open, assigned to me, sorted by due date, limit 5" — and
receive the matching nodes for the current workspace, without writing SQL or touching the database
directly. NovaQL parses that text into an AST, compiles it to a single parameterized SQL query against the
`nodes` table, executes it over Postgres, and returns typed `GraphNode`s. Filters support equality,
inequality, ordered comparison (`gt`/`gte`/`lt`/`lte`), set membership (`in`), and substring match
(`contains`); `me()` and `now()` resolve from the supplied query context.

**Why this priority**: This is the core deliverable and the reason the package exists (PRD §6.1). Every
downstream consumer — saved views, dashboards, render blocks — depends on being able to express and run a
query. Without it there is no declarative query surface at all; the only alternative is hand-written SQL
scattered across features, which violates the layering. It is the MVP slice.

**Independent Test**: Seed a workspace with several `Task` nodes of differing properties, run a NovaQL
string such as `tasks(filter: {status: "open"}) sort: title asc limit: 2`, and confirm exactly the
matching nodes come back in the requested order and count, scoped to that workspace.

**Acceptance Scenarios**:

1. **Given** a workspace containing a `Task` with `status: "open"` and a `Task` with `status: "done"`,
   **When** `tasks(filter: {status: "open"})` is run, **Then** only the open task is returned, as a typed
   `GraphNode` with its `id`, `type`, `properties`, and timestamps.
2. **Given** three `Task` nodes with titles `C`, `A`, `B`, **When**
   `tasks() sort: title asc limit: 2` is run, **Then** the result is exactly `[A, B]` — sorted ascending
   and capped at the limit.
3. **Given** a `Task` whose `estimate` property is `5` and one whose `estimate` is `2`, **When**
   `tasks(filter: {estimate: {gte: 5}})` is run, **Then** the comparison is evaluated numerically (the
   JSON text property is cast to `numeric`) and only the `estimate: 5` task is returned.
4. **Given** a query context whose principal is `u1`, **When**
   `tasks(filter: {assignee: me()})` is run, **Then** `me()` resolves to `u1` and only tasks assigned to
   `u1` are returned; with `now()`, the ISO timestamp from the context clock is substituted.
5. **Given** a filter value containing a SQL-injection string such as `'; DROP TABLE nodes; --`, **When**
   the query is planned, **Then** that string is bound as a query parameter and never interpolated into
   the SQL text, so no injection occurs (the planned `sql` does not contain `DROP TABLE`).

---

### User Story 2 - Malformed queries fail precisely, never with a 500 (Priority: P1)

When a client (or a human typing a query) submits a malformed NovaQL string — an unterminated string, a
missing value, an unknown operator, a bogus clause, a dangling `->` traversal — the system must reject it
with a precise, actionable error that names the 1-based line and column of the fault and maps to an HTTP
422, never an unhandled exception that would surface as a 500. This is the NEVER-500 trust property
(constitution Principle IX): bad input is a typed parse error, not a crash.

**Why this priority**: NovaQL takes free-form user text as input. Without a hard guarantee that every
malformed input degrades to a precise 422, the query surface is a crash vector — any bad string would
500 the server. The named invariant test for this feature exists specifically to prove this property
across a corpus of malformed inputs. It ships with US1; the two are inseparable.

**Independent Test**: Feed a corpus of malformed query strings (empty input, unterminated string, missing
value, unknown operator, dangling traversal, etc.) to `parse(...)` and confirm every one throws a
`ParseError` carrying `httpStatus === 422` and a 1-based `line`/`column`, while a valid query does not
throw.

**Acceptance Scenarios**:

1. **Given** the malformed input `tasks(filter: {status: "open}` (unterminated string), **When** it is
   parsed, **Then** a `ParseError` is thrown reporting "Unterminated string literal" at the 1-based
   line/column where the string opened, with `httpStatus === 422`.
2. **Given** the input `tasks() limit: abc` (non-numeric limit), **When** it is parsed, **Then** a
   `ParseError` is thrown at the offending token's position (the parser expects a `NUMBER`), 422.
3. **Given** the input `tasks() aggregate: median` (unknown aggregate function), **When** it is parsed,
   **Then** a `ParseError` "Unknown aggregate 'median' (count|sum)" is thrown at the token, 422.
4. **Given** the input `tasks() ->` (a dangling traversal arrow with no edge type), **When** it is parsed,
   **Then** a `ParseError` is thrown (an `IDENT` edge type is expected after `->`), 422.
5. **Given** the input `@#$%` (illegal characters), **When** it is tokenized, **Then** the lexer throws a
   `ParseError` "Unexpected character '@'" at line 1, column 1, 422.
6. **Given** any valid query such as
   `tasks(filter: {status: "open"}) sort: due desc limit: 5`, **When** it is parsed, **Then** it does not
   throw.

---

### User Story 3 - Aggregate and traverse the graph (Priority: P2)

A client needs more than a flat node list: it needs counts and sums (optionally grouped) — "count tasks by
status" — and it needs to walk one relationship hop — "tasks I depend on". NovaQL supports an
`aggregate: count` / `aggregate: sum <field>` clause with an optional `by <field>` grouping that compiles
to a `GROUP BY` query, and a single-hop traversal `->edge_type-> [TargetType]` that, after the base query
runs, follows outgoing edges of the named type via the graph-core edge repository and returns the
(optionally type-filtered) target nodes, de-duplicated.

**Why this priority**: Aggregation powers dashboard tiles and rollup-style views; single-hop traversal
makes the "graph" in graph-native queryable. They are P2 because the flat filter/sort/limit path (US1) is
the foundational MVP that everything else builds on; aggregation and traversal layer on top. Multi-hop
recursive traversal is explicitly a noted follow-up, not part of this slice.

**Independent Test**: Seed tasks with mixed `status` values and run `tasks() aggregate: count by status`,
confirming the grouped counts. Separately, link task A to task B with a `depends_on` edge and run
`tasks(filter: {title: "A"}) ->depends_on-> tasks`, confirming B is returned.

**Acceptance Scenarios**:

1. **Given** two `open` tasks and one `done` task, **When** `tasks() aggregate: count by status` is run,
   **Then** the result is an aggregate with grouped rows `{open: 2, done: 1}`.
2. **Given** tasks with numeric `estimate` properties, **When** `tasks() aggregate: sum estimate` is run,
   **Then** the result is the numeric sum of the estimates (with a `COALESCE(..., 0)` so an empty set
   yields `0`, not null).
3. **Given** task A linked to task B by a `depends_on` edge, **When**
   `tasks(filter: {title: "A"}) ->depends_on-> tasks` is run, **Then** B is returned (the single outgoing
   hop is resolved via the edge repository and the target is type-filtered to `Task`).
4. **Given** a traversal with a target-type filter `->depends_on-> docs`, **When** the outgoing edge's
   target is a `Task` (not a `Doc`), **Then** that target is excluded from the traversal result.

---

### Edge Cases

- **Empty or whitespace-only input**: `""` and `"   "` are not valid queries — the parser expects a source
  identifier and throws a precise `ParseError` (422), never a crash.
- **Type aliasing**: source and traversal-target identifiers are normalized through a fixed alias map
  (`tasks`/`task` → `Task`, `docs`/`doc` → `Doc`, `people`/`person` → `Person`, etc., case-insensitive); an
  unknown identifier is passed through unchanged as the literal type, not rejected.
- **`null` comparisons**: a predicate whose value resolves to `null` compiles to `IS NULL` (for `eq`) or
  `IS NOT NULL` (for `ne`), not `= NULL`.
- **`in` with an empty / mixed array**: `in` accepts an array literal (also written as the shorthand
  `field: [a, b]`); array members are coerced to strings and bound as a single `ANY($n)` parameter.
- **`contains`**: compiles to a case-insensitive `ILIKE %value%` with the wrapped pattern bound as a
  parameter (the wildcards are added by the planner, not the user).
- **Field names are user input**: filter/sort/aggregate field names are themselves bound as parameters
  (`properties->>$k`), never string-interpolated, so a malicious field name cannot escape into SQL.
- **Column vs. property fields**: the reserved fields `id`, `type`, `created`, `updated` resolve to real
  table columns; every other field resolves to a JSON property accessor `properties->>$k`.
- **Negative / non-integer `limit`**: `limit: -3` and `limit: abc` are rejected by the parser with a
  `ParseError` (limit must be a non-negative integer).
- **`me()` while unauthenticated**: when the query context's principal is `null`, `me()` resolves to `null`,
  which then compiles to an `IS NULL` predicate rather than crashing.
- **Unmatched query**: a well-formed query that matches no rows returns an empty node list / empty
  aggregate rows, not an error.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST tokenize a NovaQL string into tokens carrying a 1-based `line` and `column`,
  recognizing identifiers, single- and double-quoted strings (with `\n`/`\t`/escape handling), numbers
  (including negatives and decimals), the punctuation `( ) { } [ ] : ,`, and the `->` arrow.
- **FR-002**: The lexer MUST throw a `ParseError` carrying the offending 1-based line/column on any
  unexpected character or unterminated string literal — never an unhandled exception.
- **FR-003**: The system MUST parse the token stream via recursive descent into a typed `Query` AST with
  `type`, `filters`, `traversals`, and optional `sort`, `limit`, `aggregate`, and `render`.
- **FR-004**: The parser MUST support filter predicates with operators `eq`, `ne`, `gt`, `gte`, `lt`,
  `lte`, `in`, and `contains`, written either as `field: value` (defaulting to `eq`), `field: {op: value}`,
  or the array shorthand `field: [..]` (meaning `in`).
- **FR-005**: The parser MUST support value literals: strings, numbers, `true`/`false`, `null`, and the
  zero-arg context calls `me()` and `now()`.
- **FR-006**: The parser MUST support a `sort: <field> [asc|desc]` clause (defaulting to `asc`), a
  `limit: <non-negative integer>` clause, an `aggregate: (count | sum <field>) [by <field>]` clause, and a
  `render: <renderer>(<options>)` clause.
- **FR-007**: The parser MUST support single-hop traversal syntax `-> <edge_type> -> [<target_type>]`,
  recording the edge type and optional target type on the AST.
- **FR-008**: The parser MUST throw a `ParseError` with a precise 1-based line/column on any malformed
  input (unexpected token, unknown clause, unknown operator, unknown aggregate, missing value, bad limit,
  dangling traversal), and MUST NOT throw any other (untyped) exception. **(NEVER-500.)**
- **FR-009**: Source and traversal-target identifiers MUST be normalized through a fixed, case-insensitive
  type-alias map (plural/singular → canonical type name); unknown identifiers pass through unchanged.
- **FR-010**: The planner MUST compile a `Query` AST into a single SQL string plus a positional parameter
  list, always scoping the query to `workspace_id = $1`, `deleted IS NULL`, and `type = $n`.
- **FR-011**: The planner MUST bind BOTH field names AND values as positional parameters — field accessors
  as `properties->>$k`, values as `$n` — and MUST NOT string-interpolate any user-supplied field or value
  into the SQL text (injection-safe).
- **FR-012**: The planner MUST resolve reserved fields (`id`, `type`, `created`, `updated`) to table
  columns and all other fields to JSON property accessors.
- **FR-013**: The planner MUST cast numeric property comparisons to `numeric` (`(properties->>$k)::numeric
  <op> $v`), compile `in` to `= ANY($n)`, compile `contains` to `ILIKE %value%`, and compile `null`
  comparisons to `IS NULL`/`IS NOT NULL`.
- **FR-014**: The planner MUST resolve `me()` to the query context's principal id (or `null`) and `now()`
  to the context clock's ISO timestamp at plan time.
- **FR-015**: The planner MUST produce a deterministic default ordering (`ORDER BY created ASC, id ASC`)
  when no `sort` clause is present, and MUST apply `LIMIT $n` when a limit is given.
- **FR-016**: For an `aggregate` query, the planner MUST emit a `count(*)::int` or
  `COALESCE(SUM((..)::numeric), 0)::float` projection, an optional `GROUP BY` and grouped `"group"`
  projection when `by` is present, and a stable `ORDER BY` for grouped results.
- **FR-017**: The executor MUST run the planned SQL against Postgres in a single round trip and return
  either a `nodes` result (typed `GraphNode[]`) or an `aggregate` result (raw grouped rows), each carrying
  the parsed `Query`.
- **FR-018**: The executor MUST resolve each declared single-hop traversal after the base query by
  following outgoing edges of the named type (via the graph-core edge repository), loading the target
  nodes (via the node repository), filtering by target type when given, and de-duplicating by node id.
- **FR-019**: The executor MUST map raw `nodes` rows to the `GraphNode` shape, normalizing
  `created`/`updated`/`deleted` to ISO strings and defaulting absent `properties` to `{}`.
- **FR-020**: The package MUST expose its public surface (`tokenize`, `parse`, `plan`, `NovaqlExecutor`,
  `makeContext`, and the AST/result types) from a single entry point, with no infrastructure dependency in
  the lexer/parser/planner (they are pure).

### Key Entities *(include if feature involves data)*

- **Query (AST)**: the parsed representation of a NovaQL string — a `type` (canonical node type), an array
  of `filters` (predicates), an array of single-hop `traversals`, and optional `sort`, `limit`, `aggregate`,
  and `render`. The contract between parser and planner.
- **Predicate**: a single filter — `field`, `op` (one of the eight operators), and a `value` (a single
  literal or an array of literals for `in`).
- **Literal**: a parsed value — `string`, `number`, `boolean`, `null`, or a context `call` (`me`/`now`).
- **Traversal**: a single outgoing hop — an `edgeType` and an optional `targetType` filter.
- **Aggregate**: a `count` or `sum` over an optional `field`, optionally grouped `by` a field.
- **RenderClause / SortClause**: presentation hints — the render block name + options, and the sort field +
  direction.
- **QueryContext**: the resolution context for context calls — `me` (principal id or `null`) and `now`
  (ISO timestamp from a `Clock`), built by `makeContext`.
- **PlannedQuery**: the planner output — a parameterized `sql` string, a positional `params` array, and a
  `kind` (`nodes` | `aggregate`).
- **NovaqlResult**: the executor output — a `NodesResult` (`kind: 'nodes'`, the `query`, typed `nodes`) or
  an `AggregateResult` (`kind: 'aggregate'`, the `query`, raw `rows`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of malformed queries in the NEVER-500 corpus (20 inputs) yield a `ParseError` with
  `httpStatus === 422` and a 1-based `line`/`column`; 0% produce an untyped exception. Proven by the named
  invariant test.
- **SC-002**: A client can express filter (8 operators) + sort + limit + aggregate (count/sum, optionally
  grouped) + single-hop traversal + `me()`/`now()` context in one query string and get correct results,
  with 0 lines of hand-written SQL outside the planner.
- **SC-003**: 100% of user-supplied field names and values reach Postgres as bound parameters; an injected
  SQL string (e.g. `'; DROP TABLE nodes; --`) never appears in the compiled SQL text and has no effect.
- **SC-004**: Every base filter/sort/limit/aggregate query executes as a single SQL round trip scoped to
  the caller's `workspace_id` and `type`, excluding soft-deleted nodes; 0% of results leak nodes from
  another workspace or a different type.
- **SC-005**: Numeric property comparisons are evaluated numerically (not lexically): a query with
  `estimate: {gte: 5}` matches `10` and not `"4"` cast incorrectly, because the planner casts to `numeric`.
- **SC-006**: The package's full test suite (lexer/parser/planner unit tests, the NEVER-500 invariant, and
  the DB-backed executor integration tests) is green; integration tests skip cleanly when
  `TEST_DATABASE_URL` is unset.

## Assumptions

- NovaQL is consumed **in-process** by higher layers (saved views, render blocks, a future query HTTP
  endpoint); this package ships the language, AST, planner, and executor, not an HTTP route. The 422 status
  is carried on the thrown `ParseError` for the eventual route to surface.
- Queries run against the existing `nodes` table (`workspace_id`, `type`, `properties` jsonb, `created`,
  `updated`, `deleted` soft-delete) and its `(workspace_id, type)` + GIN indexes from the database
  foundation; this feature adds no migration and no schema change.
- Traversal is **single-hop only** in this slice; multi-hop recursive traversal planning is an explicitly
  noted follow-up and is out of scope here.
- The `render` clause is parsed and carried on the AST as a presentation hint; this package does not itself
  render — rendering belongs to the view/render-block layer that consumes the AST.
- The set of canonical node types in the alias map mirrors the system's known types (`Task`, `Epic`, `Doc`,
  `Goal`, `Person`, `Team`, `ExternalObject`); an unknown identifier is treated as a literal type rather
  than rejected, leaving validation of unknown types to the type registry / data, not the parser.
- Traversal resolution reuses the existing graph-core `PgEdgeRepository.outgoing` and
  `PgNodeRepository.findById`; this feature adds no new persistence logic to graph-core.
- Workspace isolation is enforced by the planner always emitting `workspace_id = $1` from the caller-supplied
  `workspaceId` and by the executor passing the same `workspaceId` into every traversal repository call; the
  workspace id is never inferred from the query text (constitution Principle II).
- Safety invariant guarding this feature: **NEVER-500** — a malformed query always produces a precise
  `ParseError` (line/column, HTTP 422), never an unhandled crash; injection strings stay bound parameters.
  Proven by a named invariant test (constitution Principles I and IX).
